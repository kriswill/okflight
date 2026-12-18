<script lang="ts">
  import type { Component } from "svelte";
  import { decodeViewHash, encodeViewHash } from "./hash";
  import { installPerf, mark, summary } from "./perf";
  import Sidebar from "./Sidebar.svelte";
  import WorkspaceBar from "./WorkspaceBar.svelte";
  import Stage from "./Stage.svelte";
  import type { VizState } from "./state.svelte";

  interface Props {
    viz: VizState;
    /** GL stage component, injected by main.ts and forwarded to Stage. */
    gl?: Component<{ viz: VizState; onSceneReady?: () => void; onFirstFrame?: () => void }>;
  }
  const { viz, gl }: Props = $props();

  /* --- URL state (hash) — selection + filters survive reload/back/forward - */
  let currentState: string | null = null;
  let wasPhoneSearch = false;
  let wasPhoneTree = false;
  let wasPhoneReader = false;
  function restoreEntry(event: PopStateEvent) {
    applyHash();
    viz.setLinkedReader(viz.phone && event.state?.okfLinked === true);
    if (!viz.phone) return;
    if (event.state?.okfPanel === "search") {
      viz.searchPosition.query = viz.query.trim();
      viz.searchPosition.top = event.state.top;
      viz.showExplorer(true);
    } else if (event.state?.okfPanel === "tree") {
      viz.restoreTree(event.state.origin, event.state.top);
      viz.showExplorer(true);
    } else if (event.state?.okfPanel === "reader") {
      if (event.state.origin) viz.restoreTree(event.state.origin, event.state.top);
      viz.showReader(true);
    }
  }
  const selPart = (h: string) => h.split("?", 1)[0]!;

  function applyHash() {
    // decodeViewHash owns the (single) decode of the raw hash. currentState
    // always holds the canonical encodeViewHash form, so an encoded deep link
    // compares equal to what the write-effect stores: the URL is applied,
    // never rewritten (a rewrite pushes a history entry per navigation —
    // Back trap). A hash without filter params clears the filters: every
    // in-app link is click-intercepted, so a bare hash only arrives via
    // deep link, hand edit, or Back to an unfiltered entry.
    const view = decodeViewHash(location.hash.slice(1), viz.model);
    const h = encodeViewHash(view);
    if (h === currentState) return;
    currentState = h;
    viz.setFilters(
      view.filters.hidden,
      view.filters.q,
      view.filters.isolate,
      view.filters.facets,
      view.filters.view,
      view.filters.flow,
    );
    const sel = view.sel;
    if (sel.kind === "concept") viz.selectConcept(sel.id, true);
    else if (sel.kind === "file") viz.selectFile(sel.path);
    else if (sel.kind === "dir") viz.selectDir(sel.path);
    else if (sel.kind === "bundle") viz.focusBundle(sel.path);
    else viz.clearSelection();
  }

  $effect(() => {
    const h = encodeViewHash({
      // Bundle focus is a navigation without a details panel: viz.sel stays
      // "none", so compose the encoded selection from cardsBundle — but a
      // live selection (a file/dir panel opened over the bundle) is what
      // the user is looking at and must win the URL.
      sel: viz.sel.kind === "none" && viz.cardsBundle ? { kind: "bundle", path: viz.cardsBundle } : viz.sel,
      filters: {
        hidden: [...viz.hidden],
        q: viz.query,
        isolate: viz.isolateDepth,
        facets: { ...viz.facetSel },
        view: viz.viewMode,
        flow: viz.flowParam,
      },
    });
    const fromReader = wasPhoneReader;
    wasPhoneReader = viz.phone && viz.panelOpen;
    const fromSearch = wasPhoneSearch;
    const fromTree = wasPhoneTree;
    wasPhoneTree = viz.phone && viz.sideOpen && !viz.query.trim();
    wasPhoneSearch = viz.phone && viz.sideOpen && !!viz.query.trim();
    if (currentState === h) return;
    const selChanged = currentState == null || selPart(h) !== selPart(currentState);
    currentState = h;
    if (location.hash.slice(1) === h) return;
    if (selChanged) {
      // Follow reader links with a single entry shared by the arrow and browser Back.
      if (fromReader && viz.phone && viz.panelOpen) {
        try {
          history.pushState(
            { okfPanel: "reader", okfLinked: true },
            "",
            h ? "#" + h : location.pathname + location.search,
          );
          viz.setLinkedReader(true);
          return;
        } catch {
          // A restricted history API still allows ordinary link navigation.
        }
      }
      // Keep the Explorer return point local to this history entry, not in shared links.
      if ((fromSearch || (fromTree && viz.treeOrigin)) && viz.phone && viz.panelOpen) {
        try {
          const tree = fromTree ? { origin: viz.treeOrigin, top: viz.treePosition.top } : null;
          history.replaceState(
            tree ? { okfPanel: "tree", ...tree } : { okfPanel: "search", top: viz.searchPosition.top },
            "",
          );
          history.pushState({ okfPanel: "reader", ...tree }, "", h ? "#" + h : location.pathname + location.search);
          return;
        } catch {
          // Fall back to ordinary fragment navigation when history writes are blocked.
        }
      }
      // Selection navigations get history entries (Back walks selections).
      if (h) location.hash = h;
      else {
        try {
          history.pushState(null, "", location.pathname + location.search);
        } catch {
          location.hash = "";
        }
      }
    } else {
      // Filter-only change: keep the URL shareable without one history entry
      // per keystroke/toggle — the current entry is amended in place.
      try {
        history.replaceState(null, "", h ? "#" + h : location.pathname + location.search);
      } catch {
        location.hash = h;
      }
    }
  });

  /* --- dark mode ----------------------------------------------------------- */
  $effect(() => {
    const m = matchMedia("(prefers-color-scheme: dark)");
    const on = () => viz.systemSchemeChanged(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  });

  /* --- debug/scripting hook (also used by automated visual checks) --------- */
  // The GL scenes add their own live handles: __okf.graph (GraphView, always)
  // and __okf.cards (CardsScene, while mounted).
  const okf: Record<string, unknown> = {
    select: (id: string, fly = true) => (viz.model.byId[id] ? viz.selectConcept(id, fly) : viz.clearSelection()),
    selectFile: (path: string) => viz.selectFile(path),
    selectDir: (path: string) => viz.selectDir(path),
    focusBundle: (path: string) => viz.focusBundle(path),
    get view() {
      return viz.viewMode;
    },
    setView: (v: "graph" | "cards") => viz.setViewMode(v),
    get flow() {
      return viz.cardFlow;
    },
    setFlow: (f: "v" | "h") => viz.setCardFlow(f),
    // svelte-ignore state_referenced_locally -- viz's identity never changes
    nodes: viz.model.nodes,
  };
  installPerf(okf);
  (window as unknown as { __okf: unknown }).__okf = okf;

  const onSceneReady = () => {
    mark("viz:scene-init");
  };
  const onFirstFrame = () => {
    mark("viz:first-frame");
    mark("viz:interactive");
    console.log(
      "okf viz startup: " +
        summary()
          .map((e) => `${e.name.slice(4)} ${e.ms}ms`)
          .join(" · "),
    );
  };

  applyHash();
</script>

<svelte:window onhashchange={applyHash} onpopstate={restoreEntry} />

<WorkspaceBar {viz} />
<div
  class="workspace"
  class:phone={viz.phone && !viz.maximized}
  style:--toolbar-h={viz.maximized || viz.phone ? "0px" : "52px"}
>
  {#if viz.sideOpen}<Sidebar {viz} />{/if}
  <Stage {viz} {gl} {onSceneReady} {onFirstFrame} />
</div>

<style>
  .workspace.phone {
    position: absolute;
    inset: 0 0 calc(60px + env(safe-area-inset-bottom, 0px));
  }
</style>

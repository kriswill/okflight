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
  type ExplorerVisit =
    | { panel: "search"; top?: number; focusKey?: string }
    | { panel: "tree"; top?: number; origin: NonNullable<VizState["treeOrigin"]> };
  type ReaderVisit = { panel: "reader"; origin: VizState["readerOrigin"]; linked: boolean; list?: ExplorerVisit };
  type Visit = ExplorerVisit | ReaderVisit;
  // Store only routing markers in session history. Positions and keyboard
  // targets belong to this live page and expire with their navigation entry.
  const visits = new WeakMap<NavigationHistoryEntry, Visit>();
  function currentVisit(): Visit | undefined {
    const entry = window.navigation?.currentEntry;
    return (entry && visits.get(entry)) ?? history.state?.okfVisit;
  }
  function writeVisit(visit: Visit | undefined, push: boolean, url?: string) {
    const route =
      visit?.panel === "reader"
        ? { panel: visit.panel, origin: visit.origin, linked: visit.linked }
        : visit?.panel === "tree"
          ? { panel: visit.panel, origin: visit.origin }
          : { panel: "search" };
    const state = visit ? { okfVisit: route } : null;
    if (push) history.pushState(state, "", url);
    else history.replaceState(state, "", url);
    const entry = window.navigation?.currentEntry;
    if (entry && visit) visits.set(entry, visit);
  }
  let previousPanel: Visit["panel"] | null = null;
  let readerList: ExplorerVisit | undefined;

  function phonePanel() {
    if (!viz.phone) return null;
    if (viz.panelOpen) return "reader";
    if (viz.sideOpen) return viz.query.trim() ? "search" : "tree";
    return null;
  }

  function explorerVisit(search: boolean): ExplorerVisit {
    if (search) {
      const { query, top, focusKey } = viz.searchPosition;
      return query === viz.query.trim()
        ? { panel: "search", top, focusKey }
        : { panel: "search", top: 0, focusKey: "" };
    }
    const origin = viz.treeOrigin ?? { id: viz.treeId, isolated: !!viz.selectedConcept };
    return { panel: "tree", origin, top: viz.treePosition.id === origin.id ? viz.treePosition.top : 0 };
  }
  function restoreList(list: ExplorerVisit) {
    if (list.panel === "search") {
      if (list.top !== undefined)
        Object.assign(viz.searchPosition, { query: viz.query.trim(), top: list.top, focusKey: list.focusKey ?? "" });
    } else viz.restoreTree(list.origin, list.top ?? 0);
  }
  function restoreEntry() {
    let visit = currentVisit();
    // Without a Navigation entry only the live list survives. Capture it
    // before selecting the hash's pin resets that same list to the top.
    if (visit?.panel === "tree" && visit.top === undefined && visit.origin.id === viz.treePosition.id) {
      visit = { ...visit, top: viz.treePosition.top };
    }
    applyHash();
    viz.setLinkedReader(false);
    if (!viz.phone || !visit) return;
    if (visit.panel === "reader") {
      readerList = visit.list;
      if (readerList) restoreList(readerList);
      viz.restoreReader(visit.origin, visit.linked);
    } else {
      restoreList(visit);
      viz.showExplorer(true);
    }
    previousPanel = visit.panel;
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
    const from = previousPanel;
    previousPanel = phonePanel();
    // A tap on the selected row opens the reader without changing the URL.
    // Capture the live list here too, before a later reader link changes focus.
    if (previousPanel === "reader" && from !== "reader") {
      if (from === "tree" || from === "search") readerList = explorerVisit(from === "search");
      else if (viz.readerOrigin !== "explorer") readerList = undefined;
    }
    if (currentState === h) return;
    const selChanged = currentState == null || selPart(h) !== selPart(currentState);
    currentState = h;
    if (location.hash.slice(1) === h) return;
    if (selChanged) {
      // Record both sides of a phone navigation. The source can be a reader
      // opened on the already-selected row, without an intervening hash change.
      if (from && previousPanel === "reader") {
        const linked = from === "reader";
        const origin = viz.readerOrigin;
        const list = origin === "explorer" ? readerList : undefined;
        const source: Visit = !linked && list ? list : { panel: "reader", origin, linked: viz.linkedReader, list };
        // A file, directory or bundle has its own listing. Keep the pin on
        // the source for Back, not on this new destination or its Forward.
        if (linked && list?.panel === "tree" && !viz.selectedConcept) readerList = undefined;
        const destination: ReaderVisit = { panel: "reader", origin, linked, list: readerList };
        try {
          writeVisit(source, false);
          writeVisit(destination, true, h ? "#" + h : location.pathname + location.search);
          viz.setLinkedReader(linked);
          if (linked && readerList?.panel === "tree") restoreList(readerList);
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
        let visit = currentVisit();
        if (visit && viz.phone && viz.sideOpen) visit = explorerVisit(!!viz.query.trim());
        writeVisit(visit, false, h ? "#" + h : location.pathname + location.search);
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
  class={["workspace", { phone: viz.phone && !viz.maximized }]}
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

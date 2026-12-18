// Reactive core of the viewer (Svelte 5 runes). Components bind to this;
// Stage.svelte bridges it into the imperative GraphScene.
import { SvelteSet } from "svelte/reactivity";
import { bundleCardGraph, cardGraph, rootCardGraph } from "./cards/cardLayout";
import { nameColor } from "./color";
import { conceptTree, neighborsWithin, treeIds, type ConceptNode, type ConceptTree, type VizModel } from "./data";
import type { Selection } from "./hash";
import { buildSearch, type Hit } from "./search";
import { SIDEBAR_W } from "./gl/viewShift";
import { applyThemeVars, defaultThemeIndex, SLOT_COUNT, THEMES } from "./themes";

export type Hover = { x: number; y: number } & (
  { i: number } | { title: string; type: string; left: boolean; above: boolean; room: number }
);

const SECOND_HOP_KEY = "okfVizSecondHop";
type SecondHop = "auto" | "labels" | "compact";
const PANEL_KEY = "okfVizPanelW";
const THEME_KEY = "okfVizTheme";
const LEGEND_KEY = "okfVizLegendCollapsed";

const cssVar = (k: string) =>
  typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue(k).trim();

export function createVizState(model: VizModel) {
  let viewport = $state({ width: 1440, height: 900 });
  let sel = $state<Selection>({ kind: "none" });
  let fly = $state(true);
  // Bumped on every concept select/clear so the scene bridge re-runs even when
  // the same node is re-selected (legacy re-flies the camera in that case).
  let selSeq = $state(0);
  // Scene emphasis + file/dir-view back-link keep pointing at the last concept
  // even while a file or directory is shown (legacy behavior).
  let lastConceptId = $state<string | null>(null);
  // Cards-view bundle focus: a dir card's bundle index.md centered instead of
  // a concept. A navigation, not a selection, and it survives file/dir panel
  // views the way backConcept does for concepts.
  let cardsBundle = $state<string | null>(null);
  // The focused index's panel can be dismissed; any navigation re-arms it
  // (background clicks / clearSelection do not).
  let indexPanelHidden = $state(false);
  const hidden = new SvelteSet<string>();
  let query = $state("");
  // Cards view: ring count, 2 by default (never 0 there). Graph view:
  // neighborhood isolation, off (0) by default.
  let isolateDepth = $state<0 | 1 | 2>(2);
  // Stage rendering format: the TheBrain-style card layout (default) or the
  // sphere graph. Filter-class state (rides the hash as `view=graph`),
  // independent of selection so it survives select/clear cycles.
  let viewMode = $state<"graph" | "cards">("cards");
  // Choose once on load. Resizing or changing panels must not rotate the cards.
  const initialFlow = typeof window !== "undefined" && window.innerWidth <= 600 ? "v" : "h";
  let flowParam = $state<"v" | "h" | "auto">("auto");
  const savedHop = typeof localStorage === "undefined" ? null : localStorage.getItem(SECOND_HOP_KEY);
  let secondHop = $state<SecondHop>(savedHop === "labels" || savedHop === "compact" ? savedHop : "auto");
  // facet name -> "all" or one of that facet's values; keyed in model.facets
  // order (load-bearing: hash.ts's encode walks this same order). Always
  // replaced wholesale (never mutated in place) so effects tracking the
  // getter (`void viz.facetSel`) re-run on every change.
  let navigationSeq = $state(0);
  let facetSel = $state<Record<string, string>>(Object.fromEntries(model.facets.map((f) => [f.name, "all"])));
  let hover = $state<Hover | null>(null);
  let panelW = $state(typeof localStorage === "undefined" ? 0 : +(localStorage.getItem(PANEL_KEY) || 0));
  let legendCollapsed = $state(typeof localStorage === "undefined" ? true : localStorage.getItem(LEGEND_KEY) !== "0");
  const initialDark = typeof matchMedia === "undefined" ? false : matchMedia("(prefers-color-scheme: dark)").matches;
  let dark = $state(initialDark);
  let paletteVersion = $state(0);

  // Theme toggle: an explicit pick is persisted and overrides the OS scheme
  // (inline :root vars beat the media block); otherwise follow the scheme.
  const storedTheme = typeof localStorage === "undefined" ? null : localStorage.getItem(THEME_KEY);
  const initialChoice = storedTheme !== null && THEMES[+storedTheme] ? +storedTheme : null;
  let themeChoice = $state<number | null>(initialChoice);
  const themeIndex = $derived(themeChoice ?? defaultThemeIndex(dark));
  if (initialChoice !== null) applyThemeVars(initialChoice);

  const search = $derived(buildSearch(model));
  const hits = $derived(query.trim() ? search(query) : []);
  const match = $derived.by(() => {
    if (!query.trim()) return null;
    const ids = new Set(hits.filter((h) => h.kind === "concept").map((h) => h.id));
    return (n: ConceptNode) => ids.has(n.id);
  });

  const computeSlots = () => {
    const m: Record<string, string> = {};
    // Slot N = --sN; the themes ship SLOT_COUNT slots, overflow types fall through to
    // nameColor in colorOf (missing CSS var -> "" -> falsy).
    model.cfg.taxonomy.types.slice(0, SLOT_COUNT).forEach((t, i) => (m[t] = cssVar("--s" + (i + 1))));
    return m;
  };
  // Re-read on repaint() — the CSS custom properties flip with the color scheme.
  let slots = $state(computeSlots());

  const repaintNow = () => {
    slots = computeSlots();
    paletteVersion++;
  };

  /** Isolate a set of types; solo the same set again to restore all. */
  const soloTypes = (types: string[]) => {
    const want = new Set(types);
    const alone = model.allTypes.every((u) => (want.has(u) ? !hidden.has(u) : hidden.has(u)));
    hidden.clear();
    if (!alone) for (const u of model.allTypes) if (!want.has(u)) hidden.add(u);
  };

  // AND across facets; a facet with no selection ("all") or where this
  // concept is unresolved never restricts visibility.
  const facetOk = (n: ConceptNode, facets = facetSel) =>
    model.facets.every((f) => {
      const want = facets[f.name];
      if (!want || want === "all") return true;
      const v = model.facetById[f.name]?.[n.id];
      return v === undefined || v === want;
    });
  const passes = (n: ConceptNode, excluded: ReadonlySet<string>, facets: Record<string, string>, scope = neighborIds) =>
    !excluded.has(n.type) && (!scope || scope.has(n.id)) && facetOk(n, facets);
  const visible = (n: ConceptNode) => (!match || match(n)) && passes(n, hidden, facetSel);
  // Search hits suppressed by type toggles, surfaced in the list so a hidden
  // type never silently swallows a match.
  const hiddenMatchCount = $derived(match ? model.nodes.filter((n) => hidden.has(n.type) && match(n)).length : 0);
  // Any facet lens engaged (Sidebar's counts-line gate).
  const facetActive = $derived(Object.values(facetSel).some((v) => v !== "all"));

  const selectedConcept = $derived(sel.kind === "concept" ? (model.byId[sel.id] ?? null) : null);
  // The index doc behind the cards focus (bundle, else root) — shown in the
  // details panel whenever no selection claims it and it isn't dismissed.
  const cardsIndexDoc = $derived(
    viewMode === "cards" && sel.kind === "none" && !indexPanelHidden
      ? cardsBundle
        ? (model.bundles[cardsBundle] ?? null)
        : model.root
      : null,
  );
  const backConcept = $derived(lastConceptId ? (model.byId[lastConceptId] ?? null) : null);
  const focusedConcept = $derived(selectedConcept ?? backConcept);
  // Anchored on selectedConcept strictly (not focusedConcept): isolation is
  // only meaningful while a concept, not a file/dir view, is the selection.
  const neighborIds = $derived.by(() =>
    isolateDepth && selectedConcept ? neighborsWithin(model, selectedConcept.id, isolateDepth) : null,
  );
  const sceneSelectedIndex = $derived(focusedConcept ? (model.indexOf.get(focusedConcept.id) ?? null) : null);
  // Opening a row on a phone changes the reader and canvas, not the list
  // we came from. Keep the original anchor (including a flat index).
  type TreeOrigin = { id: string | null; isolated: boolean };
  let savedOrigin = $state.raw<TreeOrigin | null>(null);
  const originalTree = { id: null as string | null, top: 0 };
  const widerTree = { id: null as string | null, top: 0 };
  const treeOrigin = $derived(viewport.width <= 600 ? savedOrigin : null);
  const treeId = $derived(treeOrigin ? treeOrigin.id : (focusedConcept?.id ?? null));
  const treeScope = $derived(
    treeOrigin
      ? treeOrigin.isolated && treeId && isolateDepth
        ? neighborsWithin(model, treeId, isolateDepth)
        : null
      : neighborIds,
  );
  const treeVisible = (n: ConceptNode) => (!match || match(n)) && passes(n, hidden, facetSel, treeScope);
  const visibleSorted = $derived(model.nodes.filter(treeVisible).sort((a, b) => a.title.localeCompare(b.title)));
  const listing = $derived.by(() => {
    if (!treeId) return { tree: null as ConceptTree | null, rest: visibleSorted };
    // neighborIds non-null implies isolateDepth is 1 | 2 (gate at its definition).
    const tree = conceptTree(model, treeId, treeScope ? (isolateDepth as 1 | 2) : 1, treeVisible);
    if (!tree) return { tree: null, rest: visibleSorted };
    const ids = treeIds(tree);
    return { tree, rest: visibleSorted.filter((n) => !ids.has(n.id)) };
  });

  // Layout is local UI state: it must not change the shared URL or selection.
  let explorer = $state<boolean | null>(null);
  let reader = $state<boolean | null>(null);
  let wide = $state(false);
  const narrow = $derived(viewport.width < 900);
  const singlePanel = $derived(viewport.width < 1180);
  const hasDoc = $derived(sel.kind !== "none" || !!cardsIndexDoc);
  const sideOpen = $derived(!wide && (explorer ?? (!narrow && !(singlePanel && reader))));
  const panelOpen = $derived(!wide && hasDoc && (reader ?? viewport.width >= 1180));
  const leftInset = $derived(sideOpen && !narrow ? SIDEBAR_W : 0);
  const horizontalRoom = 820;
  const panelPx = (width: number) => {
    if (width <= 600) return width;
    // Widen only into spare room, leaving space for the cards.
    const available = width - leftInset - horizontalRoom;
    const preferred = Math.min(520, Math.max(460, available));
    return Math.min(panelW || preferred, width * 0.92);
  };
  const rightInset = $derived(panelOpen && !narrow ? panelPx(viewport.width) : 0);
  const cardsDepth = $derived(isolateDepth === 2 ? 2 : 1);
  const cardsGraph = $derived.by(() => {
    if (viewMode !== "cards") return null;
    if (focusedConcept) return cardGraph(model, focusedConcept.id, cardsDepth, visible);
    if (cardsBundle) return bundleCardGraph(model, cardsBundle, cardsDepth, visible);
    return rootCardGraph(model, visible, cardsDepth);
  });
  function showExplorer(v: boolean) {
    wide = false;
    explorer = v;
    if (v && singlePanel) {
      reader = false;
      linkedReader = false;
    }
  }
  let readerOrigin: "explorer" | "cards" | "graph" = "cards";
  let linkedReader = false;
  function showReader(v: boolean) {
    if (!v) linkedReader = false;
    if (v && !panelOpen) readerOrigin = sideOpen ? "explorer" : viewMode;
    wide = false;
    reader = v;
    if (v) {
      indexPanelHidden = false;
      if (singlePanel) explorer = false;
    }
  }
  const filteredHits = (excluded: ReadonlySet<string>, facets: Record<string, string>) => {
    const unrestricted = !excluded.size && !Object.values(facets).some((v) => v !== "all");
    return hits.filter((h) =>
      h.kind === "concept" ? !excluded.has(h.type) && facetOk(model.byId[h.id]!, facets) : unrestricted,
    );
  };
  const searchHits = $derived(filteredHits(hidden, facetSel));
  // Count each type before type selection. Search, unlike browsing, spans the whole bundle.
  const availableByType = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const n of model.nodes) {
      if (match ? !match(n) : treeScope && !treeScope.has(n.id)) continue;
      if (facetOk(n)) counts.set(n.type, (counts.get(n.type) ?? 0) + 1);
    }
    return counts;
  });
  function applyFilters(hiddenTypes: string[], facets: Record<string, string>) {
    const want = new Set(hiddenTypes);
    for (const t of [...hidden]) if (!want.has(t)) hidden.delete(t);
    for (const t of want) hidden.add(t);
    facetSel = Object.fromEntries(
      model.facets.map((f) => {
        const v = facets[f.name];
        return [f.name, v && f.values.includes(v) ? v : "all"];
      }),
    );
  }
  return {
    model,
    get sideOpen() {
      return sideOpen;
    },
    get panelOpen() {
      return panelOpen;
    },
    get maximized() {
      return wide;
    },
    get phone() {
      return viewport.width <= 600;
    },
    get narrow() {
      return narrow;
    },
    get singlePanel() {
      return singlePanel;
    },
    get canRead() {
      return sel.kind !== "none" || (viewMode === "cards" && !!(cardsBundle || model.root));
    },
    get leftInset() {
      return leftInset;
    },
    get rightInset() {
      return rightInset;
    },
    get cardsGraph() {
      return cardsGraph;
    },
    get secondHop() {
      return secondHop;
    },
    setSecondHop(mode: SecondHop) {
      secondHop = mode;
      if (typeof localStorage !== "undefined") localStorage.setItem(SECOND_HOP_KEY, mode);
    },
    resize(width: number, height: number) {
      if (width < 900 !== narrow || width < 1180 !== singlePanel) {
        explorer = null;
        reader = null;
      }
      if (width <= 600) wide = false;

      viewport = { width, height };
    },
    showExplorer,
    showReader,
    get readerOrigin() {
      return readerOrigin;
    },
    get linkedReader() {
      return linkedReader;
    },
    restoreReader(origin: typeof readerOrigin, linked: boolean) {
      showReader(true);
      readerOrigin = origin;
      linkedReader = linked;
    },
    setLinkedReader(linked: boolean) {
      linkedReader = linked;
    },
    returnFromReader() {
      if (this.phone && linkedReader) {
        history.back();
        return;
      }
      showReader(false);
      if (readerOrigin === "explorer") showExplorer(true);
      else if (viewMode !== readerOrigin) this.setViewMode(readerOrigin);
    },
    maximize() {
      if (viewport.width > 600) wide = !wide;
    },
    // Keep the last results position across sidebar unmounts, not reloads.
    get treeId() {
      return treeId;
    },
    get treeOrigin() {
      return treeOrigin;
    },
    restoreTree(origin: TreeOrigin, top: number) {
      savedOrigin = origin;
      this.treePosition.id = origin.id;
      this.treePosition.top = top;
    },
    openTreeRow(id: string) {
      const origin = treeOrigin ?? { id: treeId, isolated: !!selectedConcept };
      const top = this.treePosition.top;
      this.selectConcept(id);
      if (this.phone) this.restoreTree(origin, top);
      if (singlePanel) showReader(true);
    },
    // Rotating a mounted Explorer may show a different pin temporarily.
    get treePosition() {
      return savedOrigin && !this.phone ? widerTree : originalTree;
    },
    searchPosition: { query: "", top: 0, focusKey: "" },
    get searchHits() {
      return searchHits;
    },
    get excludedHits() {
      return hits.length - searchHits.length;
    },
    openHit(h: Hit, origin: "search" | "result" | "pointer" = "pointer") {
      this.searchPosition.focusKey =
        !singlePanel || origin === "pointer" ? "" : origin === "search" ? "search" : `${h.kind}:${h.id}`;
      if (h.kind === "concept") this.selectConcept(h.id);
      else if (h.kind === "file") this.selectFile(h.id);
      else if (h.kind === "dir") this.selectDir(h.id);
      else if (h.id) this.focusBundle(h.id);
      else {
        this.setViewMode("cards");
        this.clearSelection();
      }
      showReader(true);
    },
    get availableByType() {
      return availableByType;
    },
    applyFilters,
    previewCount(hiddenTypes: string[], facets: Record<string, string>) {
      const excluded = new Set(hiddenTypes);
      return query.trim()
        ? filteredHits(excluded, facets).length
        : model.nodes.filter((n) => passes(n, excluded, facets, treeScope)).length;
    },
    resetFilters() {
      hidden.clear();
      facetSel = Object.fromEntries(model.facets.map((f) => [f.name, "all"]));
    },

    get sel() {
      return sel;
    },
    get fly() {
      return fly;
    },
    get selSeq() {
      return selSeq;
    },
    get selectedConcept() {
      return selectedConcept;
    },
    get backConcept() {
      return backConcept;
    },
    get focusedConcept() {
      return focusedConcept;
    },
    get sceneSelectedIndex() {
      return sceneSelectedIndex;
    },
    selectConcept(id: string, flyTo = true) {
      if (!model.byId[id]) return;
      // A canvas selection is a new focus even when it matches a former tree root.
      if (originalTree.id === id) originalTree.top = 0;
      savedOrigin = null;
      sel = { kind: "concept", id };
      lastConceptId = id;
      cardsBundle = null;
      indexPanelHidden = false;
      fly = flyTo;
      selSeq++;
    },
    selectFile(path: string) {
      if (!model.files[path]) return;
      savedOrigin = null;
      sel = { kind: "file", path };
    },
    selectDir(path: string) {
      if (!model.dirs[path]) return;
      savedOrigin = null;
      sel = { kind: "dir", path };
    },
    clearSelection() {
      savedOrigin = null;
      sel = { kind: "none" };
      lastConceptId = null;
      cardsBundle = null;
      fly = false;
      selSeq++;
      // Graph isolation is anchored on the selection, so it goes with it;
      // cards hops are a layout setting and stay.
      if (viewMode === "graph") isolateDepth = 0;
    },
    get cardsBundle() {
      return cardsBundle;
    },
    /** Center the cards view on a sub-bundle's index.md (dir card click or
     *  an index link in any panel — it navigates, so it enters the view
     *  that can show it). */
    focusBundle(path: string) {
      if (!Object.hasOwn(model.bundles, path)) return;
      savedOrigin = null;
      cardsBundle = path;
      viewMode = "cards";
      if (isolateDepth === 0) isolateDepth = 2;
      sel = { kind: "none" };
      lastConceptId = null;
      indexPanelHidden = false;
      fly = false;
      selSeq++;
    },
    /** Close a file/dir panel without navigating: the cards focus (bundle)
     *  and hop depth underneath stay put — a dismissal, not a clear. */
    dismissSelection() {
      savedOrigin = null;
      sel = { kind: "none" };
      lastConceptId = null;
      fly = false;
      selSeq++;
    },
    get cardsIndexDoc() {
      return cardsIndexDoc;
    },
    /** Dismiss the focused index's panel until the next navigation. */
    hideIndexPanel() {
      indexPanelHidden = true;
    },

    hidden,
    toggleType(t: string) {
      hidden.has(t) ? hidden.delete(t) : hidden.add(t);
    },
    showAllTypes() {
      hidden.clear();
    },
    hideAllTypes() {
      for (const t of model.allTypes) hidden.add(t);
    },
    soloType(t: string) {
      soloTypes([t]);
    },
    toggleGroup(g: string) {
      const types = model.groupTypes[g] ?? [];
      const allHidden = types.length > 0 && types.every((t) => hidden.has(t));
      for (const t of types) allHidden ? hidden.delete(t) : hidden.add(t);
    },
    soloGroup(g: string) {
      soloTypes(model.groupTypes[g] ?? []);
    },
    get navigationSeq() {
      return navigationSeq;
    },
    /** Replace the whole filter state (hash navigation). */
    setFilters(
      hiddenTypes: string[],
      q: string,
      isolate: 0 | 1 | 2 = 2,
      sel: Record<string, string> = {},
      view: "graph" | "cards" = "cards",
      flow: "v" | "h" | "auto" = "auto",
    ) {
      savedOrigin = null;
      navigationSeq++;
      applyFilters(hiddenTypes, sel);
      query = q;
      isolateDepth = view === "cards" && isolate === 0 ? 2 : isolate;
      viewMode = view;
      flowParam = flow;
    },
    get hiddenMatchCount() {
      return hiddenMatchCount;
    },

    get isolateDepth() {
      return isolateDepth;
    },
    setIsolate(depth: 0 | 1 | 2) {
      isolateDepth = depth === 1 || depth === 2 ? depth : 0;
    },
    get neighborIds() {
      return neighborIds;
    },

    get viewMode() {
      return viewMode;
    },
    setViewMode(v: "graph" | "cards") {
      if (v !== "graph" && v !== "cards") return;
      viewMode = v;
      indexPanelHidden = false;
      // Each view's own default depth: graph isolation is opt-in, cards
      // always show a ring count.
      if (v === "graph") isolateDepth = 0;
      else if (isolateDepth === 0) isolateDepth = 2;
    },
    /** Card-layout ring depth: the view inherently shows the direct ring, so
     *  only 2 hops (the default) widens it; anything else means 1. */
    get cardsDepth(): 1 | 2 {
      return cardsDepth;
    },
    get flowParam() {
      return flowParam;
    },
    get cardFlow() {
      return flowParam === "auto" ? initialFlow : flowParam;
    },
    setCardFlow(f: "v" | "h") {
      if (f === "v" || f === "h") flowParam = f;
    },

    get facetSel() {
      return facetSel;
    },
    get facetActive() {
      return facetActive;
    },
    setFacet(name: string, v: string) {
      const f = model.facets.find((f) => f.name === name);
      if (!f) return;
      facetSel = { ...facetSel, [name]: f.values.includes(v) ? v : "all" };
    },

    get query() {
      return query;
    },
    set query(v: string) {
      query = v;
    },
    get match() {
      return match;
    },
    visible,
    get visibleSorted() {
      return visibleSorted;
    },
    get listing() {
      return listing;
    },

    get hover() {
      return hover;
    },
    set hover(v: Hover | null) {
      hover = v;
    },

    get panelW() {
      return panelW;
    },
    setPanelW(px: number) {
      panelW = px;
    },
    persistPanelW() {
      if (panelW && typeof localStorage !== "undefined") localStorage.setItem(PANEL_KEY, String(panelW));
    },
    /** Effective panel width in px for a given stage width. */
    panelPx(stageWidth: number) {
      return panelPx(stageWidth);
    },

    get legendCollapsed() {
      return legendCollapsed;
    },
    setLegendCollapsed(v: boolean) {
      legendCollapsed = v;
      if (typeof localStorage !== "undefined") localStorage.setItem(LEGEND_KEY, v ? "1" : "0");
    },

    get dark() {
      return dark;
    },
    set dark(v: boolean) {
      dark = v;
    },
    get paletteVersion() {
      return paletteVersion;
    },
    repaint: repaintNow,
    get themeIndex() {
      return themeIndex;
    },
    get themeChoice() {
      return themeChoice;
    },
    setTheme(i: number | null) {
      if (i !== null && !THEMES[i]) return;
      themeChoice = i;
      applyThemeVars(i);
      if (typeof localStorage !== "undefined") {
        if (i === null) localStorage.removeItem(THEME_KEY);
        else localStorage.setItem(THEME_KEY, String(i));
      }
      repaintNow();
    },
    systemSchemeChanged(isDark: boolean) {
      dark = isDark;
      repaintNow();
    },
    colorOf(t: string) {
      // Curated slot if registered in cfg.taxonomy.types; otherwise a stable
      // generated color at the theme's lightness/chroma.
      return slots[t] || nameColor(t, THEMES[themeIndex]!.gen);
    },
    /** Canvas-drawn colors, read live from the APPLIED theme's CSS vars —
     *  the single source in themes.ts — so every surface (graph labels,
     *  card faces) follows the same stops. `dark` only mirrors the OS
     *  scheme; a toggle pick overrides it, and these track the pick. */
    theme() {
      return {
        bg: cssVar("--canvas"),
        labelInk: cssVar("--ink-2"),
        labelStroke: cssVar("--surface-1"),
        /** Primary page ink — card-face text. */
        ink: cssVar("--ink-1"),
        /** Structural neutral — root/dir card fill and borders. */
        neutral: cssVar("--baseline"),
      };
    },
  };
}

export type VizState = ReturnType<typeof createVizState>;

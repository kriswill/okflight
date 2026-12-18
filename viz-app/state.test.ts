import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { buildModel, type ConceptTree } from "./data";
import { createVizState } from "./state.svelte";
import { cfg, node } from "./test-helpers";

const model = () =>
  buildModel({
    nodes: [
      node("a", "Decision", "Alpha", { desc: "first decision", fm: { tags: ["stow", "symlinks"] } }),
      node("b", "Pattern", "Beta"),
      node("c", "Decision", "Gamma"),
    ],
    edges: [{ s: "a", t: "b" }],
    files: { "flakes/okf/viz.ts": { html: "", lines: 1, size: 10, date: "", lang: "ts", refs: ["a"] } },
    dirs: { "flakes/ccglass": { files: ["flakes/ccglass/flake.nix"], dirs: [], date: "2026-01-01", refs: ["a"] } },
    root: { title: "KB", desc: "", body: "# kb\nroot body", links: [{ kind: "dir" as const, path: "notes" }] },
    bundles: {
      notes: { title: "Notes", desc: "", body: "# notes\nnotes body", links: [{ kind: "concept" as const, id: "a" }] },
    },
  });

beforeEach(() => localStorage.clear());

describe("selection", () => {
  test("selectConcept sets sel, fly, scene index", () => {
    const s = createVizState(model());
    s.selectConcept("a");
    expect(s.sel).toEqual({ kind: "concept", id: "a" });
    expect(s.fly).toBe(true);
    expect(s.selectedConcept?.title).toBe("Alpha");
    expect(s.sceneSelectedIndex).toBe(0);
  });

  test("unknown ids are ignored", () => {
    const s = createVizState(model());
    s.selectConcept("nope");
    s.selectFile("nope.ts");
    s.selectDir("nope");
    expect(s.sel).toEqual({ kind: "none" });
  });

  test("file view keeps scene emphasis and back-link on last concept", () => {
    const s = createVizState(model());
    s.selectConcept("a");
    s.selectFile("flakes/okf/viz.ts");
    expect(s.sel).toEqual({ kind: "file", path: "flakes/okf/viz.ts" });
    expect(s.selectedConcept).toBeNull();
    expect(s.backConcept?.id).toBe("a");
    expect(s.sceneSelectedIndex).toBe(0);
  });

  // The selSeq contract drives the graph's fly/emphasis effect (GraphView
  // reads `void viz.selSeq` as its trigger): concept navigations must bump
  // it — including reselecting the same concept, which re-flies the camera —
  // while file/dir panels must NOT, or opening a file would fly the graph.
  test("selSeq bumps on every concept selection, including a reselect (re-fly)", () => {
    const s = createVizState(model());
    const before = s.selSeq;
    s.selectConcept("a");
    expect(s.selSeq).toBe(before + 1);
    s.selectConcept("a"); // same node again: still a new fly
    expect(s.selSeq).toBe(before + 2);
    expect(s.fly).toBe(true);
  });

  test("selectFile/selectDir never bump selSeq or move the scene selection (no scene churn)", () => {
    const s = createVizState(model());
    s.selectConcept("a");
    const seq = s.selSeq;
    const idx = s.sceneSelectedIndex;
    s.selectFile("flakes/okf/viz.ts");
    s.selectDir("flakes/ccglass");
    expect(s.selSeq).toBe(seq);
    expect(s.sceneSelectedIndex).toBe(idx);
  });

  test("dir view keeps scene emphasis and back-link on last concept", () => {
    const s = createVizState(model());
    s.selectConcept("a");
    s.selectDir("flakes/ccglass");
    expect(s.sel).toEqual({ kind: "dir", path: "flakes/ccglass" });
    expect(s.selectedConcept).toBeNull();
    expect(s.backConcept?.id).toBe("a");
    expect(s.sceneSelectedIndex).toBe(0);
  });

  test("clearSelection resets everything", () => {
    const s = createVizState(model());
    s.selectConcept("a");
    s.clearSelection();
    expect(s.sel).toEqual({ kind: "none" });
    expect(s.backConcept).toBeNull();
    expect(s.sceneSelectedIndex).toBeNull();
  });

  test("a phone tree return survives rotation but explicit canvas navigation reveals the pin", () => {
    const s = createVizState(model());
    s.resize(390, 800);
    s.selectConcept("a");
    s.showExplorer(true);
    s.treePosition.id = "a";
    s.treePosition.top = 90;
    s.openTreeRow("b");
    s.resize(844, 390);
    expect(s.treeId).toBe("b");
    s.resize(390, 844);
    s.returnFromReader();
    expect(s.treeId).toBe("a");
    expect(s.treePosition.top).toBe(90);
    s.showExplorer(false);
    s.selectConcept("a", false);
    expect(s.treePosition.top).toBe(0);
    s.setViewMode("graph");
    s.treePosition.top = 140;
    s.selectConcept("a");
    expect(s.treePosition.top).toBe(0);
  });

  for (const kind of ["file", "dir", "bundle"])
    test(`a ${kind} selection releases the phone tree's isolation`, () => {
      const s = createVizState(model());
      s.resize(390, 800);
      s.selectConcept("a");
      s.showExplorer(true);
      s.openTreeRow("b");
      s.returnFromReader();
      expect(s.treeId).toBe("a");
      expect(s.previewCount([], {})).toBe(2);
      if (kind === "bundle") s.focusBundle("notes");
      else if (kind === "file") s.selectFile("flakes/okf/viz.ts");
      else s.selectDir("flakes/ccglass");
      expect(s.treeId).toBe(kind === "bundle" ? null : "b");
      expect(s.listing.rest.map((n) => n.id)).toContain("c");
      expect(s.previewCount([], {})).toBe(3);
    });

  test("focusBundle clears the selection and back-link; unknown paths ignored", () => {
    const s = createVizState(model());
    s.selectConcept("a");
    s.focusBundle("notes");
    expect(s.cardsBundle).toBe("notes");
    expect(s.sel).toEqual({ kind: "none" });
    expect(s.focusedConcept).toBeNull();
    s.focusBundle("ghost");
    expect(s.cardsBundle).toBe("notes");
    s.focusBundle("constructor"); // inherited prototype keys are not bundles
    expect(s.cardsBundle).toBe("notes");
  });

  test("focusBundle enters the cards view — index links navigate from the graph too", () => {
    const s = createVizState(model());
    s.setViewMode("graph");
    expect(s.viewMode).toBe("graph");
    s.focusBundle("notes");
    expect(s.viewMode).toBe("cards");
    expect(s.cardsBundle).toBe("notes");
  });

  test("selecting a concept or clearing leaves bundle focus", () => {
    const s = createVizState(model());
    s.focusBundle("notes");
    s.selectConcept("a");
    expect(s.cardsBundle).toBeNull();
    s.focusBundle("notes");
    s.clearSelection();
    expect(s.cardsBundle).toBeNull();
  });

  test("file/dir detail views keep the bundle focus underneath", () => {
    const s = createVizState(model());
    s.focusBundle("notes");
    s.selectFile("flakes/okf/viz.ts");
    expect(s.cardsBundle).toBe("notes");
  });

  test("dismissSelection closes a panel without navigating away from the bundle", () => {
    const s = createVizState(model());
    s.focusBundle("notes");
    s.setIsolate(2);
    s.selectFile("flakes/okf/viz.ts");
    s.dismissSelection();
    expect(s.sel).toEqual({ kind: "none" });
    expect(s.cardsBundle).toBe("notes"); // clearSelection would wipe this
    expect(s.isolateDepth).toBe(2); // …and reset this
  });

  test("cardsIndexDoc: the focused index doc, cards view only, no selection open", () => {
    const s = createVizState(model());
    s.setViewMode("graph");
    expect(s.cardsIndexDoc).toBeNull(); // graph view
    s.setViewMode("cards");
    expect(s.cardsIndexDoc?.title).toBe("KB"); // root focus
    s.focusBundle("notes");
    expect(s.cardsIndexDoc?.title).toBe("Notes");
    s.selectFile("flakes/okf/viz.ts"); // a file panel takes over
    expect(s.cardsIndexDoc).toBeNull();
    s.clearSelection();
    s.selectConcept("a"); // concept panel takes over
    expect(s.cardsIndexDoc).toBeNull();
  });

  test("hideIndexPanel dismisses until the next navigation", () => {
    const s = createVizState(model());
    s.setViewMode("cards");
    s.hideIndexPanel();
    expect(s.cardsIndexDoc).toBeNull();
    s.focusBundle("notes"); // navigating reopens
    expect(s.cardsIndexDoc?.title).toBe("Notes");
    s.hideIndexPanel();
    expect(s.cardsIndexDoc).toBeNull();
    s.clearSelection(); // background click: stays hidden at the root
    expect(s.cardsIndexDoc).toBeNull();
    s.selectConcept("a"); // any panel navigation re-arms it…
    s.clearSelection();
    expect(s.cardsIndexDoc?.title).toBe("KB"); // …so closing lands back on the index
    s.hideIndexPanel();
    s.setViewMode("graph");
    s.setViewMode("cards"); // re-entering the view reopens too
    expect(s.cardsIndexDoc?.title).toBe("KB");
  });
});

describe("filtering", () => {
  test("toggleType hides and shows", () => {
    const s = createVizState(model());
    s.toggleType("Decision");
    expect(s.visible(s.model.nodes[0]!)).toBe(false);
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["b"]);
    s.toggleType("Decision");
    expect(s.visibleSorted).toHaveLength(3);
  });

  test("query matches title/id/desc/type/tags, case-insensitive", () => {
    const s = createVizState(model());
    s.query = "ALPHA";
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["a"]);
    s.query = "pattern";
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["b"]);
    s.query = "first decision";
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["a"]);
    s.query = "symlink";
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["a"]);
    s.query = "";
    expect(s.visibleSorted).toHaveLength(3);
  });

  test("visibleSorted sorts by title", () => {
    const s = createVizState(model());
    expect(s.visibleSorted.map((n) => n.title)).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  test("showAllTypes / hideAllTypes", () => {
    const s = createVizState(model());
    s.hideAllTypes();
    expect(s.visibleSorted).toHaveLength(0);
    expect(s.hidden.size).toBe(2); // Decision + Pattern
    s.showAllTypes();
    expect(s.visibleSorted).toHaveLength(3);
  });

  test("soloType isolates, re-solo restores, solo elsewhere switches", () => {
    const s = createVizState(model());
    s.soloType("Decision");
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["a", "c"]);
    s.soloType("Pattern"); // switch the solo, not additive
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["b"]);
    s.soloType("Pattern"); // solo again = restore all
    expect(s.visibleSorted).toHaveLength(3);
  });

  test("setFilters replaces hidden set and query wholesale", () => {
    const s = createVizState(model());
    s.toggleType("Pattern");
    s.setFilters(["Decision"], "gamma");
    expect([...s.hidden]).toEqual(["Decision"]);
    expect(s.query).toBe("gamma");
    s.setFilters([], "");
    expect(s.hidden.size).toBe(0);
    expect(s.visibleSorted).toHaveLength(3);
  });

  test("toggleGroup/soloGroup act across every type in the group, leaving other groups untouched", () => {
    const groupModel = () =>
      buildModel({
        nodes: [
          node("decisions/x", "Decision", "X"),
          node("patterns/y", "Pattern", "Y"),
          node("modules/z", "Alpha Module", "Z"),
        ],
        edges: [],
        cfg: cfg(),
      });
    const s = createVizState(groupModel());
    s.toggleGroup("Knowledge"); // Decision + Pattern
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["modules/z"]);
    s.toggleGroup("Knowledge");
    expect(s.visibleSorted).toHaveLength(3);

    s.soloGroup("Knowledge"); // hides every other group's types (System here)
    expect(s.visibleSorted.map((n) => n.id).sort()).toEqual(["decisions/x", "patterns/y"]);
    s.soloGroup("Knowledge"); // solo again restores all
    expect(s.visibleSorted).toHaveLength(3);
  });

  test("toggleGroup escalates a partially-hidden group to fully hidden, never un-hides", () => {
    const groupModel = () =>
      buildModel({
        nodes: [
          node("decisions/x", "Decision", "X"),
          node("patterns/y", "Pattern", "Y"),
          node("modules/z", "Alpha Module", "Z"),
        ],
        edges: [],
        cfg: cfg(),
      });
    const s = createVizState(groupModel());
    s.toggleType("Decision"); // mixed state: Decision hidden, Pattern visible, both in Knowledge
    s.toggleGroup("Knowledge");
    expect(s.hidden.has("Decision")).toBe(true); // stays hidden
    expect(s.hidden.has("Pattern")).toBe(true); // escalates to fully hidden, not un-hidden
  });

  test("soloGroup hides every other group when 3+ groups are present", () => {
    const threeGroupModel = () =>
      buildModel({
        nodes: [
          node("decisions/x", "Decision", "X"),
          node("modules/z", "Alpha Module", "Z"),
          node("packages/p", "Nix Package", "P"),
        ],
        edges: [],
        cfg: cfg(),
      });
    const s = createVizState(threeGroupModel());
    s.soloGroup("Knowledge");
    expect(s.hidden.has("Alpha Module")).toBe(true);
    expect(s.hidden.has("Nix Package")).toBe(true);
    expect(s.hidden.has("Decision")).toBe(false);
    s.soloGroup("Knowledge"); // restore
    expect(s.hidden.size).toBe(0);
  });

  test("toggleGroup on an absent group name is a no-op", () => {
    const s = createVizState(model());
    s.toggleGroup("NoSuchGroup");
    expect(s.hidden.size).toBe(0);
  });

  test("soloGroup on an absent group name hides everything (soloing an empty set shows nothing)", () => {
    const s = createVizState(model());
    s.soloGroup("NoSuchGroup");
    expect(s.visibleSorted).toHaveLength(0);
  });

  test("hiddenMatchCount counts search hits suppressed by type toggles", () => {
    const s = createVizState(model());
    expect(s.hiddenMatchCount).toBe(0);
    s.toggleType("Decision");
    expect(s.hiddenMatchCount).toBe(0); // no query — nothing "swallowed"
    s.query = "gamma";
    expect(s.visibleSorted).toHaveLength(0);
    expect(s.hiddenMatchCount).toBe(1);
    s.showAllTypes();
    expect(s.hiddenMatchCount).toBe(0);
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["c"]);
  });
});

describe("neighborhood isolation", () => {
  const isoModel = () =>
    buildModel({
      nodes: [
        node("a", "Decision", "Alpha"),
        node("b", "Pattern", "Beta"),
        node("c", "Pattern", "Gamma"),
        node("d", "Pattern", "Delta"),
      ],
      edges: [
        { s: "a", t: "b" },
        { s: "b", t: "c" },
      ],
    });

  test("setIsolate(1) restricts visibleSorted to the selection's 1-hop neighborhood", () => {
    const s = createVizState(isoModel());
    s.selectConcept("a");
    s.setIsolate(1);
    expect(s.visibleSorted.map((n) => n.id).sort()).toEqual(["a", "b"]);
  });

  test("setIsolate(2) reaches one more hop", () => {
    const s = createVizState(isoModel());
    s.selectConcept("a");
    s.setIsolate(2);
    expect(s.visibleSorted.map((n) => n.id).sort()).toEqual(["a", "b", "c"]);
  });

  test("isolation ANDs with type-hidden filters", () => {
    const s = createVizState(isoModel());
    s.selectConcept("a");
    s.setIsolate(2);
    s.toggleType("Pattern");
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["a"]); // b, c are Pattern, hidden by type too
  });

  test("clearSelection resets graph isolation (anchored on the selection)", () => {
    const s = createVizState(isoModel());
    s.setViewMode("graph");
    s.selectConcept("a");
    s.setIsolate(2);
    s.clearSelection();
    expect(s.isolateDepth).toBe(0);
    expect(s.visibleSorted).toHaveLength(4);
  });

  test("clearSelection keeps cards hops (a layout setting, not a selection one)", () => {
    const s = createVizState(isoModel());
    s.selectConcept("a");
    s.setIsolate(1);
    s.clearSelection();
    expect(s.isolateDepth).toBe(1);
    expect(s.visibleSorted).toHaveLength(4); // no anchor: nothing restricted
  });

  test("switching views applies each view's default depth", () => {
    const s = createVizState(isoModel());
    expect(s.isolateDepth).toBe(2); // cards default
    s.setViewMode("graph");
    expect(s.isolateDepth).toBe(0); // graph isolation is opt-in
    s.setViewMode("cards");
    expect(s.isolateDepth).toBe(2); // never 0 in cards
    s.setIsolate(1);
    s.setViewMode("graph");
    s.setViewMode("cards");
    expect(s.isolateDepth).toBe(2);
  });

  test("isolation is sticky across concept-to-concept navigation, re-rooting on the new selection", () => {
    const s = createVizState(isoModel());
    s.selectConcept("a");
    s.setIsolate(1);
    s.selectConcept("c");
    expect(s.isolateDepth).toBe(1);
    expect(s.visibleSorted.map((n) => n.id).sort()).toEqual(["b", "c"]);
  });

  test("setIsolate clamps invalid depths to 0", () => {
    const s = createVizState(isoModel());
    s.selectConcept("a");
    s.setIsolate(3 as never);
    expect(s.isolateDepth).toBe(0);
  });

  test("hiddenMatchCount ignores matches suppressed only by isolation, not type", () => {
    const s = createVizState(isoModel());
    s.selectConcept("a");
    s.setIsolate(1); // neighborhood = {a, b}; c and d are isolation-hidden, no type hidden
    s.query = "gamma"; // matches c, which is Pattern (not type-hidden) but outside the 1-hop neighborhood
    expect(s.visibleSorted).toHaveLength(0); // c matches but isn't in the neighborhood
    expect(s.hiddenMatchCount).toBe(0); // hiddenMatchCount only tracks type-hidden suppression
  });

  test("setFilters accepts an isolate depth; defaults to 2 (cards) for existing 2-arg calls, and 0 in cards means 2", () => {
    const s = createVizState(isoModel());
    s.selectConcept("a");
    s.setFilters(["Pattern"], "");
    expect(s.isolateDepth).toBe(2);
    s.setFilters([], "", 1);
    expect(s.isolateDepth).toBe(1);
    s.setFilters([], "", 0);
    expect(s.isolateDepth).toBe(2);
    s.setFilters([], "", 0, {}, "graph");
    expect(s.isolateDepth).toBe(0);
  });

  test("opening a file/dir view suspends isolation (anchored on selectedConcept, not focusedConcept)", () => {
    const s = createVizState(model()); // a-b edge, plus a file and a dir to select
    s.selectConcept("a");
    s.setIsolate(1);
    expect(s.visibleSorted.map((n) => n.id).sort()).toEqual(["a", "b"]);
    s.selectFile("flakes/okf/viz.ts");
    expect(s.isolateDepth).toBe(1); // sticky: not reset by selectFile
    expect(s.neighborIds).toBeNull(); // but inactive: selectedConcept is null while a file view is open
    expect(s.visibleSorted).toHaveLength(3); // isolation stops restricting the list
    s.selectDir("flakes/ccglass");
    expect(s.neighborIds).toBeNull();
    expect(s.visibleSorted).toHaveLength(3);
  });
});

describe("pinned concept listing", () => {
  // a—b—c chain plus disconnected d (titles: Alpha, Beta, Gamma, Delta).
  const listModel = () =>
    buildModel({
      nodes: [
        node("a", "Decision", "Alpha"),
        node("b", "Pattern", "Beta"),
        node("c", "Pattern", "Gamma"),
        node("d", "Pattern", "Delta"),
      ],
      edges: [
        { s: "a", t: "b" },
        { s: "b", t: "c" },
      ],
    });
  const treeShape = (t: ConceptTree | null): unknown =>
    t === null ? null : t.children.length ? [t.node.id, t.children.map((c) => treeShape(c))] : t.node.id;

  test("no selection keeps the flat alphabetical list", () => {
    const s = createVizState(listModel());
    expect(s.listing.tree).toBeNull();
    expect(s.listing.rest.map((n) => n.id)).toEqual(["a", "b", "d", "c"]); // Alpha, Beta, Delta, Gamma
  });

  test("selection with isolation off pins the anchor with direct links; rest excludes tree members", () => {
    const s = createVizState(listModel());
    s.setViewMode("graph"); // isolation off
    s.selectConcept("a");
    expect(treeShape(s.listing.tree)).toEqual(["a", ["b"]]);
    expect(s.listing.rest.map((n) => n.id)).toEqual(["d", "c"]); // Delta, Gamma
  });

  test("isolation depth controls nesting depth and empties the rest", () => {
    const s = createVizState(listModel());
    s.selectConcept("a");
    s.setIsolate(2);
    expect(treeShape(s.listing.tree)).toEqual(["a", [["b", ["c"]]]]);
    expect(s.listing.rest).toHaveLength(0);
    s.setIsolate(1);
    expect(treeShape(s.listing.tree)).toEqual(["a", ["b"]]);
    expect(s.listing.rest).toHaveLength(0);
  });

  test("type filters prune the tree", () => {
    const s = createVizState(listModel());
    s.selectConcept("a");
    s.setIsolate(2);
    s.toggleType("Pattern"); // hides b and c
    expect(treeShape(s.listing.tree)).toBe("a");
    expect(s.listing.rest).toHaveLength(0);
  });

  test("a file view keeps the pin on the back concept at depth 1 with the rest expanded", () => {
    const s = createVizState(model());
    s.selectConcept("a");
    s.setIsolate(1);
    s.selectFile("flakes/okf/viz.ts");
    expect(treeShape(s.listing.tree)).toEqual(["a", ["b"]]); // anchored on backConcept
    expect(s.listing.rest.map((n) => n.id)).toEqual(["c"]); // isolation suspended: rest reappears
  });

  test("the anchor stays pinned under a non-matching search", () => {
    const s = createVizState(listModel());
    s.setViewMode("graph"); // isolation off
    s.selectConcept("a");
    s.query = "gamma"; // matches only c, two hops away
    expect(treeShape(s.listing.tree)).toBe("a"); // b fails the search and is spliced out; anchor kept
    expect(s.listing.rest.map((n) => n.id)).toEqual(["c"]);
  });
});

describe("focusedConcept", () => {
  test("is the selection, or the last concept while a file/dir view is open", () => {
    const s = createVizState(model());
    expect(s.focusedConcept).toBeNull();
    s.selectConcept("a");
    expect(s.focusedConcept?.id).toBe("a");
    s.selectFile("flakes/okf/viz.ts");
    expect(s.focusedConcept?.id).toBe("a");
  });
});

describe("facet lenses", () => {
  const platModel = () =>
    buildModel({
      nodes: [
        node("modules/nh", "Alpha Module", "Nh"),
        node("modules/keyring", "Beta Module", "Keyring"),
        node("modules/tmux", "Dual Module", "Tmux"), // unlisted type -> unresolved, always visible
        node("decisions/x", "Decision", "Decide"), // unlisted type -> unresolved, always visible
      ],
      edges: [],
      cfg: cfg(),
    });

  test("default is 'all' for every facet — every node visible", () => {
    const s = createVizState(platModel());
    expect(s.facetSel).toEqual({ platform: "all" });
    expect(s.visibleSorted).toHaveLength(4);
  });

  test("macos lens shows macos + unresolved concepts, hides linux-only", () => {
    const s = createVizState(platModel());
    s.setFacet("platform", "macos");
    expect(s.visibleSorted.map((n) => n.id).sort()).toEqual(["decisions/x", "modules/nh", "modules/tmux"]);
  });

  test("linux lens shows linux + unresolved concepts, hides macos-only", () => {
    const s = createVizState(platModel());
    s.setFacet("platform", "linux");
    expect(s.visibleSorted.map((n) => n.id).sort()).toEqual(["decisions/x", "modules/keyring", "modules/tmux"]);
  });

  test("composes via AND with type and search filters", () => {
    const s = createVizState(platModel());
    s.setFacet("platform", "macos"); // {nh, tmux, x}
    s.toggleType("Dual Module"); // remove tmux -> {nh, x}
    expect(s.visibleSorted.map((n) => n.id).sort()).toEqual(["decisions/x", "modules/nh"]);
    s.query = "nh"; // -> {nh}
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["modules/nh"]);
  });

  test("setFacet clamps values outside the facet's configured values to 'all'", () => {
    const s = createVizState(platModel());
    s.setFacet("platform", "bogus");
    expect(s.facetSel.platform).toBe("all");
  });

  test("setFacet on an unknown facet name is a no-op", () => {
    const s = createVizState(platModel());
    s.setFacet("nope", "macos");
    expect(s.facetSel).toEqual({ platform: "all" });
  });

  test("a generic (no-config) model has no facet lenses at all", () => {
    const s = createVizState(model()); // no cfg -> facets []
    expect(s.facetSel).toEqual({});
    s.setFacet("platform", "macos");
    expect(s.facetSel).toEqual({});
    s.setFilters([], "", 0, { platform: "macos" });
    expect(s.facetSel).toEqual({});
  });

  test("a facet lens is global: it does NOT reset on clearSelection", () => {
    const s = createVizState(platModel());
    s.selectConcept("modules/nh");
    s.setFacet("platform", "macos");
    s.clearSelection();
    expect(s.facetSel.platform).toBe("macos"); // unlike isolate, which resets
  });

  test("setFilters accepts a facet-selection record (4th arg), defaults to 'all'", () => {
    const s = createVizState(platModel());
    s.setFilters([], "", 0, { platform: "linux" });
    expect(s.facetSel.platform).toBe("linux");
    s.setFilters([], "");
    expect(s.facetSel.platform).toBe("all");
  });

  test("multi-facet AND visibility: a concept must match every active facet's selection", () => {
    const m = buildModel({
      nodes: [
        node("a", "Alpha Module", "A", { fm: { status: "stable" } }),
        node("b", "Alpha Module", "B", { fm: { status: "draft" } }),
        node("c", "Beta Module", "C", { fm: { status: "stable" } }),
      ],
      edges: [],
      cfg: {
        facet: {
          platform: { values: ["macos", "linux"], types: { "Alpha Module": "macos", "Beta Module": "linux" } },
          status: { frontmatter: "status" },
        },
      },
    });
    const s = createVizState(m);
    s.setFacet("platform", "macos");
    expect(s.visibleSorted.map((n) => n.id).sort()).toEqual(["a", "b"]);
    s.setFacet("status", "stable");
    expect(s.visibleSorted.map((n) => n.id)).toEqual(["a"]); // must be macos AND stable
  });
});

describe("panel width", () => {
  test("phones use the full width without changing desktop reader preferences", () => {
    const s = createVizState(model());
    expect(s.panelPx(1000)).toBe(460);
    expect(s.panelPx(601)).toBe(460);
    expect(s.panelPx(600)).toBe(600);
    s.setPanelW(555);
    expect(s.panelPx(390)).toBe(390);
    expect(s.panelPx(1000)).toBe(555);
  });

  test("a wider reader uses spare canvas space without turning horizontal cards vertical", () => {
    const s = createVizState(model());
    s.selectConcept("b");
    for (const [width, expected] of [
      [1560, 460],
      [1600, 500],
      [1620, 520],
      [1920, 520],
    ] as const) {
      s.resize(width, 900);
      expect(s.rightInset).toBe(expected);
      expect(s.cardFlow).toBe("h");
    }
    s.setPanelW(480);
    expect(s.rightInset).toBe(480);
  });

  test("explicit width respected up to 92% of stage", () => {
    const s = createVizState(model());
    s.setPanelW(800);
    expect(s.panelPx(1000)).toBe(800);
    s.setPanelW(2000);
    expect(s.panelPx(1000)).toBe(920);
  });

  test("persistPanelW round-trips through localStorage", () => {
    const s = createVizState(model());
    s.setPanelW(555);
    s.persistPanelW();
    expect(localStorage.getItem("okfVizPanelW")).toBe("555");
    const s2 = createVizState(model());
    expect(s2.panelW).toBe(555);
  });
});

describe("legend collapse", () => {
  test("defaults to collapsed with no stored choice", () => {
    const s = createVizState(model());
    expect(s.legendCollapsed).toBe(true);
  });

  test("setLegendCollapsed persists and a fresh state picks up the stored value", () => {
    const s = createVizState(model());
    s.setLegendCollapsed(false);
    expect(localStorage.getItem("okfVizLegendCollapsed")).toBe("0");
    const s2 = createVizState(model());
    expect(s2.legendCollapsed).toBe(false);
  });
});

describe("palette", () => {
  test("unregistered types get stable generated colors", () => {
    const s = createVizState(model());
    const a = s.colorOf("Some Future Type");
    expect(a).toMatch(/^#[0-9a-f]{6}$/);
    expect(s.colorOf("Some Future Type")).toBe(a); // stable within an instance
    expect(createVizState(model()).colorOf("Some Future Type")).toBe(a); // and across
    expect(s.colorOf("Another Future Type")).not.toBe(a); // names get distinct hues
  });
});

describe("theme toggle", () => {
  const rootVar = (k: string) => document.documentElement.style.getPropertyValue(k);
  beforeEach(() => document.documentElement.removeAttribute("style"));
  afterEach(() => {
    localStorage.removeItem("okfVizTheme");
    document.documentElement.removeAttribute("style");
  });

  test("defaults to light (index 0) with no stored choice and light scheme", () => {
    const s = createVizState(model());
    expect(s.themeIndex).toBe(0);
    expect(rootVar("--page")).toBe(""); // no inline override until a pick
  });

  test("native controls follow the viewer theme, including a saved override", () => {
    const s = createVizState(model());
    expect(rootVar("color-scheme")).toBe(""); // let the shell follow the OS
    s.setTheme(1);
    expect(rootVar("color-scheme")).toBe("dark");
    document.documentElement.removeAttribute("style");
    const restored = createVizState(model());
    expect(rootVar("color-scheme")).toBe("dark");
    restored.setTheme(0);
    expect(rootVar("color-scheme")).toBe("light");
  });

  test("theme() serves the cards' ink/neutral from the applied stop's vars", () => {
    const s = createVizState(model());
    s.systemSchemeChanged(false); // light OS…
    s.setTheme(1); // …dark theme picked: values come from THEMES[1], not the scheme
    expect(s.dark).toBe(false);
    expect(s.theme().ink).toBe("#e6e7e9");
    expect(s.theme().bg).toBe("#050608");
    expect(s.theme().neutral).toBe("#4b4e53");
    s.setTheme(0);
    expect(s.theme().ink).toBe("#121316");
    expect(s.theme().bg).toBe("#f6f6f7");
    expect(s.theme().neutral).toBe("#c4c6ca");
  });

  test("setTheme applies inline vars, persists, and bumps the palette", () => {
    const s = createVizState(model());
    const before = s.paletteVersion;
    s.setTheme(1);
    expect(s.themeIndex).toBe(1);
    expect(rootVar("--page")).toBe("#0f1013"); // dark
    expect(localStorage.getItem("okfVizTheme")).toBe("1");
    expect(s.paletteVersion).toBe(before + 1);
    s.setTheme(99); // out of range ignored
    expect(s.themeIndex).toBe(1);
  });

  test("stored choice restores and applies on startup", () => {
    localStorage.setItem("okfVizTheme", "1");
    const s = createVizState(model());
    expect(s.themeIndex).toBe(1);
    expect(rootVar("--page")).toBe("#0f1013"); // dark
  });

  test("System drops the saved override and follows future scheme changes", () => {
    const s = createVizState(model());
    s.systemSchemeChanged(true);
    s.setTheme(0);
    s.setTheme(null);
    expect(s.themeChoice).toBeNull();
    expect(localStorage.getItem("okfVizTheme")).toBeNull();
    expect(rootVar("--page")).toBe("");
    expect(rootVar("color-scheme")).toBe("");
    expect(s.themeIndex).toBe(1);
    s.systemSchemeChanged(false);
    expect(s.themeIndex).toBe(0);
  });

  test("OS scheme flip moves the toggle only while unpicked", () => {
    const s = createVizState(model());
    s.systemSchemeChanged(true);
    expect(s.themeIndex).toBe(1); // unpicked: follows OS to dark
    s.setTheme(0); // explicit pick: light, despite OS being dark
    s.systemSchemeChanged(true); // OS "flips" (stays dark); explicit pick must hold
    expect(s.themeIndex).toBe(0); // explicit pick wins
  });
});

describe("view mode", () => {
  test("defaults to cards; setViewMode flips; invalid values ignored", () => {
    const s = createVizState(model());
    expect(s.viewMode).toBe("cards");
    s.setViewMode("graph");
    expect(s.viewMode).toBe("graph");
    s.setViewMode("nope" as never);
    expect(s.viewMode).toBe("graph");
    s.setViewMode("cards");
    expect(s.viewMode).toBe("cards");
  });

  test("cardsDepth: two rings by default; 1 hop narrows to the direct ring", () => {
    const s = createVizState(model());
    s.selectConcept("a");
    expect(s.cardsDepth).toBe(2);
    s.setIsolate(1);
    expect(s.cardsDepth).toBe(1);
    s.setIsolate(2);
    expect(s.cardsDepth).toBe(2);
  });

  test("setFilters applies the view param; omitted keeps the cards default", () => {
    const s = createVizState(model());
    s.setFilters([], "", 0, {}, "graph");
    expect(s.viewMode).toBe("graph");
    s.setFilters([], "");
    expect(s.viewMode).toBe("cards");
  });

  test("cardFlow defaults horizontal; setCardFlow flips; invalid ignored; setFilters applies", () => {
    const s = createVizState(model());
    expect(s.cardFlow).toBe("h");
    s.setCardFlow("v");
    expect(s.cardFlow).toBe("v");
    s.setCardFlow("diagonal" as never);
    expect(s.cardFlow).toBe("v");
    s.setFilters([], "", 2, {}, "cards", "h");
    expect(s.cardFlow).toBe("h");
    s.setCardFlow("v");
    s.setFilters([], "");
    expect(s.viewMode).toBe("cards");
    expect(s.cardFlow).toBe("h");
  });

  test("clearSelection leaves the view mode alone", () => {
    const s = createVizState(model());
    s.setViewMode("cards");
    s.selectConcept("a");
    s.clearSelection();
    expect(s.viewMode).toBe("cards");
  });
});

test("workspace can maximize, restore, and swap narrow panels without changing focus", () => {
  const s = createVizState(model());
  s.selectConcept("b");
  s.resize(1600, 900);
  expect(s.leftInset).toBe(280);
  expect(s.rightInset).toBe(500);
  s.maximize();
  expect(s.leftInset + s.rightInset).toBe(0);
  s.maximize();
  expect(s.leftInset + s.rightInset).toBe(780);
  s.resize(980, 800);
  s.showReader(true);
  expect(s.sideOpen).toBe(false);
  expect(s.cardFlow).toBe("h");
  s.showExplorer(true);
  expect(s.panelOpen).toBe(false);
  s.resize(390, 800);
  expect(s.sideOpen).toBe(false);
  expect(s.selectedConcept?.id).toBe("b");
});
test("bundle search reaches beyond the isolated graph without changing depth", () => {
  const s = createVizState(model());
  s.selectConcept("a");
  s.setIsolate(1);
  s.query = "gamma";
  expect(s.visibleSorted.length).toBe(0);
  expect(s.searchHits[0]?.id).toBe("c");
  s.openHit(s.searchHits[0]!);
  expect(s.selectedConcept?.id).toBe("c");
  expect(s.isolateDepth).toBe(1);
});

test("second-hop preference persists locally and ignores unknown stored values", () => {
  localStorage.setItem("okfVizSecondHop", "invalid");
  const s = createVizState(model());
  expect(s.secondHop).toBe("auto");
  for (const mode of ["compact", "labels", "auto"] as const) {
    s.setSecondHop(mode);
    expect(createVizState(model()).secondHop).toBe(mode);
  }
});

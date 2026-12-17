// Component smoke tests under happy-dom (svelte mount() verified working
// there — see docs/svelt/learnings.md 2026-07-02).
import { afterEach, describe, expect, test } from "bun:test";
import { flushSync, mount, unmount } from "svelte";
import AboutBadge from "./AboutBadge.svelte";
import AboutModal from "./AboutModal.svelte";
import ConceptList from "./ConceptList.svelte";
import { buildModel, type BuildStats } from "./data";
import DetailPanel from "./DetailPanel.svelte";
import FacetControls from "./FacetControls.svelte";
import IsolateControl from "./IsolateControl.svelte";
import Legend from "./Legend.svelte";
import Search from "./Search.svelte";
import Sidebar from "./Sidebar.svelte";
import { createVizState } from "./state.svelte";
import { cfg, node } from "./test-helpers";
import Tooltip from "./Tooltip.svelte";
import WorkspaceBar from "./WorkspaceBar.svelte";
import ViewToggle from "./ViewToggle.svelte";

const model = () =>
  buildModel({
    nodes: [
      node("a", "Decision", "Alpha", {
        desc: "the alpha decision",
        fm: { title: "Alpha", type: "Decision", resource: "flakes/okf/viz.ts", description: "uses flakes/okf/viz.ts" },
        body: "## Context\nsee [beta](b.md)",
      }),
      node("b", "Pattern", "Beta"),
    ],
    edges: [{ s: "a", t: "b" }],
    cfg: cfg(),
    files: {
      "flakes/okf/viz.ts": {
        html: '<span class="tok-k">const</span>',
        lines: 3,
        size: 2048,
        date: "2026-01-01",
        lang: "ts",
        refs: ["a"],
      },
      "docs/notes.md": {
        html: "",
        md: "# Notes\nsee [beta](../knowledge/b.md) and [viz](../flakes/okf/viz.ts)",
        lines: 2,
        size: 64,
        date: "2026-01-01",
        lang: "markdown",
        refs: ["a"],
      },
    },
  });

let cleanup: (() => void) | null = null;
const mountC = (Component: unknown, props: Record<string, unknown>) => {
  const app = mount(Component as never, { target: document.body, props: props as never });
  cleanup = () => unmount(app);
  flushSync();
};
afterEach(() => {
  cleanup?.();
  cleanup = null;
  document.body.innerHTML = "";
});

describe("Legend", () => {
  test("renders type rows with counts; click toggles visibility class", () => {
    const state = createVizState(model());
    mountC(Legend, { viz: state });
    state.setLegendCollapsed(false);
    flushSync();
    const rows = [...document.querySelectorAll(".leg")];
    // cfg taxonomy.types slots Pattern before Decision; happy-dom keeps template whitespace.
    expect(rows.map((r) => r.textContent?.replace(/\s+/g, " ").trim())).toEqual(["Pattern 1", "Decision 1"]);
    (rows[0] as HTMLElement).click();
    flushSync();
    expect(document.querySelector(".leg")!.classList.contains("off")).toBe(true);
    expect(state.hidden.has("Pattern")).toBe(true);
  });

  test("all / none header buttons flip every type at once", () => {
    const state = createVizState(model());
    mountC(Legend, { viz: state });
    state.setLegendCollapsed(false);
    flushSync();
    const [all, none] = [...document.querySelectorAll(".leg-head .lnk")] as HTMLElement[];
    expect(all!.textContent).toBe("all");
    none!.click();
    flushSync();
    expect(state.hidden.size).toBe(2);
    expect(document.querySelectorAll(".leg.off")).toHaveLength(2);
    all!.click();
    flushSync();
    expect(state.hidden.size).toBe(0);
  });

  test("all / none header buttons work while the legend body is collapsed", () => {
    localStorage.removeItem("okfVizLegendCollapsed"); // isolate from other suites
    const state = createVizState(model());
    mountC(Legend, { viz: state });
    expect(document.querySelectorAll(".leg")).toHaveLength(0); // collapsed by default
    const [all, none] = [...document.querySelectorAll(".leg-head .lnk")] as HTMLElement[];
    none!.click();
    flushSync();
    expect(state.hidden.size).toBe(2);
    all!.click();
    flushSync();
    expect(state.hidden.size).toBe(0);
  });

  test("alt-click solos a type; alt-click again restores", () => {
    const state = createVizState(model());
    mountC(Legend, { viz: state });
    state.setLegendCollapsed(false);
    flushSync();
    const pattern = document.querySelector(".leg") as HTMLElement;
    pattern.dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true }));
    flushSync();
    expect(state.hidden.has("Decision")).toBe(true);
    expect(state.hidden.has("Pattern")).toBe(false);
    pattern.dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true }));
    flushSync();
    expect(state.hidden.size).toBe(0);
  });

  test("renders one group header (both fixture types are root ids -> Knowledge)", () => {
    const state = createVizState(model());
    mountC(Legend, { viz: state });
    state.setLegendCollapsed(false);
    flushSync();
    const groups = [...document.querySelectorAll(".leg-group")];
    expect(groups.map((g) => g.textContent?.trim())).toEqual(["Knowledge"]);
  });

  test("group header click toggles every type in the group; alt-click solos the group", () => {
    const groupModel = buildModel({
      nodes: [
        node("decisions/x", "Decision", "X"),
        node("patterns/y", "Pattern", "Y"),
        node("modules/z", "Alpha Module", "Z"),
      ],
      edges: [],
      cfg: cfg(),
    });
    const state = createVizState(groupModel);
    mountC(Legend, { viz: state });
    state.setLegendCollapsed(false);
    flushSync();
    const headers = [...document.querySelectorAll(".leg-group")] as HTMLElement[];
    expect(headers.map((h) => h.textContent?.trim())).toEqual(["Knowledge", "System"]);

    headers[0]!.click(); // toggle Knowledge off
    flushSync();
    expect(state.hidden.has("Decision")).toBe(true);
    expect(state.hidden.has("Pattern")).toBe(true);
    expect(state.hidden.has("Alpha Module")).toBe(false);
    headers[0]!.click(); // toggle back on
    flushSync();
    expect(state.hidden.size).toBe(0);

    headers[0]!.dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true })); // solo Knowledge
    flushSync();
    expect(state.hidden.has("Alpha Module")).toBe(true);
    expect(state.hidden.has("Decision")).toBe(false);
    expect(state.hidden.has("Pattern")).toBe(false);
  });

  test("a fully-hidden group's header dims, matching its child rows", () => {
    const groupModel = buildModel({
      nodes: [
        node("decisions/x", "Decision", "X"),
        node("patterns/y", "Pattern", "Y"),
        node("modules/z", "Alpha Module", "Z"),
      ],
      edges: [],
      cfg: cfg(),
    });
    const state = createVizState(groupModel);
    mountC(Legend, { viz: state });
    state.setLegendCollapsed(false);
    flushSync();
    const headers = [...document.querySelectorAll(".leg-group")] as HTMLElement[];
    expect(headers.some((h) => h.classList.contains("off"))).toBe(false);
    headers[0]!.click(); // hide Knowledge entirely
    flushSync();
    const knowledge = [...document.querySelectorAll(".leg-group")].find((h) => h.textContent?.trim() === "Knowledge")!;
    const system = [...document.querySelectorAll(".leg-group")].find((h) => h.textContent?.trim() === "System")!;
    expect(knowledge.classList.contains("off")).toBe(true);
    expect(system.classList.contains("off")).toBe(false);
  });

  test("no configured dir-groups: flat alphabetical type list without group headers", () => {
    const flat = buildModel({
      nodes: [node("decisions/x", "Decision", "X"), node("patterns/y", "Pattern", "Y")],
      edges: [],
    });
    const state = createVizState(flat);
    mountC(Legend, { viz: state });
    state.setLegendCollapsed(false);
    flushSync();
    expect(document.querySelectorAll(".leg-group")).toHaveLength(0);
    expect(document.querySelectorAll(".grp")).toHaveLength(0);
    const rows = [...document.querySelectorAll(".leg")];
    expect(rows.map((r) => r.textContent?.replace(/\s+/g, " ").trim())).toEqual(["Decision 1", "Pattern 1"]);
    (rows[0] as HTMLElement).click(); // rows stay interactive in flat mode
    flushSync();
    expect(state.hidden.has("Decision")).toBe(true);
  });

  test("starts collapsed by default; the collapse button reveals and re-hides the rows", () => {
    localStorage.removeItem("okfVizLegendCollapsed"); // isolate from other suites
    const state = createVizState(model());
    expect(state.legendCollapsed).toBe(true);
    mountC(Legend, { viz: state });
    expect(document.querySelectorAll(".leg")).toHaveLength(0);
    const btn = document.querySelector(".collapse-btn") as HTMLElement;
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    btn.click();
    flushSync();
    expect(state.legendCollapsed).toBe(false);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelectorAll(".leg")).toHaveLength(2);
    btn.click();
    flushSync();
    expect(state.legendCollapsed).toBe(true);
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelectorAll(".leg")).toHaveLength(0);
  });
});

describe("ConceptList", () => {
  test("lists visible concepts sorted; click selects", () => {
    const state = createVizState(model());
    mountC(ConceptList, { viz: state });
    expect([...document.querySelectorAll("#list a")].map((a) => a.textContent)).toEqual(["Alpha", "Beta"]);
    expect(document.querySelectorAll("#list a .dot")).toHaveLength(2); // type color dot per entry
    state.query = "pattern";
    flushSync();
    expect([...document.querySelectorAll("#list a")].map((a) => a.textContent)).toEqual(["Beta"]);
    (document.querySelector("#list a") as HTMLElement).click();
    flushSync();
    expect(state.sel).toEqual({ kind: "concept", id: "b" });
  });

  test("search hits swallowed by a hidden type surface as a note; click restores", () => {
    const state = createVizState(model());
    mountC(ConceptList, { viz: state });
    expect(document.querySelector(".hidden-note")).toBeNull();
    state.toggleType("Pattern");
    state.query = "pattern";
    flushSync();
    expect(document.querySelectorAll("#list a")).toHaveLength(0);
    const note = document.querySelector(".hidden-note") as HTMLElement;
    expect(note.textContent?.replace(/\s+/g, " ")).toContain("+1 match hidden by type filters");
    note.click();
    flushSync();
    expect(state.hidden.size).toBe(0);
    expect([...document.querySelectorAll("#list a")].map((a) => a.textContent)).toEqual(["Beta"]);
  });

  test("focused concept is marked, also while its file view is open", () => {
    const state = createVizState(model());
    mountC(ConceptList, { viz: state });
    expect(document.querySelector("#list a.selected")).toBeNull();
    state.selectConcept("a");
    flushSync();
    const sel = document.querySelector("#list a.selected")!;
    expect(sel.textContent).toBe("Alpha");
    expect(sel.getAttribute("aria-current")).toBe("true");
    state.selectFile("flakes/okf/viz.ts"); // file view keeps the referrer marked
    flushSync();
    expect(document.querySelector("#list a.selected")!.textContent).toBe("Alpha");
    state.clearSelection();
    flushSync();
    expect(document.querySelector("#list a.selected")).toBeNull();
  });

  test("nests direct links under the pinned selection; divider only when a rest remains", () => {
    const state = createVizState(
      buildModel({
        nodes: [node("a", "Decision", "Alpha"), node("b", "Pattern", "Beta"), node("c", "Decision", "Gamma")],
        edges: [{ s: "a", t: "b" }],
      }),
    );
    state.setViewMode("graph"); // isolation off
    mountC(ConceptList, { viz: state });
    expect(document.querySelector(".tree-divider")).toBeNull(); // no selection: flat list
    expect(document.querySelector("#list .kids")).toBeNull();
    state.selectConcept("a");
    flushSync();
    expect([...document.querySelectorAll("#list a")].map((a) => a.textContent)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect([...document.querySelectorAll("#list .kids a")].map((a) => a.textContent)).toEqual(["Beta"]);
    expect(document.querySelector(".tree-divider")).not.toBeNull(); // unlinked Gamma sits below the divider
    expect((document.querySelector("#list .tnode") as HTMLElement).getAttribute("style")).toContain("--dot:");
    state.setIsolate(1);
    flushSync();
    expect([...document.querySelectorAll("#list a")].map((a) => a.textContent)).toEqual(["Alpha", "Beta"]);
    expect(document.querySelector(".tree-divider")).toBeNull(); // isolation leaves no rest
  });
});

describe("ViewToggle", () => {
  test("renders both segments with the active one highlighted; clicks flip the mode", () => {
    const state = createVizState(model());
    mountC(ViewToggle, { viz: state });
    const [cards, graph] = [...document.querySelectorAll("#viewtoggle .seg")] as HTMLElement[];
    expect([cards!.textContent?.trim(), graph!.textContent?.trim()]).toEqual(["cards", "3D"]);
    expect(cards!.classList.contains("active")).toBe(true);
    expect(graph!.classList.contains("active")).toBe(false);

    graph!.click();
    flushSync();
    expect(state.viewMode).toBe("graph");
    expect(graph!.classList.contains("active")).toBe(true);
    expect(cards!.classList.contains("active")).toBe(false);

    cards!.click();
    flushSync();
    expect(state.viewMode).toBe("cards");
  });

  test("flow row appears only in cards mode (→ first, active by default) and drives setCardFlow", () => {
    const state = createVizState(model());
    mountC(ViewToggle, { viz: state });
    const [right, down] = [...document.querySelectorAll("#viewtoggle #flow .seg")] as HTMLElement[];
    expect([right!.textContent?.trim(), down!.textContent?.trim()]).toEqual(["→", "↓"]);
    expect(right!.classList.contains("active")).toBe(true);
    down!.click();
    flushSync();
    expect(state.cardFlow).toBe("v");
    expect(down!.classList.contains("active")).toBe(true);
    state.setViewMode("graph");
    flushSync();
    expect(document.querySelector("#viewtoggle #flow")).toBeNull(); // no flow row in graph mode
    expect(document.querySelector("#viewtoggle #hops")).toBeNull(); // nor hops
    expect([...document.querySelectorAll("#viewtoggle .seg")]).toHaveLength(2);
  });

  test("hops row: cards only, under the view row, 2-hop then 1-hop with 2 active by default, no off", () => {
    const state = createVizState(model());
    mountC(ViewToggle, { viz: state });
    const rows = [...document.querySelectorAll("#viewtoggle .row")].map((r) => r.id);
    expect(rows).toEqual(["", "flow", "hops", "second-hop"]);
    const segs = [...document.querySelectorAll("#viewtoggle #hops .seg")] as HTMLElement[];
    expect(segs.map((b) => b.textContent?.trim())).toEqual(["2-hop", "1-hop"]);
    const [twoHop, oneHop] = segs;
    expect(twoHop!.classList.contains("active")).toBe(true);
    oneHop!.click();
    flushSync();
    expect(state.isolateDepth).toBe(1);
    expect(oneHop!.classList.contains("active")).toBe(true);
    expect(document.querySelector("#second-hop")).toBeNull();
    oneHop!.click(); // re-clicking the active hop is a no-op: no "off" in cards
    flushSync();
    expect(state.isolateDepth).toBe(1);
    twoHop!.click();
    flushSync();
    expect(state.isolateDepth).toBe(2);
  });

  test("Workspace toolbar hosts the toggle", () => {
    const state = createVizState(model());
    mountC(WorkspaceBar, { viz: state });
    expect(document.querySelector("#workspace #viewtoggle")).not.toBeNull();
  });
});

describe("IsolateControl", () => {
  test("cards view: renders nothing, even with a selection (hops live in the view section)", () => {
    const state = createVizState(model());
    state.selectConcept("a");
    mountC(IsolateControl, { viz: state });
    expect(document.getElementById("isolate")).toBeNull();
  });

  test("graph view: renders nothing when no concept is selected", () => {
    const state = createVizState(model());
    state.setViewMode("graph");
    mountC(IsolateControl, { viz: state });
    expect(document.getElementById("isolate")).toBeNull();
  });

  test("graph view: renders 2-hop/1-hop/off once a concept is selected; buttons drive setIsolate", () => {
    const state = createVizState(model());
    state.setViewMode("graph");
    state.selectConcept("a");
    mountC(IsolateControl, { viz: state });
    const [twoHop, oneHop, off] = [...document.querySelectorAll("#isolate .seg")] as HTMLElement[];
    expect([twoHop!.textContent?.trim(), oneHop!.textContent?.trim(), off!.textContent?.trim()]).toEqual([
      "2-hop",
      "1-hop",
      "off",
    ]);
    expect(off!.classList.contains("active")).toBe(true); // isolateDepth starts at 0

    oneHop!.click();
    flushSync();
    expect(state.isolateDepth).toBe(1);
    expect(oneHop!.classList.contains("active")).toBe(true);
    expect(state.visibleSorted.map((n) => n.id).sort()).toEqual(["a", "b"]); // a-b are 1-hop neighbors

    oneHop!.click(); // clicking the active depth again turns isolation off
    flushSync();
    expect(state.isolateDepth).toBe(0);

    twoHop!.click();
    flushSync();
    expect(state.isolateDepth).toBe(2);
    off!.click();
    flushSync();
    expect(state.isolateDepth).toBe(0);
  });

  test("graph view: switching directly between depths, and re-clicking 2-hop while active, both work", () => {
    const state = createVizState(model());
    state.setViewMode("graph");
    state.selectConcept("a");
    mountC(IsolateControl, { viz: state });
    const [twoHop, oneHop] = [...document.querySelectorAll("#isolate .seg")] as HTMLElement[];

    oneHop!.click(); // 0 -> 1
    flushSync();
    expect(state.isolateDepth).toBe(1);
    twoHop!.click(); // 1 -> 2 directly, not via off
    flushSync();
    expect(state.isolateDepth).toBe(2);
    expect(twoHop!.classList.contains("active")).toBe(true);
    twoHop!.click(); // clicking the active 2-hop button again turns it off
    flushSync();
    expect(state.isolateDepth).toBe(0);
  });
});

describe("FacetControls", () => {
  test("renders all/macos/linux segments; active tracks viz.facetSel; clicks set it", () => {
    const state = createVizState(model());
    mountC(FacetControls, { viz: state });
    const [all, macos, linux] = [...document.querySelectorAll(".facet .seg")] as HTMLElement[];
    expect([all!.textContent?.trim(), macos!.textContent?.trim(), linux!.textContent?.trim()]).toEqual([
      "all",
      "macos",
      "linux",
    ]);
    expect(all!.classList.contains("active")).toBe(true); // defaults to "all"

    macos!.click();
    flushSync();
    expect(state.facetSel.platform).toBe("macos");
    expect(macos!.classList.contains("active")).toBe(true);
    expect(all!.classList.contains("active")).toBe(false);

    linux!.click();
    flushSync();
    expect(state.facetSel.platform).toBe("linux");

    all!.click();
    flushSync();
    expect(state.facetSel.platform).toBe("all");
  });

  test("is rendered when facets are configured (unaffected by selection — no selection-dependent rendering)", () => {
    const state = createVizState(model());
    mountC(FacetControls, { viz: state });
    expect(document.querySelector(".facet")).not.toBeNull();
    state.selectConcept("a");
    flushSync();
    expect(document.querySelector(".facet")).not.toBeNull();
  });

  test("segments come from the config's facet values; hidden when unconfigured", () => {
    const custom = createVizState(
      buildModel({
        nodes: [node("a", "Decision", "Alpha")],
        edges: [],
        cfg: { facet: { platform: { values: ["home", "work"] } } },
      }),
    );
    mountC(FacetControls, { viz: custom });
    expect([...document.querySelectorAll(".facet .seg")].map((b) => b.textContent?.trim())).toEqual([
      "all",
      "home",
      "work",
    ]);
    cleanup?.();
    cleanup = null;
    document.body.innerHTML = "";

    const generic = createVizState(buildModel({ nodes: [node("a", "Decision", "Alpha")], edges: [] }));
    mountC(FacetControls, { viz: generic });
    expect(document.querySelector(".facet")).toBeNull();
  });

  test("multi-facet rows render independently, each with its own name hint", () => {
    const multi = createVizState(
      buildModel({
        nodes: [node("a", "Decision", "Alpha", { fm: { status: "stable" } })],
        edges: [],
        cfg: { facet: { platform: { values: ["home", "work"] }, status: { frontmatter: "status" } } },
      }),
    );
    mountC(FacetControls, { viz: multi });
    const rows = [...document.querySelectorAll(".facet")];
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.querySelector(".hint")!.textContent)).toEqual(["platform", "status"]);
    expect([...rows[0]!.querySelectorAll(".seg")].map((b) => b.textContent?.trim())).toEqual(["all", "home", "work"]);
    expect([...rows[1]!.querySelectorAll(".seg")].map((b) => b.textContent?.trim())).toEqual(["all", "stable"]);
  });
});

describe("Search", () => {
  test("input binds to state.query", () => {
    const state = createVizState(model());
    mountC(Search, { viz: state });
    const input = document.getElementById("q") as HTMLInputElement;
    input.value = "alpha";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(state.query).toBe("alpha");
  });
});

describe("Tooltip", () => {
  test("renders hovered node at position", () => {
    const state = createVizState(model());
    mountC(Tooltip, { viz: state });
    expect(document.getElementById("tip")).toBeNull();
    state.hover = { i: 0, x: 40, y: 60 };
    flushSync();
    const tip = document.getElementById("tip")!;
    expect(tip.textContent).toContain("Alpha");
    expect(tip.textContent).toContain("the alpha decision");
    expect(tip.style.left).toBe("40px");
    expect(tip.style.top).toBe("60px");
  });
});

describe("ThemeToggle", () => {
  const stage = () => {
    const el = document.createElement("main");
    document.body.appendChild(el);
    return el;
  };

  test("button toggles viz.themeIndex and swaps icon/label", async () => {
    const { default: ThemeToggle } = await import("./ThemeToggle.svelte");
    localStorage.removeItem("okfVizTheme"); // isolate from other suites
    document.documentElement.removeAttribute("style");
    const state = createVizState(model());
    mountC(ThemeToggle, { viz: state, stageEl: stage() });
    const btn = document.getElementById("theme-toggle") as HTMLButtonElement;
    expect(btn.textContent).toBe("☾");
    expect(btn.getAttribute("aria-label")).toBe("Switch to dark theme");
    expect(btn.style.right).toBe("16px"); // no panel open
    btn.click();
    flushSync();
    expect(state.themeIndex).toBe(1);
    expect(btn.textContent).toBe("☀");
    expect(btn.getAttribute("aria-label")).toBe("Switch to light theme");
    localStorage.removeItem("okfVizTheme");
    document.documentElement.removeAttribute("style");
  });

  test("hugs the detail panel's left edge instead of the stage's while it's open", async () => {
    const { default: ThemeToggle } = await import("./ThemeToggle.svelte");
    const state = createVizState(model());
    const el = stage();
    Object.defineProperty(el, "clientWidth", { value: 1000, configurable: true });
    mountC(ThemeToggle, { viz: state, stageEl: el });
    const btn = document.getElementById("theme-toggle") as HTMLButtonElement;
    expect(btn.style.right).toBe("16px");
    state.selectConcept("a");
    flushSync();
    expect(btn.style.right).toBe("476px"); // default panel width (460) + 16
    state.clearSelection();
    flushSync();
    expect(btn.style.right).toBe("16px");
  });
});

describe("DetailPanel", () => {
  const stage = () => {
    const el = document.createElement("main");
    document.body.appendChild(el);
    return el;
  };

  test("hidden when nothing selected", () => {
    const state = createVizState(model());
    mountC(DetailPanel, { viz: state, stageEl: stage() });
    expect(document.getElementById("panel")).toBeNull();
  });

  test("concept view: title, chip, fm resource link, markdown body, backlinks", () => {
    const state = createVizState(model());
    state.selectConcept("a");
    mountC(DetailPanel, { viz: state, stageEl: stage() });
    const panel = document.getElementById("panel")!;
    expect(panel.querySelector("h2")).toBeNull();
    expect(panel.querySelector(".bar .crumb")!.textContent).toBe("Alpha"); // locked header crumb
    expect(panel.querySelector(".bar .close")).not.toBeNull();
    expect(panel.querySelector(".chip")!.textContent).toContain("Decision");
    expect(panel.querySelector('td a[data-file="flakes/okf/viz.ts"]')).not.toBeNull();
    expect(panel.querySelector("#body-md h3")!.textContent).toBe("Context");
    expect(panel.querySelector('#body-md a[data-node="b"]')).not.toBeNull();
    const fmKeys = [...panel.querySelectorAll("table.fm td:first-child")].map((td) => td.textContent);
    expect(fmKeys).not.toContain("title");
    expect(fmKeys).not.toContain("type");
    expect(fmKeys).toContain("description");
    const backlinks = [...panel.querySelectorAll(".backlinks")];
    expect(backlinks[0]!.textContent).toContain("Beta"); // Links to
    expect(backlinks[1]!.textContent).toContain("none"); // Cited by
  });

  test("display.date-format humanizes fm timestamps and last-commit dates from the literal day", () => {
    const usModel = buildModel({
      nodes: [
        node("a", "Decision", "Alpha", {
          // Placeholder-midnight timestamp: a timezone conversion east of the
          // author would render Jul 5 — the written day must survive.
          fm: { type: "Decision", timestamp: "2026-07-04T00:00:00-07:00", description: "not a date: 2026-07-04 noon" },
        }),
      ],
      edges: [],
      cfg: cfg({ display: { "date-format": "us" } }),
      files: { "flakes/okf/viz.ts": { html: "", lines: 1, size: 10, date: "2026-01-02", lang: "ts", refs: ["a"] } },
    });
    const state = createVizState(usModel);
    state.selectConcept("a");
    mountC(DetailPanel, { viz: state, stageEl: stage() });
    const panel = document.getElementById("panel")!;
    const fm = [...panel.querySelectorAll("table.fm tr")].map((tr) => tr.textContent);
    expect(fm.find((t) => t?.startsWith("timestamp"))).toContain("Jul 4, 2026");
    expect(fm.find((t) => t?.startsWith("description"))).toContain("not a date: 2026-07-04 noon"); // prose untouched
    state.selectFile("flakes/okf/viz.ts");
    flushSync();
    expect(panel.textContent).toContain("Jan 2, 2026"); // last commit row
  });

  test("markdown files render as documents, not source views", () => {
    const state = createVizState(model());
    state.selectConcept("a");
    state.selectFile("docs/notes.md");
    mountC(DetailPanel, { viz: state, stageEl: stage() });
    const panel = document.getElementById("panel")!;
    expect(panel.querySelector(".bar .back")!.textContent).toContain("Alpha"); // locked header back link
    const body = panel.querySelector("#body-md.md-doc")!;
    expect(body.querySelector("h3")!.textContent).toBe("Notes");
    expect(body.querySelector('a[data-node="b"]')).not.toBeNull(); // file-relative into knowledge/
    expect(body.querySelector('a[data-file="flakes/okf/viz.ts"]')).not.toBeNull();
    expect(panel.querySelector("pre.src")).toBeNull();
    expect(panel.querySelector("table.fm")).toBeNull();
  });

  test("directory view: resource dir link, listing, file click-through", () => {
    const dirModel = buildModel({
      nodes: [
        node("packages/ccglass", "Sub-flake", "ccglass", {
          fm: { type: "Sub-flake", resource: "flakes/ccglass/" },
          body: "consumed via [flake](../../flakes/ccglass/)",
        }),
      ],
      edges: [],
      files: {
        "flakes/ccglass/flake.nix": {
          html: "",
          lines: 12,
          size: 512,
          date: "2026-01-02",
          lang: "nix",
          refs: ["packages/ccglass"],
        },
      },
      dirs: {
        "flakes/ccglass": {
          files: ["flakes/ccglass/flake.nix", "flakes/ccglass/big.bin"],
          dirs: ["flakes/ccglass/sub"],
          date: "2026-01-02",
          refs: ["packages/ccglass"],
        },
        "flakes/ccglass/sub": { files: [], dirs: [], date: "2026-01-02", refs: ["packages/ccglass"] },
      },
    });
    const state = createVizState(dirModel);
    state.selectConcept("packages/ccglass");
    mountC(DetailPanel, { viz: state, stageEl: stage() });
    const panel = document.getElementById("panel")!;
    // fm resource cell links to the directory (body dir links resolve too).
    const resLink = panel.querySelector('td a[data-dir="flakes/ccglass"]') as HTMLElement;
    expect(resLink.textContent).toBe("flakes/ccglass/");
    expect(panel.querySelector('#body-md a[data-dir="flakes/ccglass"]')).not.toBeNull();
    resLink.click();
    flushSync();
    expect(state.sel).toEqual({ kind: "dir", path: "flakes/ccglass" });
    expect(panel.querySelector("h2")!.textContent).toBe("ccglass/");
    expect(panel.querySelector(".chip")!.textContent).toContain("directory");
    expect(panel.querySelector(".back")!.textContent).toContain("ccglass"); // back to the concept
    const rows = [...panel.querySelectorAll(".dir-list li")];
    expect(rows).toHaveLength(3); // subdir first, then files
    expect(panel.querySelector('.dir-list a[data-dir="flakes/ccglass/sub"]')!.textContent).toBe("sub/");
    expect(rows[2]!.textContent).toContain("big.bin"); // unembedded: listed, unlinked
    expect(rows[2]!.textContent).toContain("not embedded");
    (panel.querySelector('.dir-list a[data-file="flakes/ccglass/flake.nix"]') as HTMLElement).click();
    flushSync();
    expect(state.sel).toEqual({ kind: "file", path: "flakes/ccglass/flake.nix" });
  });

  test("file view via delegation: back-link, meta, source; close clears", () => {
    const state = createVizState(model());
    state.selectConcept("a");
    mountC(DetailPanel, { viz: state, stageEl: stage() });
    (document.querySelector('#panel a[data-file="flakes/okf/viz.ts"]') as HTMLElement).click();
    flushSync();
    const panel = document.getElementById("panel")!;
    expect(state.sel).toEqual({ kind: "file", path: "flakes/okf/viz.ts" });
    expect(panel.querySelector("h2")!.textContent).toBe("viz.ts");
    expect(panel.querySelector(".back")!.textContent).toContain("Alpha");
    expect(panel.querySelector(".src .tok-k")!.textContent).toBe("const");
    expect(panel.textContent).toContain("2.0 KB");
    (panel.querySelector(".back") as HTMLElement).click();
    flushSync();
    expect(state.sel).toEqual({ kind: "concept", id: "a" });
    (document.querySelector("#panel .close") as HTMLElement).click();
    flushSync();
    expect(state.sel).toEqual({ kind: "none" });
    expect(document.getElementById("panel")).toBeNull();
  });
});

describe("Sidebar", () => {
  test("header names the repo — brand and (?) live on the stage's AboutBadge, not here", () => {
    const state = createVizState(
      buildModel({ nodes: [node("a", "Decision", "Alpha")], edges: [], repoUrl: "https://github.com/acme/widgets" }),
    );
    mountC(Sidebar, { viz: state });
    const h1 = document.querySelector("#side h1")!;
    expect(h1.textContent!.trim()).toBe("acme/widgets");
    expect(document.querySelector("#side .help")).toBeNull();
  });

  test("a configured display name shows in the header", () => {
    const state = createVizState(
      buildModel({ nodes: [node("a", "Decision", "Alpha")], edges: [], cfg: { display: { name: "my/kb" } } }),
    );
    mountC(Sidebar, { viz: state });
    expect(document.querySelector("#side h1")!.textContent!.trim()).toBe("my/kb");
  });

  test("header falls back to the configured fallback-name, else the generic one", () => {
    const configured = createVizState(
      buildModel({
        nodes: [node("a", "Decision", "Alpha")],
        edges: [],
        cfg: { display: { "fallback-name": "knowledge/" } },
      }),
    );
    mountC(Sidebar, { viz: configured });
    expect(document.querySelector("#side h1")!.textContent!.trim()).toBe("knowledge/");
    cleanup?.();
    cleanup = null;
    document.body.innerHTML = "";

    const generic = createVizState(buildModel({ nodes: [node("a", "Decision", "Alpha")], edges: [] }));
    mountC(Sidebar, { viz: generic });
    expect(document.querySelector("#side h1")!.textContent!.trim()).toBe("OKF bundle");
  });
});

describe("AboutBadge", () => {
  test("the stock badge renders as the two-tone OKFlight wordmark; a custom badge stays plain", () => {
    const stock = createVizState(buildModel({ nodes: [node("a", "Decision", "Alpha")], edges: [] }));
    mountC(AboutBadge, { viz: stock });
    const brand = document.querySelector("#about-badge .brand")!;
    expect(brand.textContent).toBe("OKFlight"); // no stray whitespace between the tone spans
    expect([...brand.querySelectorAll("span")].map((s) => s.textContent)).toEqual(["OKF", "light"]);
    cleanup?.();
    cleanup = null;
    document.body.innerHTML = "";

    const custom = createVizState(
      buildModel({ nodes: [node("a", "Decision", "Alpha")], edges: [], cfg: { display: { badge: "KB map" } } }),
    );
    mountC(AboutBadge, { viz: custom });
    const customBrand = document.querySelector("#about-badge .brand")!;
    expect(customBrand.textContent).toBe("KB map");
    expect(customBrand.querySelector("span")).toBeNull();
  });

  test("clicking it opens the About modal with the explainer; Escape closes it", () => {
    const state = createVizState(statsModel());
    mountC(AboutBadge, { viz: state });
    expect(document.querySelector("[role=dialog]")).toBeNull();
    (document.querySelector("#about-badge") as HTMLElement).click();
    flushSync();
    expect(document.querySelector("[role=dialog] .about")!.textContent).toContain("Open Knowledge Format");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    flushSync();
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });

  test("the modal's about text comes from the config", () => {
    const state = createVizState(
      buildModel({
        nodes: [node("a", "Decision", "Alpha")],
        edges: [],
        cfg: { display: { name: "my/kb", "about-html": "custom <b>about</b>" } },
      }),
    );
    mountC(AboutBadge, { viz: state });
    (document.querySelector("#about-badge") as HTMLElement).click();
    flushSync();
    expect(document.querySelector("[role=dialog] .about")!.innerHTML).toContain("custom <b>about</b>");
  });
});

// Build-time size breakdown fixture: listed rows sum to 2,678,000, leaving
// 222,000 for the derived "Page shell & metadata" remainder.
const stats: BuildStats = {
  generatedAt: "2026-07-04T20:14:33+00:00",
  totalBytes: 2_900_000,
  bytes: { nodes: 300_000, edges: 30_000, files: 1_600_000, dirs: 8_000, appJs: 700_000, appCss: 40_000 },
};
const licenses = [
  { name: "postprocessing", version: "6.0.0", license: "Zlib", text: "This software is provided 'as-is'…" },
  { name: "svelte", version: "5.0.0", license: "MIT", text: "Permission is hereby granted, free of charge…" },
  {
    name: "three",
    version: "0.183.0",
    license: "MIT",
    text: "The MIT License\n\nCopyright © 2010-2026 three.js authors",
  },
];
const generator = {
  name: "OKFlight",
  version: "0.1.0",
  url: "https://github.com/kriswill/okflight",
  license: "MIT",
  copyright: "© 2026 Kris Williams",
  text: "MIT License\n\nCopyright (c) 2026 Kris Williams",
};
const statsModel = (over: Record<string, unknown> = {}) =>
  buildModel({
    nodes: [node("a", "Decision", "Alpha"), node("b", "Pattern", "Beta")],
    edges: [{ s: "a", t: "b" }],
    files: { "x.ts": { html: "", lines: 1, size: 10, date: "2026-01-01", lang: "ts", refs: ["a"] } },
    stats,
    licenses,
    generator,
    ...over,
  });

describe("AboutModal", () => {
  const rows = () =>
    [...document.querySelectorAll("tbody tr")].map((tr) =>
      [...tr.querySelectorAll("td")].map((td) => td.textContent!.trim()),
    );

  test("renders the size breakdown largest-first with counts, sizes, share, and total", () => {
    mountC(AboutModal, { viz: createVizState(statsModel()), onClose: () => {} });
    const r = rows();
    expect(r[0]).toEqual(["Embedded source files", "1", "1.53 MB", "55%"]);
    expect(r[1]).toEqual(["Viewer app (JS)", "", "683.6 KB", "24%"]);
    expect(r[2]).toEqual(["Concept documents", "2", "293.0 KB", "10%"]);
    // Sub-1% rows show "<1%" instead of a misleading "0%".
    expect(r.find((x) => x[0] === "Directory listings")).toEqual(["Directory listings", "0", "7.8 KB", "<1%"]);
    // The derived remainder closes the table and the tfoot totals it.
    expect(r.at(-1)).toEqual(["Page shell & metadata", "", "216.8 KB", "8%"]);
    const foot = [...document.querySelectorAll("tfoot td")].map((td) => td.textContent!.trim());
    expect(foot).toEqual(["Total", "", "2.77 MB", ""]);
    expect(document.querySelector(".gen")!.textContent).toContain("Generated 2026-07-04 · 20:14 UTC");
  });

  test("generated stamp respects the configured date format", () => {
    mountC(AboutModal, {
      viz: createVizState(statsModel({ cfg: { display: { "date-format": "us" } } })),
      onClose: () => {},
    });
    expect(document.querySelector(".gen")!.textContent).toContain("Generated Jul 4, 2026 · 20:14 UTC");
  });

  test("a pre-stats embed gets the about text and counts but no table", () => {
    mountC(AboutModal, {
      viz: createVizState(buildModel({ nodes: [node("a", "Decision", "Alpha")], edges: [] })),
      onClose: () => {},
    });
    expect(document.querySelector(".about")!.textContent).toContain("Open Knowledge Format");
    expect(document.querySelector(".counts")!.textContent).toContain("1 concepts");
    expect(document.querySelector("table")).toBeNull();
  });

  const tabs = () => [...document.querySelectorAll<HTMLElement>("[role=tab]")];

  test("tabs switch between the app info and the license notices", () => {
    mountC(AboutModal, { viz: createVizState(statsModel()), onClose: () => {} });
    // Opens on the info pane: size table shown, notices not mounted.
    expect(tabs().map((t) => t.textContent!.trim())).toEqual(["About", "Licenses"]);
    expect(tabs().map((t) => t.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    // Each tab carries its decorative icon (hidden from the a11y tree).
    for (const t of tabs()) expect(t.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(document.querySelector("table")).not.toBeNull();
    expect(document.querySelector("details.lic")).toBeNull();

    tabs()[1]!.click();
    flushSync();
    expect(tabs().map((t) => t.getAttribute("aria-selected"))).toEqual(["false", "true"]);
    expect(document.querySelector("table")).toBeNull();
    expect(document.querySelector("details.lic")).not.toBeNull();

    tabs()[0]!.click();
    flushSync();
    expect(document.querySelector("table")).not.toBeNull();
    expect(document.querySelector("details.lic")).toBeNull();
  });

  test("license notices render: the viewer's own entry first, then one collapsible entry per bundled dep", () => {
    mountC(AboutModal, { viz: createVizState(statsModel()), onClose: () => {} });
    tabs()[1]!.click();
    flushSync();
    const details = [...document.querySelectorAll("details.lic")];
    // Collapse whitespace as the browser does: the label is what renders,
    // not how the markup happens to wrap.
    const label = (d: Element) => d.querySelector("summary")!.textContent!.replace(/\s+/g, " ").trim();
    expect(details.map(label)).toEqual([
      "OKFlight 0.1.0 · MIT — this viewer",
      "postprocessing 6.0.0 · Zlib",
      "svelte 5.0.0 · MIT",
      "three 0.183.0 · MIT",
    ]);
    // The verbatim notice text is in the DOM (the compliance surface), just collapsed.
    expect(details[0]!.querySelector("pre")!.textContent).toContain("Copyright (c) 2026 Kris Williams");
    expect(details[3]!.querySelector("pre")!.textContent).toContain("Copyright © 2010-2026 three.js authors");
    expect(details[1]!.querySelector("pre")!.textContent).toContain("This software is provided 'as-is'");
  });

  test("the info pane's Built-with line links the project and shows license + copyright", () => {
    mountC(AboutModal, { viz: createVizState(statsModel()), onClose: () => {} });
    const tool = document.querySelector(".tool")!;
    expect(tool.textContent).toContain("Built with OKFlight v0.1.0 · MIT license · © 2026 Kris Williams");
    const a = tool.querySelector("a")!;
    expect(a.getAttribute("href")).toBe("https://github.com/kriswill/okflight");
    expect(a.getAttribute("target")).toBe("_blank");
  });

  test("an embed without license data (pre-licenses build) gets the untabbed info layout", () => {
    mountC(AboutModal, {
      viz: createVizState(statsModel({ licenses: undefined, generator: undefined })),
      onClose: () => {},
    });
    expect(document.querySelector(".tabs")).toBeNull();
    expect(document.querySelector("details.lic")).toBeNull();
    expect(document.querySelector(".tool")).toBeNull(); // pre-generator: no Built-with line
    expect(document.querySelector("table")).not.toBeNull(); // info pane still renders
  });

  test("close button and backdrop dismiss; clicks inside the dialog don't", () => {
    let closed = 0;
    mountC(AboutModal, { viz: createVizState(statsModel()), onClose: () => closed++ });
    (document.querySelector(".modal") as HTMLElement).click();
    expect(closed).toBe(0);
    (document.querySelector(".close") as HTMLElement).click();
    (document.querySelector(".overlay") as HTMLElement).click();
    expect(closed).toBe(2);
  });
});

describe("DetailPanel — OKF v0.2 families", () => {
  const stage = () => {
    const el = document.createElement("main");
    document.body.appendChild(el);
    return el;
  };
  const v02Model = () =>
    buildModel({
      nodes: [
        node("computations/revenue", "Attested Computation", "Revenue", {
          fm: {
            type: "Attested Computation",
            title: "Revenue",
            status: "stable",
            runtime: "bigquery",
            parameters: [{ name: "year", type: "integer", required: true }],
            executor: { resource: "references/skills/run-on-bq.md", receipt: ["job_id"] },
            attester: { resource: "references/attesters/sql-equality.py" },
            generated: { by: "reference_agent/gemini-2.5-pro", at: "2026-06-28T14:00:00Z" },
            verified: { by: "human:ahormati", at: "2026-06-25T09:00:00Z" },
            stale_after: "2026-06-15T00:00:00Z",
            sources: [
              {
                id: "rev-policy",
                resource: "https://wiki.acme/finance/revenue-recognition",
                title: "Revenue recognition policy",
              },
            ],
          },
          body: "# Computation\n\n    SELECT 1\n\nPer the policy.[^rev-policy]\n\n[^rev-policy]: Revenue recognition policy\n",
        }),
        node("metrics/income", "Metric", "Income", {
          fm: { type: "Metric", title: "Income", status: "draft" },
          body: "See [revenue](../computations/revenue.md).",
        }),
      ],
      edges: [{ s: "metrics/income", t: "computations/revenue" }],
      cfg: cfg({
        facets: [
          {
            name: "status",
            values: ["draft", "stable", "deprecated"],
            ids: { "computations/revenue": "stable", "metrics/income": "draft" },
          },
          {
            name: "trust",
            values: ["unverified", "machine-confirmed", "human-reviewed"],
            ids: { "computations/revenue": "human-reviewed", "metrics/income": "unverified" },
          },
        ],
      }),
      files: {
        "knowledge/references/attesters/sql-equality.py": {
          html: "",
          lines: 1,
          size: 10,
          date: "2026-01-02",
          lang: "python",
          refs: ["computations/revenue"],
        },
      },
    });

  test("trust/lifecycle/provenance/computation rows render purpose-built, paths link, footnotes resolve to sources", () => {
    const state = createVizState(v02Model());
    state.selectConcept("computations/revenue");
    mountC(DetailPanel, { viz: state, stageEl: stage() });
    const panel = document.getElementById("panel")!;
    const rows = Object.fromEntries(
      [...panel.querySelectorAll("table.fm > tbody > tr")].map((tr) => [tr.children[0]!.textContent, tr.children[1]!]),
    );
    expect(Object.keys(rows)).toEqual([
      "status",
      "runtime",
      "parameters",
      "executor",
      "attester",
      "generated",
      "verified",
      "stale_after",
      "sources",
    ]);
    expect(rows.status!.querySelector(".fam-chip.status-stable")!.textContent).toBe("stable");
    expect(rows.generated!.textContent).toBe("reference_agent/gemini-2.5-pro · 2026-06-28T14:00:00Z");
    expect(rows.verified!.querySelector(".fam-chip.tier-unverified")).not.toBeNull();
    expect(rows.verified!.textContent).toContain("not current");
    expect(rows.verified!.querySelector(".actor-human")!.textContent).toBe("humanahormati");
    expect(rows.stale_after!.querySelector(".fam-chip.stale")).not.toBeNull();
    expect(rows.parameters!.querySelector("table.params code")!.textContent).toBe("year");
    expect(
      rows.attester!.querySelector('a[data-file="knowledge/references/attesters/sql-equality.py"]'),
    ).not.toBeNull();
    expect(rows.executor!.querySelector("code")!.textContent).toBe("references/skills/run-on-bq.md"); // not embedded: plain
    expect(
      rows.sources!.querySelector('table.sources a[href="https://wiki.acme/finance/revenue-recognition"]')!.textContent,
    ).toBe("Revenue recognition policy");
    expect(panel.textContent).not.toContain("[object Object]");
    const sup = panel.querySelector('#body-md sup.fn a[data-fn="rev-policy"]')!;
    expect(sup.textContent).toBe("1");
    expect(
      panel.querySelector(
        '#body-md .footnotes li[data-fn-target="rev-policy"] a[href="https://wiki.acme/finance/revenue-recognition"]',
      ),
    ).not.toBeNull();
    // Clicking the mark is an in-panel scroll, never a navigation.
    (sup as HTMLElement).click();
    flushSync();
    expect(state.sel).toEqual({ kind: "concept", id: "computations/revenue" });
  });

  test("built-in status/trust lenses arrive as ordinary facets and filter", () => {
    const state = createVizState(v02Model());
    expect(state.model.facets.map((f) => f.name)).toEqual(["status", "trust"]);
    mountC(FacetControls, { viz: state });
    const segs = [...document.querySelectorAll(".facet .seg")].map((b) => b.textContent);
    expect(segs).toEqual([
      "all",
      "draft",
      "stable",
      "deprecated",
      "all",
      "unverified",
      "machine-confirmed",
      "human-reviewed",
    ]);
    state.setFacet("trust", "human-reviewed");
    expect(state.visibleSorted.map((n) => n.id)).toEqual(["computations/revenue"]);
  });
});

test("title results precede Markdown references and files; reset retains search", () => {
  const viz = createVizState(model());
  viz.query = "beta";
  mountC(Sidebar, { viz });
  expect([...document.querySelectorAll("#results strong")].map((e) => e.textContent)).toEqual([
    "Beta",
    "Alpha",
    "notes.md",
  ]);
  viz.toggleType("Pattern");
  flushSync();
  expect(document.querySelector("#results strong")?.textContent).toBe("Alpha");
  document.querySelector<HTMLButtonElement>(".reset")!.click();
  flushSync();
  expect(viz.query).toBe("beta");
  expect(viz.searchHits.length).toBe(3);
});

test("reader folds metadata, omits only repeated introductions and keeps bodyless details visible", () => {
  const viz = createVizState(
    buildModel({
      nodes: [
        node("a", "Package", "A", { body: "One\nline.\n\nMore.", fm: { description: "One line.", tags: ["sample"] } }),
        node("b", "Package", "B", { fm: { description: "Only description." } }),
      ],
      edges: [],
    }),
  );
  viz.selectConcept("a");
  mountC(DetailPanel, { viz, stageEl: null });
  const details = () => document.querySelector<HTMLDetailsElement>("#panel details.metadata")!;
  expect(details().open).toBe(false);
  expect(details().textContent).not.toContain("description");
  expect(details().textContent).toContain("sample");
  expect(document.querySelector("#body-md")!.textContent).toContain("More.");
  viz.selectConcept("b");
  flushSync();
  expect(details().open).toBe(true);
  expect(details().textContent).toContain("Only description.");
});

test("file search shows escaped source as literal text, without highlighter wrappers or link attributes", () => {
  const html =
    'before <span class="tok-s">&lt;em&gt;needle&lt;/em&gt; &amp;lt;</span> <a href="https://example.org" target="_blank" rel="noopener">example</a> after';
  const viz = createVizState(
    buildModel({
      nodes: [],
      edges: [],
      files: { "sample.txt": { html, size: 50, lines: 1, date: "", lang: "text", refs: [] } },
    }),
  );
  viz.query = "needle";
  mountC(Sidebar, { viz });
  const excerpt = document.querySelector("#results button div")!;
  expect(excerpt.textContent).toBe("before <em>needle</em> &lt; example after");
  expect(excerpt.querySelector("em, a, span")).toBeNull();
  expect(excerpt.querySelector("mark")?.textContent).toBe("needle");
  viz.query = "noopener";
  flushSync();
  expect(viz.searchHits).toHaveLength(0);
});

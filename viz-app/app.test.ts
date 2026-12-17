// URL-hash integration at the App level: location.hash is handed to
// decodeHash raw (decoded exactly once), and malformed hashes must not throw
// during mount — pre-decoding in App used to crash component setup whenever a
// once-decoded hash still contained a literal '%'.
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { flushSync, mount, unmount } from "svelte";
import App from "./App.svelte";
import { buildModel } from "./data";
import { createVizState } from "./state.svelte";
import { cfg, node } from "./test-helpers";

const model = () =>
  buildModel({
    nodes: [node("wiki/architecture", "Reference", "Arch")],
    edges: [],
    // The '%' in this path is the double-decode regression case: decoding its
    // (once-encoded) hash a second time throws URIError.
    files: { "docs/50%.md": { html: "", md: "# hi", lines: 1, size: 5, date: "", lang: "markdown", refs: [] } },
    bundles: { notes: { title: "Notes", desc: "", links: [] } },
    cfg: cfg(),
  });

let cleanup: (() => void) | null = null;
const mountApp = (viz: ReturnType<typeof createVizState>) => {
  const app = mount(App, { target: document.body, props: { viz } });
  cleanup = () => unmount(app);
  flushSync();
};
afterEach(() => {
  cleanup?.();
  cleanup = null;
  document.body.innerHTML = "";
  location.hash = "";
  localStorage.clear();
});

describe("App hash handling", () => {
  test("percent-encoded hash decodes exactly once and is never rewritten", () => {
    location.hash = "#f/docs/50%25.md";
    const viz = createVizState(model());
    mountApp(viz);
    expect(viz.sel).toEqual({ kind: "file", path: "docs/50%.md" });
    // The URL must survive as shared: a canonicalizing rewrite would push a
    // history entry (Back trap) and produce a hash that no longer decodes.
    expect(location.hash).toBe("#f/docs/50%25.md");
  });

  test("back-navigation to an encoded entry re-applies it without rewriting", () => {
    location.hash = "#f/docs/50%25.md";
    const viz = createVizState(model());
    mountApp(viz);
    viz.selectConcept("wiki/architecture");
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture");
    location.hash = "#f/docs/50%25.md"; // simulate Back
    window.dispatchEvent(new Event("hashchange"));
    flushSync();
    expect(viz.sel).toEqual({ kind: "file", path: "docs/50%.md" });
    expect(location.hash).toBe("#f/docs/50%25.md");
  });

  test("malformed percent hash mounts without throwing and selects nothing", () => {
    location.hash = "#c/50%";
    const viz = createVizState(model());
    mountApp(viz);
    expect(viz.sel).toEqual({ kind: "none" });
  });

  test("UI-selecting a '%' path writes a decodable hash that survives the echo hashchange", () => {
    const viz = createVizState(model());
    mountApp(viz);
    viz.selectFile("docs/50%.md");
    flushSync();
    expect(location.hash).toBe("#f/docs/50%25.md");
    // Browsers fire hashchange asynchronously after the write-effect's hash
    // assignment — the echo must re-decode to the same selection, not clear it.
    window.dispatchEvent(new Event("hashchange"));
    flushSync();
    expect(viz.sel).toEqual({ kind: "file", path: "docs/50%.md" });
  });

  test("hashchange applies a new selection", () => {
    const viz = createVizState(model());
    mountApp(viz);
    location.hash = "#c/wiki/architecture";
    window.dispatchEvent(new Event("hashchange"));
    flushSync();
    expect(viz.sel).toEqual({ kind: "concept", id: "wiki/architecture" });
  });

  test("bundle focus rides the selection segment and applies from a deep link", () => {
    const viz = createVizState(model());
    mountApp(viz);
    viz.focusBundle("notes");
    flushSync();
    // focusBundle enters the (default) cards view: only the bundle encodes.
    expect(location.hash).toBe("#b/notes");
    // A bundle navigation replaces a concept one on Back.
    location.hash = "#c/wiki/architecture";
    window.dispatchEvent(new Event("hashchange"));
    flushSync();
    expect(viz.cardsBundle).toBeNull();
    location.hash = "#b/notes"; // simulate Back
    window.dispatchEvent(new Event("hashchange"));
    flushSync();
    expect(viz.cardsBundle).toBe("notes");
    expect(viz.sel).toEqual({ kind: "none" });
  });

  test("a selection made over a bundle focus wins the URL", () => {
    const viz = createVizState(model());
    mountApp(viz);
    viz.focusBundle("notes");
    flushSync();
    viz.selectFile("docs/50%.md");
    flushSync();
    // The file panel is what the user is looking at — share/back must
    // reproduce it, not the bundle layout still underneath.
    expect(location.hash).toBe("#f/docs/50%25.md");
    expect(viz.cardsBundle).toBe("notes");
  });
});

describe("App filter persistence", () => {
  test("filter changes land in the URL without touching the selection part", () => {
    const viz = createVizState(model());
    mountApp(viz);
    viz.selectConcept("wiki/architecture");
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture"); // cards, 2 hops, horizontal: all defaults
    flushSync();
    viz.toggleType("Reference");
    viz.query = "arch";
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture?hide=Reference&q=arch");
    viz.setIsolate(1);
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture?hide=Reference&q=arch&isolate=1");
    viz.setFacet("platform", "macos");
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture?hide=Reference&q=arch&isolate=1&platform=macos");
    viz.setCardFlow("v");
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture?hide=Reference&q=arch&isolate=1&flow=v&platform=macos");
    viz.setFilters([], "");
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture");
  });

  test("a deep link with filters applies them on mount", () => {
    location.hash = "#c/wiki/architecture?hide=Reference&q=arch";
    const viz = createVizState(model());
    mountApp(viz);
    expect(viz.sel).toEqual({ kind: "concept", id: "wiki/architecture" });
    expect([...viz.hidden]).toEqual(["Reference"]);
    expect(viz.query).toBe("arch");
    expect(location.hash).toBe("#c/wiki/architecture?hide=Reference&q=arch"); // applied, never rewritten
  });

  test("a deep link with an isolate param applies it on mount", () => {
    location.hash = "#c/wiki/architecture?hide=Reference&q=arch&isolate=1";
    const viz = createVizState(model());
    mountApp(viz);
    expect(viz.sel).toEqual({ kind: "concept", id: "wiki/architecture" });
    expect(viz.isolateDepth).toBe(1);
    expect(location.hash).toBe("#c/wiki/architecture?hide=Reference&q=arch&isolate=1"); // applied, never rewritten
  });

  test("a deep link combining a file selection with hide=/q= still applies both (graph: isolate stays 0, not a concept)", () => {
    location.hash = "#f/docs/50%25.md?hide=Reference&q=arch&view=graph";
    const viz = createVizState(model());
    mountApp(viz);
    expect(viz.sel).toEqual({ kind: "file", path: "docs/50%.md" });
    expect([...viz.hidden]).toEqual(["Reference"]);
    expect(viz.query).toBe("arch");
    expect(viz.isolateDepth).toBe(0);
    expect(location.hash).toBe("#f/docs/50%25.md?hide=Reference&q=arch&view=graph"); // applied, never rewritten
  });

  test("a canonical ?platform= deep link applies the facet lens on mount (any selection kind)", () => {
    location.hash = "#c/wiki/architecture?platform=linux";
    const viz = createVizState(model());
    mountApp(viz);
    expect(viz.sel).toEqual({ kind: "concept", id: "wiki/architecture" });
    expect(viz.facetSel.platform).toBe("linux");
    expect(location.hash).toBe("#c/wiki/architecture?platform=linux"); // applied, never rewritten
  });

  test("legacy ?os= deep link: applies the lens, hash is NOT rewritten on load, next interaction re-encodes as platform=", () => {
    location.hash = "#c/wiki/architecture?os=linux";
    const viz = createVizState(model());
    mountApp(viz);
    expect(viz.sel).toEqual({ kind: "concept", id: "wiki/architecture" });
    expect(viz.facetSel.platform).toBe("linux");
    expect(location.hash).toBe("#c/wiki/architecture?os=linux"); // applied, never rewritten on load
    viz.setFacet("platform", "macos"); // any subsequent interaction re-encodes canonically
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture?platform=macos");
  });

  test("a platform-only change amends the URL in place (replaceState, no selection churn)", () => {
    const viz = createVizState(model());
    mountApp(viz);
    viz.selectConcept("wiki/architecture");
    flushSync();
    // Spy AFTER the selection settles so we observe only the filter-only write.
    const replace = spyOn(history, "replaceState");
    const push = spyOn(history, "pushState");
    viz.setFacet("platform", "macos");
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture?platform=macos");
    // The load-bearing guarantee: a filter-only change amends the current entry
    // (replaceState) rather than pushing a new one (the documented Back trap).
    expect(replace).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    replace.mockRestore();
    push.mockRestore();
    viz.setFacet("platform", "all");
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture");
  });

  test("selection navigation keeps active filters; Back to a bare hash clears them", () => {
    const viz = createVizState(model());
    mountApp(viz);
    viz.toggleType("Reference");
    flushSync();
    expect(location.hash).toBe("#?hide=Reference");
    viz.selectConcept("wiki/architecture");
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture?hide=Reference");
    viz.setIsolate(1);
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture?hide=Reference&isolate=1");
    location.hash = "#c/wiki/architecture"; // simulate Back to an unfiltered entry
    window.dispatchEvent(new Event("hashchange"));
    flushSync();
    expect(viz.hidden.size).toBe(0);
    expect(viz.isolateDepth).toBe(2);
    expect(viz.sel).toEqual({ kind: "concept", id: "wiki/architecture" });
  });
});

describe("cards view mode", () => {
  test("a deep link with view=graph applies on mount, selection intact", () => {
    location.hash = "#c/wiki/architecture?view=graph";
    const viz = createVizState(model());
    mountApp(viz);
    expect(viz.viewMode).toBe("graph");
    expect(viz.sel).toEqual({ kind: "concept", id: "wiki/architecture" });
  });

  test("setViewMode amends the URL in place (filter-class: replaceState, no history entry)", () => {
    const viz = createVizState(model());
    mountApp(viz);
    const pushes = spyOn(history, "pushState");
    viz.setViewMode("graph");
    flushSync();
    expect(location.hash).toBe("#?view=graph");
    expect(pushes).not.toHaveBeenCalled();
    pushes.mockRestore();
    viz.setViewMode("cards");
    flushSync();
    expect(location.hash).toBe("");
  });

  test("flow deep link applies; setCardFlow amends the URL in place", () => {
    location.hash = "#c/wiki/architecture?flow=v";
    const viz = createVizState(model());
    mountApp(viz);
    expect(viz.cardFlow).toBe("v");
    viz.setCardFlow("h");
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture?flow=h");
    viz.setSecondHop("compact");
    flushSync();
    expect(location.hash).toBe("#c/wiki/architecture?flow=h");
  });

  test("__okf exposes view accessors for browser automation", () => {
    const viz = createVizState(model());
    mountApp(viz);
    const okf = (window as unknown as { __okf: { view: string; setView(v: string): void } }).__okf;
    expect(okf.view).toBe("cards");
    okf.setView("graph");
    flushSync();
    expect(viz.viewMode).toBe("graph");
    expect(okf.view).toBe("graph");
  });
});

describe("Explore filter controls", () => {
  function setup(width: number, hash = "#c/decisions/a") {
    location.hash = hash;
    const viz = createVizState(
      buildModel({
        nodes: [
          node("decisions/a", "Decision", "Match A"),
          node("modules/b", "Alpha Module", "Match B"),
          node("patterns/c", "Pattern", "Match C"),
          node("modules/d", "Alpha Module", "Match D"),
        ],
        edges: [{ s: "decisions/a", t: "modules/b" }],
        cfg: cfg(),
      }),
    );
    mountApp(viz);
    viz.resize(width, 800);
    viz.showExplorer(true);
    flushSync();
    return viz;
  }
  const button = (sel: string) => document.querySelector<HTMLButtonElement>(sel)!;
  function click(sel: string) {
    button(sel).click();
    flushSync();
  }
  const filters = 'dialog[aria-label="Filters"]';
  const platform = '.segments[aria-label="platform"]';
  const linux = platform + " button:last-child";
  const decision = '.chips button[data-type="Decision"]';
  const preview = () => button(".apply").textContent!.split(/\s+/).join(" ");
  const module = '.chips button[data-type="Alpha Module"]';
  test("live groups, counts, filters and URL follow the selected neighborhood or the search", () => {
    const viz = setup(1440);
    click(".filters");
    expect([...document.querySelectorAll(".type-group")].map((b) => b.textContent?.trim())).toEqual([
      "Knowledge",
      "System",
    ]);
    expect(button(module).querySelector(".type-count")!.textContent).toBe("1");
    viz.query = "match";
    flushSync();
    expect(button(module).querySelector(".type-count")!.textContent).toBe("2");
    click(decision);
    expect(button(decision).getAttribute("aria-pressed")).toBe("true");
    expect(viz.searchHits.map((h) => h.id)).toEqual(["decisions/a"]);
    expect(location.hash).toContain("hide=");
    click(".type-group");
    expect(viz.searchHits.map((h) => h.id)).toEqual(["decisions/a", "patterns/c"]);
    click(".type-group");
    expect(viz.searchHits.length).toBe(4);
    click(module);
    button(".type-group").dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true }));
    flushSync();
    expect(viz.searchHits.map((h) => h.id)).toEqual(["decisions/a", "patterns/c"]);
    click(".choices .reset");
    click(linux);
    expect(location.hash).toContain("platform=linux");
    expect(button(module).querySelector(".type-count")!.textContent).toBe("0");
    expect(document.querySelectorAll("#results strong")).toHaveLength(2);
    expect(viz.searchHits.map((h) => h.id)).toEqual(["decisions/a", "patterns/c"]);
  });
  test("rotation closes the flyout without losing live choices or applying a draft", () => {
    const viz = setup(844);
    click(".filters");
    click(decision);
    click(linux);
    const live = location.hash;
    viz.resize(390, 844);
    flushSync();
    expect(document.querySelector(filters + "[open]")).toBeNull();
    click(".filters");
    expect(button(decision).getAttribute("aria-pressed")).toBe("true");
    expect(button(linux).getAttribute("aria-pressed")).toBe("true");
    click(".apply");
    expect(location.hash).toBe(live);
    click(".filters");
    click(filters + " .action");
    viz.resize(844, 390);
    flushSync();
    expect(document.querySelector(filters + "[open]")).toBeNull();
    expect(location.hash).toBe(live);
    expect([...viz.hidden].sort()).toEqual(["Alpha Module", "Pattern"]);
  });
  test("phone draft previews group and facet choices, cancel discards them and Show commits them", () => {
    const viz = setup(390, "#?q=match");
    const before = location.hash;
    click(".filters");
    const system = ".type-group:nth-of-type(2)";
    click(system);
    expect(button(system).getAttribute("aria-pressed")).toBe("true");
    expect(button(module).getAttribute("aria-pressed")).toBe("true");
    expect(preview()).toContain("2 results");
    click(linux);
    expect(preview()).toContain("0 results");
    expect(viz.searchHits.length).toBe(4);
    expect(location.hash).toBe(before);
    click(filters + " .leading");
    click(".filters");
    expect(preview()).toContain("4 results");
    click(system);
    click(".apply");
    expect(viz.searchHits.map((h) => h.id)).toEqual(["modules/b", "modules/d"]);
    expect(location.hash).toContain("hide=");
    click(".filters");
    click(filters + " .action");
    click(decision);
    click(linux);
    click(".apply");
    expect(viz.searchHits.map((h) => h.id)).toEqual(["decisions/a"]);
    expect(location.hash).toContain("platform=linux");
  });
  test("a new hash discards an open phone draft without overwriting shared filters", () => {
    const viz = setup(390, "#?q=match");
    click(".filters");
    click(decision);
    window.dispatchEvent(new Event("hashchange"));
    flushSync();
    expect(button(decision).getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(filters + "[open]")).not.toBeNull();
    const hidden = "#?hide=Alpha+Module%2CDecision%2CPattern";
    location.hash = hidden;
    window.dispatchEvent(new Event("popstate"));
    flushSync();
    expect(document.querySelector(filters + "[open]")).toBeNull();
    expect(location.hash).toBe(hidden);
    click(".filters");
    expect(preview()).toContain("0 documents");
    location.hash = "#?q=match";
    window.dispatchEvent(new Event("hashchange"));
    flushSync();
    expect(document.querySelector(filters + "[open]")).toBeNull();
    expect(viz.hidden.size).toBe(0);
    expect(viz.searchHits.length).toBe(4);
  });
  test("keyboard Back restores the originating result or Search when the hit disappears", () => {
    const viz = setup(390, "#?q=match");
    const hit = '[data-hit="concept:modules/b"]';
    click(hit);
    expect(document.querySelector("#side")).toBeNull();
    click("#panel .close");
    expect(document.activeElement).toBe(button(hit));
    click(hit);
    viz.toggleType("Alpha Module");
    flushSync();
    click("#panel .close");
    expect(document.activeElement).toBe(document.querySelector("#q"));
  });
  test("unchanged Show and facet-only edits preserve shared links hiding every type", () => {
    const viz = setup(390, "#?hide=Alpha+Module%2CDecision%2CPattern");
    expect(viz.hidden.size).toBe(3);
    click(".filters");
    expect(preview()).toContain("0 documents");
    click(".apply");
    expect(viz.hidden.size).toBe(3);
    click(".filters");
    click(linux);
    click(".apply");
    expect([...viz.hidden].sort()).toEqual(["Alpha Module", "Decision", "Pattern"]);
    expect(viz.facetSel.platform).toBe("linux");
    expect(location.hash).toContain("platform=linux");
    expect(location.hash).toContain("hide=Alpha+Module%2CDecision%2CPattern");
    click(".filters");
    click(filters + " .action");
    expect(viz.hidden.size).toBe(3);
    click(".apply");
    expect(viz.hidden.size).toBe(0);
    expect(viz.facetActive).toBe(false);
  });
});

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import Settings from "../viz-app/Settings.svelte";
import { buildModel, type RawData } from "../viz-app/data";
import DetailPanel from "../viz-app/DetailPanel.svelte";
import { createVizState } from "../viz-app/state.svelte";

// Exercise the generated page's actual #data payload without launching a browser.
function build(version: string, display = "") {
  const root = mkdtempSync(join(tmpdir(), "okf-viewer-"));
  try {
    const kb = join(root, "knowledge");
    mkdirSync(join(kb, "nested"), { recursive: true });
    writeFileSync(
      join(root, "okflight.toml"),
      `[vcs]\nprovider = "none"\n[profile]\nreserved-files = ["extra.md"]\n${display}`,
    );
    const doc = (name: string, fields = "", body = "") =>
      writeFileSync(join(kb, name + ".md"), `---\ntype: Topic\n${fields}\n---\n${body}`);
    doc(
      "index",
      `okf_version: "${version}"\ntitle: A & B\ndescription: <b>scope</b>\nlicense: CC-BY-4.0`,
      "# Team\n\nFallback.",
    );
    doc(
      "nested/index",
      "",
      "# Nested\r\n\r\n```sh\r\n# comment\r\n```\r\nA wrapped\r\nintroduction. More prose.\r\n## Concepts\r\n",
    );
    for (const name of ["nested/log", "log", "extra"]) doc(name);
    writeFileSync(join(kb, "README.md"), "# Intro");
    writeFileSync(join(kb, "notes.md"), "---\ntitle: Note\n---\n");
    writeFileSync(join(kb, "blank.md"), '---\ntype: " "\n---\n');
    doc("new", "", "[Peer](constructor.md)");
    doc("constructor");
    doc("__proto__", "status: experimental");
    doc("nested/peer", "status: experimental");
    doc(
      "nested/old",
      `status: deprecated
superseded_by: /new.md
resource: peer.md
computation: /calc.sql
executor: {resource: peer.md}
attester: {resource: /audit.md}
sources: {id: ref, resource: /source.md}
tags: red, blue`,
      "Fact[^ref]",
    );
    doc("audit", "superseded_by: /new.md");
    doc("source");
    doc("nested/legacy", "resource: new.md");
    doc("nested/only", "resource: peer.md");
    doc(
      "nested/escape",
      "resource: outside.txt\ncomputation: ../../outside.txt\nattester: {resource: /alias.txt}",
      "[external](../../outside.txt) and src/private.txt",
    );
    writeFileSync(join(kb, "calc.sql"), "select 1");
    mkdirSync(join(root, "src"));
    for (const p of ["outside.txt", "src/private.txt"]) writeFileSync(join(root, p), "external content");
    symlinkSync("../outside.txt", join(kb, "alias.txt"));
    symlinkSync("../external.md", join(kb, "alias.md"));
    writeFileSync(join(root, "external.md"), "---\ntype: Topic\n---\nexternal content");
    const run = Bun.spawnSync([process.execPath, join(import.meta.dir, "../viz.ts")], { cwd: root });
    if (run.exitCode) throw new Error(run.stderr.toString());
    const diagnostics = run.stderr.toString();
    expect(diagnostics).not.toContain("state_referenced_locally");
    expect(
      diagnostics
        .split("\n")
        .filter((line) => line.startsWith("https://svelte.dev/e/") && line.endsWith("_deprecated")),
    ).toEqual([]);
    const html = readFileSync(join(kb, "viz.html"), "utf8");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    const raw: RawData = JSON.parse(html.match(/<script id="data" type="application\/json">(.*?)<\/script>/s)![1]!);
    return { html, model: buildModel(raw) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const { html, model } = build("0.3");

test("bundle cards use explicit descriptions or the introduction's first prose sentence", () => {
  expect(model.root?.desc).toBe("<b>scope</b>");
  expect(model.bundles.nested?.desc).toBe("A wrapped introduction.");
});

test("root identity reaches the page and About as text, separate from viewer notices", () => {
  expect(html.match(/<title>(.*?)<\/title>/)?.[1]).toBe("A &amp; B — OKF knowledge graph");
  expect(model.displayName).toBe("A & B");
  const settings = mount(Settings, { target: document.body, props: { viz: createVizState(model) } });
  try {
    flushSync();
    document.querySelector<HTMLElement>("#settings")!.click();
    flushSync();
    const menu = document.querySelector<HTMLDialogElement>('dialog[aria-label="Settings"]')!;
    expect(menu.open).toBe(true);
    menu.querySelector<HTMLButtonElement>(".preferences .about")!.click();
    flushSync();
    const dialog = document.querySelector("dialog.overlay")!;
    expect(dialog.textContent).toContain("<b>scope</b>");
    expect(dialog.textContent).toContain("CC-BY-4.0");
  } finally {
    unmount(settings);
  }
});

test("only typed nonreserved docs become nodes and external targets never enter the page", () => {
  expect(Object.keys(model.byId).sort()).toEqual([
    "__proto__",
    "audit",
    "constructor",
    "nested/escape",
    "nested/legacy",
    "nested/old",
    "nested/only",
    "nested/peer",
    "new",
    "source",
  ]);
  expect(html.includes("external content")).toBe(false);
  expect(Object.keys(model.files)).toEqual(["knowledge/calc.sql"]);
});

const targets = (id: string) =>
  model.edges
    .filter((e) => e.s === id)
    .map((e) => e.t)
    .sort();

test("filename IDs survive the generated snapshot, status filter and reader backlinks", () => {
  expect(model.facetById.status!["__proto__"]).toBe("unknown");
  const viz = createVizState(model);
  viz.setFacet("status", "unknown");
  expect(viz.visibleSorted.map((n) => n.id)).toContain("__proto__");
  viz.setFacet("status", "stable");
  expect(viz.visibleSorted.map((n) => n.id)).not.toContain("__proto__");
  viz.selectConcept("new");
  const panel = mount(DetailPanel, { target: document.body, props: { viz, stageEl: null } });
  try {
    flushSync();
    document.querySelector<HTMLElement>('#body-md a[data-node="constructor"]')!.click();
    flushSync();
    expect(viz.selectedConcept?.id).toBe("constructor");
    document.querySelector<HTMLElement>('.backlinks a[data-node="new"]')!.click();
    expect(viz.selectedConcept?.id).toBe("new");
  } finally {
    unmount(panel);
  }
});

test("resource creates a graph edge and navigates directly to the concept", () => {
  expect(targets("nested/only")).toEqual(["nested/peer"]);
  const viz = createVizState(model);
  viz.selectConcept("nested/only");
  const panel = mount(DetailPanel, { target: document.body, props: { viz, stageEl: null } });
  try {
    flushSync();
    document.querySelector<HTMLElement>('table.fm a[data-node="nested/peer"]')!.click();
    expect(viz.selectedConcept?.id).toBe("nested/peer");
  } finally {
    unmount(panel);
  }
});

test("0.3 does not retry missing relative paths at root", () => {
  expect(targets("nested/legacy")).toEqual([]);
});

test("0.2 retains root fallback and explicit display name wins over bundle title", () => {
  const older = build("0.2", '[display]\nname = "Custom"');
  expect(older.model.displayName).toBe("Custom");
  expect(older.model.edges).toContainEqual({ s: "nested/legacy", t: "new" });
});

test("path edges deduplicate, include singleton sources and only follow deprecated replacements", () => {
  expect(targets("audit")).toEqual([]);
  expect(targets("nested/old")).toEqual(["audit", "nested/peer", "new", "source"]);
});

test("unknown status stays out of stable and is selectable without a raw facet value", () => {
  expect(model.facetById.status!["nested/peer"]).toBe("unknown");
  expect(model.facets.find((f) => f.name === "status")!.values).toContain("unknown");
});

test("singleton tags remain searchable as one tag including commas", () => {
  const viz = createVizState(model);
  viz.query = "red, blue";
  expect(viz.visibleSorted.map((n) => n.id)).toEqual(["nested/old"]);
});

test("panel resource, singleton footnote and replacement use graph targets and navigate", () => {
  const viz = createVizState(model);
  viz.selectConcept("nested/old");
  const panel = mount(DetailPanel, { target: document.body, props: { viz, stageEl: null } });
  try {
    flushSync();
    expect(document.querySelectorAll('table.fm a[data-node="nested/peer"]')).toHaveLength(2);
    expect(document.querySelector('.footnotes a[data-node="source"]')).not.toBeNull();
    document.querySelector<HTMLElement>('table.fm a[data-node="new"]')!.click();
    expect(viz.selectedConcept?.id).toBe("new");
  } finally {
    unmount(panel);
  }
});

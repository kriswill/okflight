import { expect, test } from "bun:test";
import { buildModel } from "./data";
import { node } from "./test-helpers";
import { buildSearch } from "./search";
const find = buildSearch(
  buildModel({
    nodes: [
      node("a", "Note", "Alpha", {
        body: "Find my hidden needle in the haystack.",
        fm: { tags: ["Crimson"], sources: [{ title: "Snowcap" }] },
      }),
      node("b", "Note", "Needle"),
    ],
    edges: [],
    root: { title: "KB", body: "Library root", desc: "", links: [] },
    bundles: { notes: { title: "Notes", body: "Catalogue", desc: "", links: [] } },
    files: {
      "src/lib.ts": {
        html: '<span class="tok-c">some &amp; <a href="https://example.org">code</a></span><span class="tok-s">[a-z]+</span> &lt;tail&gt;',
        size: 40,
        lines: 1,
        date: "",
        lang: "ts",
        refs: [],
      },
    },
  }),
);
test("search ranks exact titles over body text and shows a matching excerpt", () => {
  expect(find("NEEDLE").map((h) => h.id)).toEqual(["b", "a"]);
  expect(find("needle")[1]!.excerpt).toContain("hidden needle");
});
test("terms can span tags, metadata, and text", () => {
  expect(find("crimson snowcap haystack").map((h) => h.id)).toEqual(["a"]);
  expect(find("snowcap absent")).toEqual([]);
  expect(find("  ")).toEqual([]);
});
test("indices and embedded files are searchable without matching highlighting markup", () => {
  expect(find("library")[0]!.id).toBe("");
  expect(find("catalogue")[0]!.id).toBe("notes");
  expect(find("some & code")[0]!.id).toBe("src/lib.ts");
  expect(find("[a-z]+")[0]!.excerpt).toBe("some & code[a-z]+ <tail>");
  expect(find("span")).toEqual([]);
  expect(find("example.org")).toEqual([]);
});

test("excerpts trim partial words without losing matches inside long paths", () => {
  const body = "introductory ".repeat(4) + "needle " + "following ".repeat(16);
  const path = "a".repeat(150) + "/needle/" + "b".repeat(150);
  const search = buildSearch(
    buildModel({ nodes: [node("a", "Note", "Alpha", { body }), node("b", "Note", "Beta", { body: path })], edges: [] }),
  );
  const hits = search("needle");
  expect(hits[0]!.excerpt).toBe("…introductory introductory needle " + "following ".repeat(9).trimEnd() + "…");
  expect(hits[1]!.excerpt).toContain("/needle/");
  expect(hits[1]!.excerpt.length).toBeLessThanOrEqual(127);
});

test("excerpt offsets survive Unicode lowercase expansions before a match", () => {
  const search = buildSearch(
    buildModel({ nodes: [node("a", "Note", "Alpha", { body: "İİ" + "a".repeat(32) + "x rest" })], edges: [] }),
  );
  expect(search("x")[0]!.excerpt).toContain("x rest");
});

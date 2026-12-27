// okf migrate: the pure per-doc step (migrate-doc.ts) and the driver end to
// end on a throwaway v0.1 workspace — dry run, --write, idempotence, and the
// validate hand-off.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFrontmatter } from "../lib";
import { migrateDoc } from "../migrate-doc";

const OKF = join(import.meta.dir, "..", "okf.ts");
const BY = "okflight/test";

describe("migrateDoc", () => {
  test("timestamp -> generated in place; nothing else touched", () => {
    const fm = { type: "Decision", title: "t", timestamp: "2026-05-28T22:53:05+00:00", tags: ["a"], custom: { k: 1 } };
    const m = migrateDoc(fm, "body\n", BY)!;
    expect(Object.keys(m.fm)).toEqual(["type", "title", "generated", "tags", "custom"]);
    expect(m.fm.generated).toEqual({ by: BY, at: "2026-05-28T22:53:05+00:00" });
    expect(m.fm.custom).toEqual({ k: 1 });
    expect(m.body).toBe("body\n");
    expect(m.notes).toEqual([`timestamp -> generated { by: ${BY}, at: 2026-05-28T22:53:05+00:00 }`]);
  });

  test("existing generated wins; timestamp only fills a missing generated.at", () => {
    const keep = migrateDoc(
      { type: "X", generated: { by: "human:k", at: "2026-01-01T00:00:00Z" }, timestamp: "2025-01-01" },
      "",
      BY,
    )!;
    expect(keep.fm.generated).toEqual({ by: "human:k", at: "2026-01-01T00:00:00Z" });
    expect(keep.fm.timestamp).toBeUndefined();
    const fill = migrateDoc({ type: "X", generated: { by: "human:k" }, timestamp: "2025-01-01T00:00:00Z" }, "", BY)!;
    expect(fill.fm.generated).toEqual({ by: "human:k", at: "2025-01-01T00:00:00Z" });
    expect(fill.fm.timestamp).toBeUndefined();
  });

  test("Citations list -> sources; section removed; ids unique; existing sources kept", () => {
    const body = `## Context

x

## Citations

- [FP&A handbook](https://wiki.acme/finance/fpa-handbook)
- [FP&A handbook](https://wiki.acme/finance/fpa-handbook-v2)
- <https://wiki.acme/finance/cost-allocation>
- https://wiki.acme/finance/known

## After

y
`;
    const m = migrateDoc(
      { type: "X", sources: [{ id: "known", resource: "https://wiki.acme/finance/known" }] },
      body,
      BY,
    )!;
    expect(m.fm.sources).toEqual([
      { id: "known", resource: "https://wiki.acme/finance/known" },
      { id: "fp-a-handbook", resource: "https://wiki.acme/finance/fpa-handbook", title: "FP&A handbook" },
      { id: "fp-a-handbook-2", resource: "https://wiki.acme/finance/fpa-handbook-v2", title: "FP&A handbook" },
      { id: "wiki-acme-finance-cost-allocation", resource: "https://wiki.acme/finance/cost-allocation" },
    ]);
    expect(m.body).toBe("## Context\n\nx\n\n## After\n\ny\n");
    expect(m.notes).toEqual(["Citations -> sources (3 added, 1 kept)", "Citations section removed"]);
  });

  test("non-link citation items keep the section and are reported", () => {
    const body = "## Decision\n\nz\n\n## Citations\n\n- [Doc](https://x/doc)\n- Commits `abc1234`\n";
    const m = migrateDoc({ type: "Decision" }, body, BY)!;
    expect(m.fm.sources).toEqual([{ id: "doc", resource: "https://x/doc", title: "Doc" }]);
    // The moved link line is gone; the heading and the non-source item remain.
    expect(m.body).toBe("## Decision\n\nz\n\n## Citations\n\n- Commits `abc1234`\n");
    expect(m.notes[1]).toContain('1 Citations item(s) are not sources, left in place: "Commits `abc1234`"');
  });

  test("a v0.2 doc is a no-op (idempotent)", () => {
    expect(
      migrateDoc(
        { type: "X", generated: { by: "human:k", at: "2026-01-01T00:00:00Z" }, sources: [] },
        "body[^a]\n\n[^a]: a\n",
        BY,
      ),
    ).toBeNull();
    expect(migrateDoc({ type: "X" }, "## Citations\n\n- Commits `abc`\n", BY)).toBeNull();
  });
});

describe("okf migrate (driver)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  const run = (cwd: string, cmd: string, ...args: string[]) => {
    const r = Bun.spawnSync([process.execPath, OKF, cmd, ...args], { cwd, env: { ...process.env, NO_COLOR: "1" } });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };

  test("dry run changes nothing; --write migrates, validates clean, and is idempotent", () => {
    const root = mkdtempSync(join(tmpdir(), "okf-migrate-"));
    dirs.push(root);
    writeFileSync(
      join(root, "okflight.toml"),
      '[bundle]\ndir = "kb"\n[vcs]\nprovider = "none"\n[scaffold]\nactor = "human:kris"\n',
    );
    mkdirSync(join(root, "kb/decisions"), { recursive: true });
    writeFileSync(join(root, "kb/index.md"), "---\nokf_version: '0.1'\n---\n\n# kb\n\nBlurb.\n");
    const old =
      "---\ntype: Decision\ntitle: Old\ndescription: d\ntags: [x]\ntimestamp: '2026-05-28T22:53:05+00:00'\n---\n\n## Context\n\nx\n\n## Citations\n\n- [Doc](https://example.com/doc)\n";
    writeFileSync(join(root, "kb/decisions/old.md"), old);
    writeFileSync(
      join(root, "kb/new.md"),
      "---\ntype: Note\ntitle: New\ndescription: d\ngenerated: { by: human:k, at: 2026-05-28T22:53:05Z }\n---\nbody\n",
    );

    const dry = run(root, "migrate");
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("~ decisions/old.md");
    expect(dry.out).toContain("timestamp -> generated { by: human:kris, at: 2026-05-28T22:53:05+00:00 }");
    expect(dry.out).toContain("~ index.md\n    okf_version 0.1 -> 0.3");
    expect(dry.out).toContain("2 file(s) would change (dry run)");
    expect(readFileSync(join(root, "kb/decisions/old.md"), "utf8")).toBe(old);

    const write = run(root, "migrate", "--write");
    expect(write.code).toBe(0);
    expect(write.out).toContain("2 file(s) rewritten");
    const migrated = readFileSync(join(root, "kb/decisions/old.md"), "utf8");
    expect(migrated).toBe(
      "---\ntype: Decision\ntitle: Old\ndescription: d\ntags: [x]\ngenerated: { by: human:kris, at: 2026-05-28T22:53:05+00:00 }\nsources:\n  - id: doc\n    resource: https://example.com/doc\n    title: Doc\n---\n\n## Context\n\nx\n",
    );
    expect(parseFrontmatter(readFileSync(join(root, "kb/index.md"), "utf8")).fm).toEqual({ okf_version: "0.3" });
    expect(readFileSync(join(root, "kb/index.md"), "utf8")).toContain("\n# kb\n\nBlurb.\n");

    const v = run(root, "validate");
    expect(v.out).not.toContain("ERROR");
    expect(v.out).not.toContain("superseded");
    expect(v.code).toBe(0);

    const again = run(root, "migrate", "--write");
    expect(again.out).toContain("nothing to do");
    expect(readFileSync(join(root, "kb/decisions/old.md"), "utf8")).toBe(migrated);
  });

  test("--actor overrides config and must be actor-shaped", () => {
    const root = mkdtempSync(join(tmpdir(), "okf-migrate-"));
    dirs.push(root);
    writeFileSync(join(root, "okflight.toml"), '[bundle]\ndir = "kb"\n[vcs]\nprovider = "none"\n');
    mkdirSync(join(root, "kb"));
    writeFileSync(join(root, "kb/a.md"), "---\ntype: X\ntimestamp: '2026-01-01'\n---\nb\n");
    expect(run(root, "migrate", "--actor=bogus").code).toBe(1);
    expect(run(root, "migrate", "--actor=process:ci").out).toContain("generated { by: process:ci, at: 2026-01-01 }");
    expect(run(root, "migrate").out).toMatch(/generated \{ by: okflight\/\d+\.\d+\.\d+/);
  });

  function workspace(index?: string) {
    const root = mkdtempSync(join(tmpdir(), "okf-migrate-"));
    dirs.push(root);
    writeFileSync(join(root, "okflight.toml"), '[bundle]\ndir = "kb"\n[vcs]\nprovider = "none"\n');
    const kb = join(root, "kb");
    mkdirSync(join(kb, "nested"), { recursive: true });
    const put = (path: string, text: string) => writeFileSync(join(kb, path), text);
    const get = (path: string) => readFileSync(join(kb, path), "utf8");
    if (index !== undefined) put("index.md", index);
    return { root, put, get };
  }

  test("0.2: root only legacy fallbacks, preserve metadata, comments, CRLF and local targets", () => {
    const meta = "title: 'Team' # keep\r\nx-data: [true, 2]\r\n";
    const { root, get, put } = workspace(`---\r\nokf_version: '0.2' # previous\r\n${meta}---\r\nIntro\r\n`);
    put("a b.py", "asset");
    put("local.md", "root");
    put("nested/local.md", "near");
    const old = `---\ntype: Note\n${meta.replaceAll("\r", "")}resource: local.md\nexecutor: { resource: a%20b.py#x }\nsources: { resource: a%20b.py }\nverified: { by: human:k, at: 2020-01-01 }\n---\n## Citations\n- [Not legacy](url)\n`;
    put("nested/a.md", old);
    expect(run(root, "migrate").code).toBe(0);
    expect(get("nested/a.md")).toBe(old);
    expect(run(root, "migrate", "--write").code).toBe(0);
    const result = get("nested/a.md");
    expect(result.replaceAll(/['"]?\/a%20b.py(#x)?['"]?/g, "a%20b.py$1")).toBe(old);
    expect(result).toContain("/a%20b.py#x");
    expect(get("index.md")).toContain(`${meta}---\r\nIntro\r\n`);
    expect(run(root, "migrate", "--write").out).toContain("nothing to do");
    expect(get("nested/a.md")).toBe(result);
    expect(run(root, "index").code).toBe(0);
    expect(get("index.md")).toContain(meta);
    expect(get("index.md")).not.toContain("(local.md)");
  });

  test.each([undefined, "# Notes\n", "---\ntitle: Notes\n---\n# Notes\n"])("unversioned index %p", (index) => {
    const { root, put, get } = workspace(index);
    put("note.md", "---\ntype: Note\ntimestamp: 2020-01-01\n---\n");
    expect(run(root, "migrate", "--write").code).toBe(0);
    expect(parseFrontmatter(get("index.md")).fm?.okf_version).toBe("0.3");
    if (index) expect(get("index.md")).toContain("# Notes\n");
    else expect(get("index.md")).toContain("# Contents");
    expect(get("note.md")).toContain("generated:");
  });

  test.each(["0.4", "banana", "[0.2]", "null", "0.1\nokf_version: 0.2"])(
    "refuse unsupported or ambiguous %s",
    (version) => {
      const index = `---\nokf_version: ${version}\n---\n`;
      const { root, put, get } = workspace(index);
      const old = "---\ntype: Note\ntimestamp: 2020-01-01\n---\n";
      put("a.md", old);
      expect(run(root, "migrate", "--write").code).toBe(1);
      expect(get("a.md")).toBe(old);
      expect(get("index.md")).toBe(index);
    },
  );

  test("citation migration leaves annotated bullets and fenced examples intact", () => {
    const body = "## Citations\n- [A](a.md)\n- [B](b.md) and [C](c.md)\n```\n- [A](a.md)\n```\n";
    const result = migrateDoc({ type: "Note" }, body, BY)!;
    expect(result.body).toBe(body.replace("- [A](a.md)\n", ""));
    expect(result.fm.sources).toHaveLength(1);
  });

  test("mixed citation prose is not discarded when migrating a link", () => {
    const { root, put, get } = workspace();
    put("a.md", "---\ntype: X\n---\n## Citations\n- [Link](https://example.org)\n\nKeep the editorial note.\n");
    expect(run(root, "migrate", "--write").code).toBe(0);
    expect(get("a.md")).toContain("Keep the editorial note.");
    expect(get("a.md")).toContain("resource: https://example.org");
  });

  test("refuses a symlinked declaration without touching the target", () => {
    const { root, put, get } = workspace();
    put("other.md", "---\nokf_version: 0.1\n---\n");
    symlinkSync("other.md", join(root, "kb/index.md"), "file");
    expect(run(root, "migrate", "--write").code).toBe(1);
    expect(get("other.md")).toContain("0.1");
  });

  test("invalid document prevents all writes", () => {
    const index = "---\nokf_version: '0.1'\n---\n";
    const { root, put, get } = workspace(index);
    const old = "---\ntype: Note\ntimestamp: 2020-01-01\n---\n";
    put("a.md", old);
    put("z.md", "---\ntype: [\n---\n");
    expect(run(root, "migrate", "--write").code).toBe(1);
    expect(get("a.md")).toBe(old);
    expect(get("index.md")).toBe(index);
  });
  test.each(["0.10", "0.20", "1e-1"])("never normalize version %s into a supported version", (version) => {
    const index = `---\nokf_version: ${version}\n---\n# Intro\n`;
    const { root, get } = workspace(index);
    expect(run(root, "migrate", "--write").code).toBe(1);
    expect(get("index.md")).toBe(index);
  });
  test("null generated never overwrites timestamp and malformed timestamps stop preflight", () => {
    const { root, get, put } = workspace();
    put("a.md", "---\ntype: X\ntimestamp: 2025-01-01\ngenerated: null\n---\n");
    put("b.md", "---\ntype: X\ntimestamp: [yesterday]\n---\n");
    expect(run(root, "migrate", "--write").code).toBe(1);
    put("b.md", "other");
    expect(run(root, "migrate", "--write").code).toBe(0);
    expect(parseFrontmatter(get("a.md")).fm?.generated).toMatchObject({ at: "2025-01-01" });
  });
  test("citations preserve parentheses, alternate titles and indented code", () => {
    const code = "  ````\n- [Example](a.md)\n  ```\n- [Still code](a.md)\n  ````\n\n    - [Code](b.md)\n";
    const m = migrateDoc(
      { type: "X" },
      "## Citations\n- <https://example.org/A_(B)>\n- [A](a.md)\n- [B](a.md)\n" + code,
      BY,
    )!;
    expect(m.body).toContain(code);
    expect(m.fm.sources).toMatchObject([{ resource: "https://example.org/A_(B)" }, { title: "A" }, { title: "B" }]);
  });
  test("excluded legacy targets block the global stamp until explicitly included", () => {
    const index = "---\nokf_version: 0.2\n---\n# Intro\n";
    const { root, get, put } = workspace(index);
    put("target.md", "---\ntype: Note\n---\n");
    put("nested/old.md", "---\ntype: Note\nstatus: deprecated\nsuperseded_by: target.md\n---\n");
    writeFileSync(
      join(root, "okflight.toml"),
      '[bundle]\ndir = "kb"\nexclude = ["nested/**"]\n[vcs]\nprovider = "none"\n',
    );
    expect(run(root, "migrate", "--write").code).toBe(1);
    expect(get("index.md")).toBe(index);
    writeFileSync(join(root, "okflight.toml"), '[bundle]\ndir = "kb"\n[vcs]\nprovider = "none"\n');
    expect(run(root, "migrate", "--write").code).toBe(0);
    expect(parseFrontmatter(get("nested/old.md")).fm?.superseded_by).toBe("/target.md");
  });
  test.each(["init", "index"])("%s does not upgrade an existing index-less bundle", (cmd) => {
    const { root, get, put } = workspace();
    put("a #b).md", "---\ntype: X\ntimestamp: 2025-01-01\n---\n");
    expect(run(root, cmd, ...(cmd === "init" ? ["--dir=kb"] : [])).code).toBe(0);
    expect(get("index.md")).not.toContain("okf_version");
    if (cmd === "index") expect(get("index.md")).toContain("(a%20%23b%29.md)");
    expect(run(root, "migrate", "--write").code).toBe(0);
    expect(get("a #b).md")).toContain("generated:");
  });
  test.each(["\n", "\r\n"])("preserve code-only bullets and bracketed destinations (%p)", (eol) => {
    const body = [
      "## Citations",
      "",
      "    - [Code](code.md)",
      "",
      "  ```",
      "- [Example](example.md)",
      "  ```",
      "- [Guide](<guide.md>)",
      "- [A](a.md)",
      "",
    ].join(eol);
    const moved = migrateDoc({ type: "Note" }, body, BY)!;
    expect(moved.body).toBe(body.replace(`- [A](a.md)${eol}`, ""));
    expect(moved.fm.sources).toEqual([{ id: "a", resource: "a.md", title: "A" }]);
    const indented = "## Citations\n\n    - [Code](code.md)\n\n- [A](a.md)\n";
    expect(migrateDoc({ type: "Note" }, indented, BY)!.body).toContain("    - [Code](code.md)");
  });
  for (const eol of ["\n", "\r\n"]) {
    for (const fence of ["", "```", "~~~~"]) {
      test(`index preserves root and nested introductions on the first rewrite (${eol.length === 1 ? "LF" : "CRLF"}, ${fence || "plain"})`, () => {
        const { root, put, get } = workspace();
        const meta = ["---", "title: Team # retain", "okf_version: '0.3'", "---", ""].join(eol);
        const passage = [
          "A wrapped",
          "introduction.  ",
          ...(fence ? [`${fence}sh`, "# comment", "## Concepts", fence] : []),
          "More prose.",
        ].join(eol);
        for (const dir of ["", "nested/"]) {
          put(
            dir + "index.md",
            (dir ? "" : meta) + ["# Title", "", passage, "", "## Concepts", "", "stale", ""].join(eol),
          );
          put(dir + "topic.md", "---\ntype: Note\ntitle: Fresh\n---\n");
        }
        expect(run(root, "index").code).toBe(0);
        const first = [get("index.md"), get("nested/index.md")];
        expect(first[0]!.startsWith(meta)).toBe(true);
        for (const output of first) {
          expect(output).toContain(passage);
          expect(output).not.toContain("stale");
          expect(output.split("* [Fresh](topic.md)")).toHaveLength(2);
        }
        expect(first[0]).toContain("* [nested](nested/index.md) - A wrapped introduction.");
        expect(run(root, "index").code).toBe(0);
        expect([get("index.md"), get("nested/index.md")]).toEqual(first);
      });
    }
  }

  test("index preserves nested metadata, Markdown indentation and hard breaks", () => {
    const { root, put, get } = workspace();
    const meta = "---\ndescription: Handwritten # retain\n---\n";
    const passage = "    # indented example\n\nAfterwards.  ";
    put("nested/index.md", `${meta}\n# nested\n\n${passage}\n\n## Old\n`);
    expect(run(root, "index").code).toBe(0);
    expect(get("nested/index.md")).toBe(`${meta}\n# nested\n\n${passage}\n`);
    expect(get("index.md")).toContain("* [nested](nested/index.md) - Afterwards.\n");
  });

  test("a backtick span cannot hide the opener of a later fenced example", () => {
    const passage = "```inline```\n\n```\n# example\n```\nKeep me.";
    const { root, get } = workspace(`# kb\n\n${passage}\n\n## Concepts\n`);
    expect(run(root, "index").code).toBe(0);
    const first = get("index.md");
    expect(first).toContain(passage);
    expect(run(root, "index").code).toBe(0);
    expect(get("index.md")).toBe(first);
  });

  test("index recognizes indented headings, not indented paragraph continuations", () => {
    const { root, get, put } = workspace();
    put("nested/index.md", "  # Team\n\nThe\n    introduction.\n\n   ##\tOld\n\nstale\n");
    expect(run(root, "index").code).toBe(0);
    expect(get("nested/index.md")).toBe("# nested\n\nThe\n    introduction.\n");
    expect(get("index.md")).toContain("* [nested](nested/index.md) - The introduction.\n");
  });

  test("a tab also separates sentences in listing summaries", () => {
    const { root, get, put } = workspace();
    put("nested/index.md", "# Team\n\nFirst.\tSecond.\n");
    expect(run(root, "index").code).toBe(0);
    expect(get("index.md")).toContain("* [nested](nested/index.md) - First.\n");
  });

  for (const eol of ["\n", "\r\n"])
    test(`metadata without a final newline is stable (${eol.length === 1 ? "LF" : "CRLF"})`, () => {
      const { root, get, put } = workspace();
      const meta = ["---", "title: Team", "---"].join(eol);
      put("nested/index.md", meta);
      expect(run(root, "index").code).toBe(0);
      const first = get("nested/index.md");
      expect(first.startsWith(meta)).toBe(true);
      expect(run(root, "index").code).toBe(0);
      expect(get("nested/index.md")).toBe(first);
    });

  test("index refuses list-prefixed fences before an indented example can be mistaken for a section", () => {
    const { root, put, get } = workspace("# kb\n\nKeep root.\n");
    for (const [bullet, fence] of [
      ["-", "~~~"],
      ["1.", "```"],
      ["2)", "~~~~"],
    ]) {
      const child = `# nested\n\n${bullet} ${fence}sh\n  # example\n  ${fence}\n\nKeep me.\n\n## Concepts\n`;
      put("nested/index.md", child);
      const result = run(root, "index");
      expect(get("nested/index.md")).toBe(child);
      expect(get("index.md")).toBe("# kb\n\nKeep root.\n");
      expect(result.code).not.toBe(0);
      expect(result.out).toContain("list-prefixed code fence");
    }
  });

  test("inline spans and list examples inside standalone fences are safe to regenerate", () => {
    const passage = "- ```inline```\n\n````md\n- ~~~sh\n  # example\n  ~~~\n````\n\nKeep me.";
    const { root, get } = workspace(`# kb\n\n${passage}\n\n## Old\n`);
    expect(run(root, "index").code).toBe(0);
    expect(get("index.md")).toContain(passage);
  });

  test("index refuses ambiguous input before rewriting any other index", () => {
    const original = "# kb\n\nIntro\n```sh\n# still code\n";
    const { root, put, get } = workspace(original);
    const child = "# nested\n\nKeep.\n\n## Old\n";
    put("nested/index.md", child);
    const failed = run(root, "index");
    expect(failed.code).not.toBe(0);
    expect(failed.out).toContain("unclosed code fence");
    expect(get("index.md")).toBe(original);
    expect(get("nested/index.md")).toBe(child);
    const invalid = "---\ntitle: [\n---\n# nested\n";
    put("nested/index.md", invalid);
    expect(run(root, "index").out).toContain("frontmatter is malformed");
    expect(get("nested/index.md")).toBe(invalid);
  });

  test("index does not stamp a bundle whose only concept is hidden from listings", () => {
    const { root, put, get } = workspace();
    rmSync(join(root, "kb/nested"), { recursive: true });
    mkdirSync(join(root, "kb/_okflight"));
    put("_okflight/a.md", "---\ntype: X\ntimestamp: 2025-01-01\n---\n");
    expect(run(root, "index").code).toBe(0);
    expect(get("index.md")).not.toContain("okf_version");
  });
});

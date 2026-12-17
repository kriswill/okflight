// okf validate against OKF v0.2 and v0.3 — spawned like
// okf.test.ts so the exit code and report are what a user sees.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OKF = join(import.meta.dir, "..", "okf.ts");
const SPEC_FIXTURE = join(import.meta.dir, "fixtures", "spec-v02");

function run(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync([process.execPath, OKF, "validate", ...args], {
    cwd,
    env: { ...process.env, NO_COLOR: "1" },
  });
  const out = r.stdout.toString() + r.stderr.toString();
  return {
    code: r.exitCode,
    out,
    errors: out.split("\n").filter((l) => l.startsWith("ERROR:")),
    warnings: out.split("\n").filter((l) => l.startsWith("warn:")),
  };
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A throwaway workspace: okflight.toml (no VCS) + kb/ with the given files. */
function workspace(files: Record<string, string>, index = "---\nokf_version: '0.2'\n---\n\n# kb\n") {
  const root = mkdtempSync(join(tmpdir(), "okf-validate-"));
  dirs.push(root);
  writeFileSync(join(root, "okflight.toml"), '[bundle]\ndir = "kb"\n[vcs]\nprovider = "none"\n');
  mkdirSync(join(root, "kb"), { recursive: true });
  writeFileSync(join(root, "kb/index.md"), index);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(root, "kb", rel, ".."), { recursive: true });
    writeFileSync(join(root, "kb", rel), body);
  }
  return root;
}

describe("okf validate (OKF v0.2)", () => {
  test("repository links can name dotfiles in Markdown and frontmatter", () => {
    const root = workspace({
      "notes/a.md": [
        "---",
        "type: Note",
        "title: Config",
        "description: Configuration files",
        "generated: { by: human:k, at: 2026-12-01T00:00:00Z }",
        "resource: ../../.editorconfig",
        "sources: [{ id: ci, resource: ../../.github/ci.yml }]",
        "---",
        "[Settings](../../home/.config/settings.json) and CI[^ci].",
        "",
        "[^ci]: CI",
      ].join("\n"),
    });
    for (const file of [".editorconfig", ".github/ci.yml", "home/.config/settings.json"]) {
      mkdirSync(join(root, file, ".."), { recursive: true });
      writeFileSync(join(root, file), "");
    }
    const r = run(root, "--strict");
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.code).toBe(0);
    expect(run(root, "--spec").warnings.join("\n")).toContain("leaves the bundle");
  });

  test("missing repository dotfiles warn, but paths outside the repository still fail", () => {
    const root = workspace({
      "a.md":
        "---\ntype: Note\ntitle: t\ndescription: d\n---\n[missing](../.config/missing) [outside](../../.config/file)\n",
    });
    const r = run(root);
    expect(r.warnings.join("\n")).toContain("dangling repo link '../.config/missing'");
    expect(r.errors.join("\n")).toContain("'../../.config/file' escapes the repository");
  });

  test("the spec's own examples validate with no errors", () => {
    const r = run(SPEC_FIXTURE);
    expect(r.errors).toEqual([]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("computations/profit.md: stale since 2026-06-15T00:00:00Z");
    // Appendix A writes executor/attester paths from the bundle root — resolved leniently, no noise.
    expect(r.out).not.toContain("executor.resource");
    expect(r.out).not.toContain("attester.resource");
  });

  test("malformed present families are errors; absence never is", () => {
    const root = workspace({
      "ok.md": "---\ntype: Note\ntitle: t\ndescription: d\n---\nplain v0.2 concept, no families\n",
      "bad.md": [
        "---",
        "type: Metric",
        "generated: { at: 2026-01-01T00:00:00Z }",
        "verified: [{ by: ahormati, at: 2026-01-01T00:00:00Z }, { by: human:k, at: yesterday }]",
        "status: final",
        "stale_after: soon",
        "sources: { resource: x }",
        "---",
        "body[^nope]",
        "",
      ].join("\n"),
      "dupes.md": [
        "---",
        "type: Metric",
        "sources:",
        "  - { id: a, resource: https://x }",
        "  - { id: a, resource: https://y, usage_count: 3 }",
        "  - { title: no resource }",
        "---",
        "cites a[^a] and b[^b]",
        "",
        "[^a]: A",
        "",
      ].join("\n"),
      "sub/index.md": "---\ntitle: nope\n---\n\n# sub\n",
    });
    const r = run(root);
    expect(r.code).toBe(1);
    const e = r.errors.join("\n");
    expect(e).toContain("bad.md: generated.by is required");
    expect(e).toContain("bad.md: verified[0].by 'ahormati' is not an actor");
    expect(e).toContain("bad.md: verified[1].at 'yesterday' is not an ISO 8601 datetime");
    expect(e).toContain("bad.md: status 'final' must be one of draft | stable | deprecated");
    expect(e).toContain("bad.md: stale_after 'soon' is not an ISO 8601 datetime");
    expect(e).not.toContain("bad.md: sources must be a list");
    expect(e).toContain("bad.md: footnote [^nope] has no matching sources[].id");
    expect(e).toContain("dupes.md: duplicate sources id 'a'");
    expect(e).toContain("dupes.md: sources[2].resource is required");
    expect(e).toContain("dupes.md: footnote [^b] has no matching sources[].id");
    expect(e).toContain("sub/index.md: reserved file must not have frontmatter");
    expect(e).not.toContain("ok.md");
    const w = r.warnings.join("\n");
    expect(w).toContain("dupes.md: sources[1].usage_count has no usage_window");
    expect(w).toContain("dupes.md: footnote [^b] has no definition line");
    expect(w).toContain("bad.md: footnote [^nope] has no definition line");
  });

  test("Attested Computation contract (§10)", () => {
    const root = workspace({
      "computations/none.md":
        "---\ntype: Attested Computation\ntitle: t\ndescription: d\ngenerated: { by: human:k }\n---\n# Computation\n\nprose only, no fence\n",
      "computations/shape.md": [
        "---",
        "type: Attested Computation",
        "runtime: bigquery",
        "parameters: [{ type: integer }, { name: year, required: yes }]",
        "computation: missing.sql",
        "executor: { resource: '', receipt: [] }",
        "attester: run-me",
        "---",
        "# Computation",
        "",
        "```sql",
        "SELECT 1",
        "```",
        "",
      ].join("\n"),
      "metric.md": "---\ntype: Metric\nruntime: bigquery\n---\nbody\n",
    });
    const r = run(root);
    const e = r.errors.join("\n");
    expect(e).toContain("computations/none.md: Attested Computation requires 'runtime'");
    expect(e).toContain("computations/none.md: Attested Computation needs a 'computation' path or a code block");
    expect(e).toContain("computations/shape.md: parameters[0] needs a name");
    expect(e).toContain("computations/shape.md: parameters[1].required must be a boolean");
    expect(e).toContain("computations/shape.md: executor.resource is required");
    expect(e).not.toContain("computations/shape.md: executor.receipt"); // [] is absent (§11.2)
    expect(e).toContain("computations/shape.md: parameters[1].type");
    expect(e).toContain("computations/shape.md: attester must be a mapping");
    const w = r.warnings.join("\n");
    expect(w).toContain("computations/shape.md: computation 'missing.sql' does not resolve in the bundle");
    expect(w).toContain("computations/shape.md: both 'computation' and an inline Computation fence");
    expect(w).toContain("metric.md: 'runtime' is an Attested Computation field (§10) on a 'Metric' concept");
  });

  test("v0.1 bundles consume with warnings only; --strict fails them; version nudge", () => {
    const legacy = {
      "old.md":
        "---\ntype: Decision\ntitle: t\ndescription: d\ntimestamp: '2026-05-28T22:53:05+00:00'\n---\n## Context\n\nx\n\n## Citations\n\n- [Doc](https://example.com/doc)\n",
      "new.md":
        "---\ntype: Decision\ntitle: t\ndescription: d\ngenerated: { by: human:k, at: 2026-05-28T22:53:05Z }\n---\nbody\n",
    };
    const root = workspace(legacy, "---\nokf_version: '0.1'\n---\n\n# kb\n");
    const r = run(root);
    expect(r.errors).toEqual([]);
    expect(r.code).toBe(0);
    const w = r.warnings.join("\n");
    expect(w).toContain("old.md: 'timestamp' is superseded by generated.at in OKF v0.2 — run okf migrate");
    expect(w).toContain("old.md: body Citations list is superseded by 'sources' frontmatter");
    expect(w).toContain("index.md: bundle declares okf_version '0.1' but concepts use v0.2 fields");
    expect(run(root, "--strict").code).toBe(1);

    const unknown = workspace(
      { "a.md": "---\ntype: X\ntitle: t\ndescription: d\ngenerated: { by: human:k }\n---\nb\n" },
      "---\nokf_version: '9.0'\n---\n\n# kb\n",
    );
    const u = run(unknown);
    expect(u.code).toBe(0);
    expect(u.warnings.join("\n")).toContain("okf_version '9.0' is not one this tooling knows");
  });

  test("path-valued fields: rooted is bundle-relative, dangling warns, repo escape follows repo-links", () => {
    const root = workspace({
      "a.md":
        "---\ntype: X\ntitle: t\ndescription: d\ngenerated: { by: human:k }\nresource: /b.md\nsources:\n  - { id: s, resource: /nope.md }\n  - { id: d, resource: all queries in project X }\n---\nx[^s] y[^d]\n\n[^s]: s\n[^d]: d\n",
      "b.md":
        "---\ntype: X\ntitle: t\ndescription: d\ngenerated: { by: human:k }\nresource: ../okflight.toml\n---\nb\n",
      "c.md": "---\ntype: X\ntitle: t\ndescription: d\ngenerated: { by: human:k }\nresource: ../../outside\n---\nc\n",
    });
    const r = run(root);
    expect(r.warnings.join("\n")).toContain("a.md: sources[0].resource '/nope.md' does not resolve in the bundle");
    expect(r.out).not.toContain("a.md: resource");
    expect(r.out).not.toContain("sources[1]");
    expect(r.out).not.toContain("b.md: resource"); // ../okflight.toml exists in the repo
    expect(r.errors.join("\n")).toContain("c.md: resource '../../outside' escapes the repository");
  });
});

describe("OKF v0.3 conformance vs quality", () => {
  test("--spec warns about family shapes, status, contract and broken links even with --strict", () => {
    const root = workspace({
      "bad.md":
        "---\ntype: Attested Computation\nstatus: preview\nstale_after: soon\nverified: [{ by: human:k }]\nsources: [{}]\nparameters: [{ name: year }]\n---\n[bad](/gone.md)\n",
    });
    expect(run(root).code).toBe(1);
    const r = run(root, "--spec", "--strict");
    expect(r.code).toBe(0);
    expect(r.errors).toEqual([]);
    for (const text of [
      "status 'preview'",
      "stale_after 'soon'",
      "verified[0].at",
      "sources[0].resource",
      "parameters[0].type",
      "requires 'runtime'",
      "dangling bundle link",
    ])
      expect(r.warnings.join("\n")).toContain(text);
  });

  test("nonconcept Markdown skips profile, links and concept lookup; empty optional fields are absent", () => {
    const root = workspace({
      "README.md": "[not checked](/gone.md)",
      "guide.md": "---\ntitle: Read me\nstatus: x\n---\n",
      "empty.md": "---\ntype: ''\n---\n",
      "note.md":
        "---\ntype: Custom\nrelated: guide\nverified: []\nsources: ''\nstale_after: null\nstatus: ''\ntags: null\n---\n",
    });
    writeFileSync(
      join(root, "okflight.toml"),
      '[bundle]\ndir = "kb"\nlink-fields = ["related"]\n[vcs]\nprovider = "none"\n',
    );
    const r = run(root);
    expect(r.code).toBe(0);
    expect(r.out).toContain("related 'guide' does not resolve to a concept");
    expect(r.out).not.toContain("gone.md");
    expect(run(root, "--spec").code).toBe(0);
  });

  test("--spec rejects non-mapping or invalid raw YAML and reserved frontmatter regardless of profile", () => {
    const root = workspace(
      {
        "a.md": "---\n- one\n---\n",
        "_bad.md": "---\ntitle: invalid: scalar\n---\n",
        "log.md": "---\ntype: Note\n---\n",
        "sub/index.md": "---\nx-extension: true\n---\n",
        ".ignore.md": "---\n[1]\n---\n",
        "custom.md": "---\ntype: X\n---",
      },
      "---\nokf_version: '0.3'\nlicense: MIT\ntitle: Example\nx-extra: yes\n---\n# Contents\n",
    );
    writeFileSync(
      join(root, "okflight.toml"),
      '[bundle]\ndir = "kb"\n[vcs]\nprovider = "none"\n[profile]\nreserved-files = ["custom.md"]\n',
    );
    const r = run(root, "--spec");
    expect(r.code).toBe(1);
    expect(r.errors.map((s) => s.split(": ")[1])).toEqual(["_bad.md", "a.md", "log.md", "sub/index.md"]);
  });

  test("superseded_by checks missing, nonconcept, broken and circular replacements without requiring a replacement", () => {
    const old = (path: string) => `---\ntype: Note\nstatus: deprecated\nsuperseded_by: ${path}\n---\n`;
    const root = workspace({
      "a.md": old("sub/b.md"),
      "sub/b.md": old("/a.md"),
      "self.md": old("self.md"),
      "broken.md": old("missing.md"),
      "wrong.md": old("index.md"),
      "read.md": old("README.md"),
      "README.md": "plain",
      "retired.md": old(""),
      "ok.md": old("retired.md"),
      "current.md": "---\ntype: Note\nsuperseded_by: a.md\n---\n",
    });
    const r = run(root, "--spec");
    expect(r.code).toBe(0);
    const w = r.warnings.filter((s) => s.includes("superseded_by")).join("\n");
    expect(w).toContain("circular superseded_by: a.md -> sub/b.md -> a.md");
    expect(w).toContain("circular superseded_by: self.md -> self.md");
    for (const path of ["missing.md", "index.md", "README.md", "current.md"]) expect(w).toContain(path);
    expect(w).not.toContain("retired.md");
  });

  test("--spec checks index sections as Markdown, not heading-like text inside a fence", () => {
    const root = workspace({
      "bad/index.md": "```\n# sample\n```\n",
      "good/index.md": "Contents\n========\n",
    });
    const r = run(root, "--spec");
    expect(r.code).toBe(1);
    expect(r.errors).toEqual(["ERROR: bad/index.md: index needs a section heading (§8)"]);
  });

  test("--spec skips symlinks and permits a missing index and unexpected optional shapes", () => {
    const root = workspace({
      "a.md": "---\ntype: Custom\nstatus: {toString: unknown}\nsources: {id: missing}\n---\n[^missing]\n",
    });
    rmSync(join(root, "kb/index.md"));
    writeFileSync(join(root, "outside.md"), "---\n- not a mapping\n---\n");
    symlinkSync("../outside.md", join(root, "kb/outside.md"));
    const r = run(root, "--spec");
    expect(r.code).toBe(0);
    expect(r.out).not.toContain("outside.md");
    expect(r.out).toContain("status");
    expect(r.out).toContain("no matching sources[].id");
  });

  test("singleton lists pass strict quality without nudging v0.2", () => {
    const root = workspace({
      "a.md":
        "---\ntype: Attested Computation\ntitle: t\ndescription: d\nruntime: sql\nparameters: {name: n, type: integer}\ntags: 'a,b'\ngenerated: {by: human:k}\nverified: {by: process:bot, at: '2026-01-01'}\nsources: {id: x, resource: https://example.org, author: human:k}\n---\n[^x]\n\n[^x]: x\n\n# Computation\n```sql\nselect 1\n```\n",
    });
    const r = run(root, "--strict");
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.code).toBe(0);
  });

  test("team and scheme actors pass strict quality in all actor fields", () => {
    const root = workspace({
      "a.md":
        "---\ntype: X\ntitle: t\ndescription: d\ngenerated: {by: team:ops}\nverified: {by: service:bot, at: '2026-01-01'}\nsources: {resource: https://example.org, author: team:ops}\n---\n",
    });
    const r = run(root, "--strict");
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.code).toBe(0);
  });

  test("version is known before first concept: root fallback only through v0.2", () => {
    const files = {
      "a/first.md": "---\ntype: X\nresource: data.csv\nstatus: deprecated\nsuperseded_by: target.md\n---\n",
      "data.csv": "data",
      "target.md": "---\ntype: Y\n---\n",
    };
    for (const version of ["0.2", "0.3"]) {
      const r = run(workspace(files, `---\nokf_version: '${version}'\n---\n# KB\n`), "--spec");
      expect(r.code).toBe(0);
      expect(r.out.includes("resource 'data.csv'")).toBe(version === "0.3");
      expect(r.out.includes("superseded_by 'target.md'")).toBe(version === "0.3");
    }
  });
});

describe("code-review follow-ups", () => {
  test("workspace-relative resource (what scaffold writes) resolves through the repo, not as a bundle miss", () => {
    const root = workspace({
      "modules/foo.md":
        "---\ntype: Module\ntitle: t\ndescription: d\ngenerated: { by: human:k }\nresource: src/foo.py\n---\nbody\n",
      "modules/bar.md":
        "---\ntype: Module\ntitle: t\ndescription: d\ngenerated: { by: human:k }\nresource: src/missing.py\nattester: { resource: ../../tools/attest.py }\nruntime: x\n---\nbody\n",
    });
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/foo.py"), "");
    mkdirSync(join(root, "tools"));
    writeFileSync(join(root, "tools/attest.py"), "");
    const r = run(root, "--strict");
    expect(r.out).not.toContain("modules/foo.md");
    expect(r.warnings.join("\n")).toContain(
      "modules/bar.md: resource 'src/missing.py' does not resolve in the bundle or the repository",
    );
    expect(r.out).not.toContain("attester.resource");
  });

  test("rooted body links with a #fragment resolve; Citations with only revision items never nag; migrated sources need no footnote", () => {
    const root = workspace({
      "modules/x.md":
        "---\ntype: X\ntitle: t\ndescription: d\ngenerated: { by: human:k }\n---\nsee [y](/modules/y.md#sec) and [z](/modules/nope.md)\n\n## Citations\n\n- Commits `abc1234`\n",
      "modules/y.md":
        "---\ntype: X\ntitle: t\ndescription: d\ngenerated: { by: human:k }\nsources:\n  - { id: doc, resource: https://x/doc }\n---\nno footnote here\n",
    });
    writeFileSync(
      join(root, "okflight.toml"),
      '[bundle]\ndir = "kb"\n[vcs]\nprovider = "none"\n[profile]\nrooted-links = "allow"\n',
    );
    const r = run(root, "--strict");
    expect(r.warnings).toEqual(["warn:  modules/x.md: dangling bundle link '/modules/nope.md'"]);
    expect(r.errors).toEqual([]);
  });
});

describe("okf validate: [bundle] link-fields", () => {
  const T = "---\ntype: Note\ntitle: t\ndescription: d\ngenerated: { by: human:x, at: 2026-01-01T00:00:00Z }\n";
  test("unresolved and ambiguous values warn; resolvable ones (any form) pass; bad types error", () => {
    const root = workspace({
      "a.md": T + "related: [b, sub/c, '[[d/dup]]', ghost, dup]\n---\n",
      "b.md": T + "related: a\n---\n",
      "sub/c.md": T + "---\n",
      "d/dup.md": T + "---\n",
      "e/dup.md": T + "---\n",
      "f.md": T + "related: { not: a list }\n---\n",
    });
    writeFileSync(
      join(root, "okflight.toml"),
      '[bundle]\ndir = "kb"\nlink-fields = ["related"]\n[vcs]\nprovider = "none"\n',
    );
    const r = run(root);
    expect(r.warnings).toContain("warn:  a.md: related 'ghost' does not resolve to a concept");
    expect(r.warnings).toContain("warn:  a.md: related 'dup' matches several concepts (d/dup, e/dup) — use a path");
    expect(r.warnings.filter((w) => /a\.md: related '(b|sub\/c|d\/dup)'/.test(w))).toEqual([]);
    expect(r.warnings.filter((w) => w.includes("b.md: related"))).toEqual([]);
    expect(r.errors).toContain("ERROR: f.md: 'related' must be a string or a list of strings (it is a link field)");
  });

  test("without link-fields configured, related: is just another key", () => {
    const root = workspace({ "a.md": T + "related: [ghost]\n---\n" });
    expect(run(root).warnings.filter((w) => w.includes("related"))).toEqual([]);
  });
});

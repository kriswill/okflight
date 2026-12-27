// Shared PURE helpers for the OKF knowledge-bundle tooling (validate/index/
// scaffold/migrate/viz): frontmatter parse/serialize, the OKF v0.3 trust/
// lifecycle/provenance readers, link extraction/resolution, bundle walking,
// slugs and ANSI. YAML source ranges are used for surgical migration edits.
import { parse } from "yaml";

import { existsSync, readdirSync, readFileSync, lstatSync, realpathSync } from "node:fs";
import { join, resolve, dirname, relative, isAbsolute, sep } from "node:path";

// The shared readers (trust tier, status, staleness, generated.at fallback) and
// the FM type live in the browser-safe viz-app/okf-fields.ts so the viewer
// derives them identically; re-exported here for the CLI modules.
export * from "./viz-app/okf-fields";
import { okfTimestamp, asVerifiedList, FOOTNOTE_DEF_RE, isPlainObject, obj, str, type FM } from "./viz-app/okf-fields";

/** The spec revision this tooling implements (SPEC.md §12). */
export const OKF_VERSION = "0.3";
/** Bundle-root `okf_version` values consumed without a best-effort warning. */
export const SUPPORTED_OKF_VERSIONS: readonly string[] = ["0.1", "0.2", OKF_VERSION];

interface ConceptDoc {
  rel: string; // path relative to bundle root, e.g. "modules/nh.md"
  abs: string;
  fm: FM | null;
  fmError: string | null;
  body: string;
  raw: string;
}

// Reserved filenames and required/recommended frontmatter fields are profile
// policy, configured via okflight.toml's [profile] section (defaults in
// config-cli.ts) — commands read them from the loaded context.

/** `abs` as a `/`-separated path relative to `root`, or null when it is `root`
 *  itself or falls outside it (including another drive on Windows). Every
 *  bundle- and repo-relative path in this tooling is `/`-separated whatever
 *  the platform, so native paths are converted here, at the boundary. */
export function relUnder(root: string, abs: string): string | null {
  const r = relative(root, abs);
  if (!r || r === ".." || r.startsWith(".." + sep) || isAbsolute(r)) return null;
  return sep === "/" ? r : r.split(sep).join("/");
}

/** The `[bundle] include` / `exclude` globs as one filter over
 *  bundle-relative paths. `doc`: is this .md part of the bundle (matches an
 *  include, or there are none, and matches no exclude). `dir`: may anything
 *  under this directory be — false only when that is certain, so a walk can
 *  skip whole trees (a repo-root bundle limited to a few directories never
 *  descends into the rest). */
export interface BundleFilter {
  doc(rel: string): boolean;
  dir(rel: string): boolean;
}

export function bundleFilter(include: readonly string[] = [], exclude: readonly string[] = []): BundleFilter {
  const inc = include.map((g) => new Bun.Glob(g));
  const exc = exclude.map((g) => new Bun.Glob(g));
  // Each include's literal leading directories: a directory off every one of
  // those paths can hold no match.
  const prefixes = include.map((g) => {
    const segs = g.split("/");
    const wild = segs.findIndex((s) => /[*?[\]{}!]/.test(s));
    return (wild === -1 ? segs.slice(0, -1) : segs.slice(0, wild)).join("/");
  });
  // `X/**` excludes everything under a directory matching X.
  const excDirs = exclude.filter((g) => g.endsWith("/**")).map((g) => new Bun.Glob(g.slice(0, -3)));
  return {
    doc: (rel) => (!inc.length || inc.some((g) => g.match(rel))) && !exc.some((g) => g.match(rel)),
    dir: (rel) =>
      !excDirs.some((g) => g.match(rel)) &&
      (!prefixes.length || prefixes.some((p) => !p || p === rel || rel.startsWith(p + "/") || p.startsWith(rel + "/"))),
  };
}

/** All .md files under root, as sorted bundle-relative paths, limited by
 *  `filter` (the `[bundle] include` / `exclude` globs) when given. */
export function walkMd(root: string, filter?: BundleFilter): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      if (entry.startsWith(".")) continue;
      const abs = join(dir, entry);
      const rel = relUnder(root, abs)!;
      const info = lstatSync(abs);
      if (info.isDirectory()) {
        if (!filter || filter.dir(rel)) walk(abs);
      } else if (info.isFile() && entry.endsWith(".md") && (!filter || filter.doc(rel))) out.push(rel);
    }
  };
  walk(root);
  return out.sort();
}

export function parseDoc(root: string, rel: string, strict = false): ConceptDoc {
  const abs = join(root, rel);
  const raw = readFileSync(abs, "utf8");
  const { fm, fmError, body } = parseFrontmatter(raw, strict);
  return { rel, abs, fm, fmError, body, raw };
}

/** Split a doc into its YAML frontmatter mapping and body. No frontmatter
 *  (file doesn't open with `---`) is fm: null with no error; an unterminated
 *  block, unparseable YAML, or a non-mapping document is fm: null WITH an
 *  fmError. Non-string scalars (numbers, booleans) come through typed;
 *  YAML timestamps are kept as the literal string they were written as. */
export function parseFrontmatter(
  raw: string,
  strict = false,
): {
  fm: FM | null;
  fmError: string | null;
  body: string;
} {
  // CRLF files (Windows editors, git autocrlf checkouts) are accepted at both
  // fences; only the YAML block is normalized, the body is returned as written.
  const open = raw.startsWith("---\n") ? 4 : raw.startsWith("---\r\n") ? 5 : 0;
  if (!open) return { fm: null, fmError: null, body: raw };
  const close = /^---(?:\r?\n|$)/gm;
  close.lastIndex = open;
  const m = close.exec(raw);
  if (!m) return { fm: null, fmError: "unterminated frontmatter block", body: raw };
  const block = raw.slice(open, m.index).replace(/\r\n/g, "\n");
  const body = raw.slice(m.index + m[0].length);
  let parsed: unknown;
  try {
    try {
      parsed = parse(block);
    } catch (error) {
      if (strict) throw error;
      const legacy = lenientScalars(block);
      if (legacy === block) throw error;
      parsed = parse(legacy);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { fm: null, fmError: `invalid YAML — ${msg.split("\n")[0]}`, body };
  }
  if (!strict && (parsed === null || parsed === undefined)) return { fm: {}, fmError: null, body };
  if (!isPlainObject(parsed)) return { fm: null, fmError: "frontmatter must be a YAML mapping", body };
  return { fm: strict ? parsed : coerceStringFields(parsed), fmError: null, body };
}

/** Hand-written v0.1 frontmatter (and most humans) write plain scalars
 *  YAML reads differently: `description: Note: see X` is a parse error,
 *  `title: Issue #42` silently drops the `#42`, `- Commits: abc` too. Before
 *  parsing, single-quote any unquoted plain scalar in a `key: value` /
 *  `- value` line that contains `: ` or ` #` or ends in `:` — the same
 *  cases yamlScalar quotes on the way out — so what was written is what is
 *  read. Block scalars, flow collections, and already-quoted values are
 *  left alone. */
export function lenientScalars(block: string): string {
  let inBlockScalar: number | null = null; // indent of an open `|`/`>` body
  return block
    .split("\n")
    .map((line) => {
      const indent = line.match(/^\s*/)![0].length;
      if (inBlockScalar !== null) {
        if (line.trim() === "" || indent > inBlockScalar) return line;
        inBlockScalar = null;
      }
      // The value starts at its first non-space, so the leading whitespace runs
      // never overlap it (no quadratic backtracking on a line that fails `$`).
      const m = /^(\s*(?:-\s+)?(?:[A-Za-z0-9_.-]+:\s+)?)(\S.*)?$/.exec(line);
      if (!m || !m[1]) return line;
      const head = m[1];
      const value = m[2] ?? "";
      if (/^[|>]/.test(value)) {
        inBlockScalar = indent;
        return line;
      }
      if (value === "" || /^['"\[{&*!%@`]/.test(value)) return line;
      if (/^#/.test(value)) return line; // a comment, not a value
      if (!(/: /.test(value) || /\s#/.test(value) || /:$/.test(value))) return line;
      return `${head}'${value.replace(/'/g, "''")}'`;
    })
    .join("\n");
}

/** The spec's string-typed keys keep their written text even when YAML
 *  would read a number, boolean, or date (`title: 2024`, `tags: [2024]`). */
function coerceStringFields(fm: FM): FM {
  for (const k of ["type", "title", "description", "resource", "timestamp", "okf_version"])
    if (
      fm[k] !== undefined &&
      fm[k] !== null &&
      typeof fm[k] !== "string" &&
      !isPlainObject(fm[k]) &&
      !Array.isArray(fm[k])
    )
      fm[k] = String(fm[k]);
  if (Array.isArray(fm.tags))
    fm.tags = fm.tags.map((t) => (typeof t === "string" || isPlainObject(t) || Array.isArray(t) ? t : String(t)));
  return fm;
}

// --- Serialization ------------------------------------------------------------
// Emits the spec's own hand-written style: bare scalars where YAML allows
// (quoted otherwise), flat string lists as flow lists, small mappings
// ({by, at}, usage_window, parameter entries) as flow mappings, lists of
// mappings (sources, verified) as block lists, other mappings as indented
// block mappings. Round-trips through parseFrontmatter.

function yamlScalar(s: string): string {
  if (
    s === "" ||
    /: |\s#|[,\[\]{}'"]/.test(s) || // mapping/comment/flow/quote indicators inside
    /:$/.test(s) ||
    /^[-?:,\[\]{}#&*!|>'"%@`]/.test(s) ||
    /^\s|\s$/.test(s) ||
    /^[+-]?(\d[\d_]*\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s) || // would parse as a number
    /^0x[0-9a-f]+$/i.test(s) ||
    /^(true|false|null|yes|no|on|off|~)$/i.test(s)
  )
    return `'${s.replace(/'/g, "''")}'`;
  // Bare ISO timestamps and `human:x` / `https://…` stay bare, as in the
  // spec's examples — parseFrontmatter revives YAML dates back to strings.
  return s;
}

function yamlValueInline(v: unknown): string {
  // Newlines can't live in a single-quoted flow scalar; JSON's double-quoted
  // form (\n escapes) is valid YAML anywhere.
  if (typeof v === "string") return v.includes("\n") ? JSON.stringify(v) : yamlScalar(v);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return `[${v.map(yamlValueInline).join(", ")}]`;
  if (isPlainObject(v))
    return `{ ${Object.entries(v)
      .map(([k, x]) => `${k}: ${yamlValueInline(x)}`)
      .join(", ")} }`;
  return yamlScalar(String(v));
}

/** A mapping is "small" (flow style) when every value is a scalar, it has at
 *  most four keys — {by, at}, {from, to}, {name, type, required} — and it
 *  names no `resource`: entries that point somewhere (sources, executor,
 *  attester) are block style, as the spec writes them. */
const isSmallMap = (v: Record<string, unknown>) =>
  Object.keys(v).length <= 4 &&
  !("resource" in v) &&
  Object.values(v).every((x) => !Array.isArray(x) && !isPlainObject(x));

function yamlLines(key: string, v: unknown, indent: string): string[] {
  // Multi-line strings keep the block form they were written in (`|` keeps
  // the final newline, `|-` drops it), one line per source line.
  if (typeof v === "string" && v.includes("\n")) {
    const keep = v.endsWith("\n");
    const text = keep ? v.slice(0, -1) : v;
    return [`${indent}${key}: ${keep ? "|" : "|-"}`, ...text.split("\n").map((l) => (l ? `${indent}  ${l}` : ""))];
  }
  if (Array.isArray(v)) {
    if (v.every((x) => !isPlainObject(x) && !Array.isArray(x))) return [`${indent}${key}: ${yamlValueInline(v)}`];
    const out = [`${indent}${key}:`];
    for (const item of v) {
      if (isPlainObject(item)) {
        if (isSmallMap(item)) out.push(`${indent}  - ${yamlValueInline(item)}`);
        else {
          const entries = Object.entries(item);
          entries.forEach(([k, x], i) => {
            const sub = yamlLines(k, x, indent + "    ");
            if (i === 0) sub[0] = `${indent}  - ${sub[0]!.slice(indent.length + 4)}`;
            out.push(...sub);
          });
        }
      } else out.push(`${indent}  - ${yamlValueInline(item)}`);
    }
    return out;
  }
  if (isPlainObject(v)) {
    if (isSmallMap(v)) return [`${indent}${key}: ${yamlValueInline(v)}`];
    const out = [`${indent}${key}:`];
    for (const [k, x] of Object.entries(v)) out.push(...yamlLines(k, x, indent + "  "));
    return out;
  }
  return [`${indent}${key}: ${yamlValueInline(v)}`];
}

export function fmToYaml(fm: FM): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(fm)) {
    if (v === undefined) continue;
    lines.push(...yamlLines(k, v, ""));
  }
  return `---\n${lines.join("\n")}\n---\n`;
}

/** OKF §5: date-only UTC or RFC 3339 date-time, shared with the viewer. */
export function isIsoDateTime(s: unknown): boolean {
  return okfTimestamp(s) !== null;
}
/** The looser shape `sources[].author` may take: any actor, or a
 *  `<kind>:<id>` tag such as the spec's own `team:ga4-docs`. */
export const AUTHOR_RE = /^(human:\S+|process:\S+|[^\s:/]+\/\S+|[^\s:/]+:\S+)$/;

export type PathKind = "url" | "rooted" | "relative" | "descriptor";

/** Classify a path-valued field (§6.2). A scope descriptor ("all queries in
 *  project X") is prose: it contains whitespace, or has neither a slash nor a
 *  file extension. */
export function pathKind(s: string): PathKind {
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return "url";
  if (/\s/.test(s)) return "descriptor";
  if (s.startsWith("/")) return "rooted";
  if (s.includes("/") || /\.[A-Za-z0-9]{1,6}$/.test(s) || s.startsWith(".")) return "relative";
  return "descriptor";
}

/** Resolve a path-valued field to a bundle-relative path: `/`-rooted values
 *  are bundle-relative (§6.1), relative ones doc-relative. Null: escapes the
 *  bundle (or is a URL/descriptor). */
export function resolvePathField(root: string, docRel: string, value: string): string | null {
  if (pathKind(value) === "descriptor" && /\s/.test(value)) return null;
  return resolveLink(root, docRel, value);
}

/** resolvePathField, then — when the doc-relative reading names nothing on
 *  disk — the same value read from the bundle root, which is how the spec's
 *  own examples write `references/…` from inside `computations/` (Appendix
 *  A). Returns the bundle-relative path that exists, else the doc-relative
 *  candidate (or null if none). */
export function resolvePathFieldLenient(
  root: string,
  docRel: string,
  value: string,
  version?: string | null,
): { rel: string | null; exists: boolean } {
  const rel = resolvePathField(root, docRel, value);
  if (rel !== null && existsSync(join(root, rel))) return { rel, exists: true };
  if (rel !== null && (!version || version === "0.1" || version === "0.2") && !value.startsWith("/")) {
    const fromRoot = resolvePathField(root, "index.md", value);
    if (fromRoot !== null && existsSync(join(root, fromRoot))) return { rel: fromRoot, exists: true };
  }
  return { rel, exists: false };
}

// --- Body conventions: footnotes (§5.1) and the legacy Citations list (§13.1) --

/** Lines of a markdown body with fenced code blocks blanked (kept as empty
 *  strings so line indices survive). */
export function proseLines(body: string, migration = false): string[] {
  return scanProse(body, migration ? "migration" : "links").lines;
}

function scanProse(body: string, mode: "links" | "migration" | "index") {
  let fence = "";
  const lines = body.split("\n").map((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.replace(/\r$/, ""));
    if (fence) {
      if (marker && marker[1]!.startsWith(fence) && !marker[2]!.trim()) fence = "";
      return "";
    }
    // A backtick fence cannot contain another backtick in its info string.
    // Keep the existing link and migration scans independent of index parsing.
    if (marker && !(mode === "index" && marker[1]!.startsWith("`") && marker[2]!.includes("`"))) {
      fence = marker[1]!;
      return "";
    }
    return mode === "migration" && /^(?: {4}|\t)/.test(line) ? "" : line;
  });
  return { lines, fence };
}

/** The text of a markdown list item (`- text`, `* text`, `+ text`), trimmed;
 *  null when the line is not one. */
export function listItemText(line: string): string | null {
  const m = /^\s*[-*+]\s+(\S.*)/.exec(line);
  return m ? m[1]!.trimEnd() : null;
}

/** Strip trailing whitespace and `:`/dash separators, the glue between a
 *  citation's prose and its link. A loop, not `/[...]+$/`, which backtracks
 *  quadratically when the string does not end in a separator. */
const SEP_RE = /[\s:—–-]/;
function trimSepEnd(s: string): string {
  let end = s.length;
  while (end > 0 && SEP_RE.test(s[end - 1]!)) end--;
  return s.slice(0, end);
}

/** Footnote labels referenced in prose (`…[^ga4-schema]`), in order, deduped. */
export function extractFootnoteRefs(body: string): string[] {
  const out: string[] = [];
  for (const line of proseLines(body)) {
    if (FOOTNOTE_DEF_RE.test(line)) continue; // a definition, not a use
    // Code spans are literal text — the viewer skips them too (markdown.ts footnoteMarks).
    for (const m of line.replace(/`[^`]*`/g, "").matchAll(/\[\^([^\]\s]+)\]/g))
      if (!out.includes(m[1]!)) out.push(m[1]!);
  }
  return out;
}

/** Footnote definitions (`[^id]: text`) as label -> text. */
export function extractFootnoteDefs(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of proseLines(body)) {
    const m = FOOTNOTE_DEF_RE.exec(line);
    if (m) out[m[1]!] = m[2]!.trim();
  }
  return out;
}

export interface CitationItem {
  /** Link target or bare URL; null for a non-link item (prose, revision hashes). */
  resource: string | null;
  /** Link text, or the whole item for non-links. */
  title: string;
  raw: string;
}

/** The v0.1 body `# Citations` (any heading level) list. Null: no such
 *  section. `range` is the [start, end) line span of the whole section
 *  (heading through the last item), for removal by migrate. */
export function extractCitationsSection(body: string): { items: CitationItem[]; range: [number, number] } | null {
  const lines = body.split("\n");
  const prose = proseLines(body, true);
  const start = prose.findIndex((l) => /^#{1,6}\s+Citations\s*$/i.test(l));
  if (start === -1) return null;
  let end = start + 1;
  while (end < lines.length && !/^#{1,6}\s/.test(prose[end]!)) end++;
  const items: CitationItem[] = [];
  for (let i = start + 1; i < end; i++) {
    const raw = listItemText(prose[i]!);
    if (raw === null) continue;
    // The first markdown link or bare URL anywhere in the item is the source;
    // prose before it ("Manual: ", "Upstream server — ") joins the link text
    // as the title, and a trailing gloss is dropped (it lives on in the id).
    // Unanchored: the engine's scan finds the first link, and the prose before
    // it is the prefix by index (a lazy `^(.*?)` ahead of it backtracks
    // quadratically on bracket-heavy items). No part of a candidate may cross
    // a `[`, so each start position's attempt ends at the next one and the
    // whole scan stays linear.
    const link = /\[([^[\]]*)\]\(([^[)\s]+)(?:\s+"[^"[]*")?\)/.exec(raw);
    const url = /^(?:<(https?:\/\/[^>\s]+)>|(https?:\/\/\S+))$/.exec(raw);
    if (url) {
      const resource = url[1] ?? url[2]!;
      items.push({ resource, title: resource, raw });
      continue;
    }
    const bare = link ? null : /<?(https?:\/\/[^\s>)]+)>?/.exec(raw);
    const label = (prefix: string, text: string) => {
      const pre = trimSepEnd(prefix).trim();
      const body = text.replace(/`/g, "").trim();
      return pre && body ? `${pre}: ${body}` : pre || body;
    };
    if (link) items.push({ resource: link[2]!, title: label(raw.slice(0, link.index), link[1]!) || link[2]!, raw });
    else if (bare) {
      const after = raw
        .slice(bare.index + bare[0].length)
        .replace(/^[\s:—–-]+/, "")
        .trim();
      items.push({ resource: bare[1]!, title: label(raw.slice(0, bare.index), "") || after || bare[1]!, raw });
    } else items.push({ resource: null, title: raw, raw });
  }
  // Trim trailing blank lines out of the range so removal leaves one separator.
  while (end > start + 1 && lines[end - 1]!.trim() === "") end--;
  return { items, range: [start, end] };
}

/** Stable footnote/source id from a title or URL: lowercase, dashed. */
export function sourceId(titleOrUrl: string): string {
  let s = titleOrUrl;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      const u = new URL(s);
      s = u.hostname.replace(/^www\./, "") + u.pathname;
    }
  } catch {
    /* not a URL */
  }
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-") // every non-alnum run is now exactly one dash
      .replace(/^-|-$/g, "")
      .replace(/^(.{1,48})(?:-.*)?$/s, "$1") // cut at a word boundary
      .replace(/-$/, "") || "source"
  );
}

/** Markdown link targets in body order (skips images and fenced code blocks). */
export function extractLinks(body: string): string[] {
  const out: string[] = [];
  Bun.markdown.render(body.replace(/^ {0,3}\[\^[^\]\n]+\]:/gm, ""), {
    link(text, { href }) {
      if (href) out.push(href);
      return text;
    },
  });
  return out;
}

export function isExternal(target: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#");
}

/** The values of a frontmatter link field (`[bundle] link-fields`, e.g.
 *  `related:`), as written: a scalar or a list of strings, with an Obsidian
 *  `[[x]]` / `[[x|alias]]` wrapper and any `#fragment` removed. Non-string
 *  items are skipped (validate reports the field's type separately). */
export function linkFieldValues(fm: FM | null, field: string): string[] {
  const v = fm?.[field];
  const items = Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
  return items
    .filter((x): x is string => typeof x === "string")
    .map((x) =>
      x
        .trim()
        .replace(/^\[\[([^|]*)(?:\|.*)?\]\]$/, "$1")
        .split("#")[0]!
        .trim(),
    )
    .filter(Boolean);
}

/** Concept ids grouped by basename, for resolving bare link-field names. */
export function idsByBasename(ids: Iterable<string>): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const id of ids) {
    const b = id.slice(id.lastIndexOf("/") + 1);
    m.set(b, [...(m.get(b) ?? []), id]);
  }
  return m;
}

/** Resolve one link-field value to a concept id: an exact bundle-relative id
 *  (leading `/` and `.md` optional), then a path relative to the doc, then —
 *  for a bare name — the one concept with that basename (Obsidian's rule for
 *  bare links). A bare name several concepts share resolves to nothing and
 *  lists them in `ambiguous`, rather than guessing. */
export function resolveConceptRef(
  value: string,
  docRel: string,
  ids: ReadonlySet<string>,
  byBase: ReadonlyMap<string, string[]>,
): { id: string | null; ambiguous?: string[] } {
  if (isExternal(value)) return { id: null };
  const v = value.replace(/\.md$/, "");
  const rooted = v.replace(/^\/+/, "");
  if (ids.has(rooted)) return { id: rooted };
  if (!v.startsWith("/")) {
    const dir = docRel.includes("/") ? docRel.slice(0, docRel.lastIndexOf("/")) : "";
    const rel = posixNormalize(dir ? `${dir}/${v}` : v);
    if (rel !== null && ids.has(rel)) return { id: rel };
  }
  if (v.includes("/")) return { id: null };
  const hits = byBase.get(v) ?? [];
  if (hits.length === 1) return { id: hits[0]! };
  return hits.length ? { id: null, ambiguous: [...hits].sort() } : { id: null };
}

/** Collapse ./ and ../ in a /-separated relative path; null if it climbs out. */
function posixNormalize(p: string): string | null {
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join("/");
}

/** Only repository validation accepts dotfiles. Bundle links and viewer attachments exclude them. */
export function resolveLink(
  root: string,
  docRel: string,
  target: string,
  scope: "bundle" | "repository" = "bundle",
): string | null {
  if (isExternal(target) || target.startsWith("//")) return null;
  let clean: string;
  try {
    clean = decodeURIComponent(target.split(/[?#]/, 1)[0]!);
  } catch {
    return null;
  }
  if (!clean || /[\\\0]/.test(clean)) return null;
  const abs = target.startsWith("/") ? resolve(root, clean.slice(1)) : resolve(root, dirname(docRel), clean);
  const rel = relUnder(root, abs);
  if (!rel || (scope === "bundle" && rel.split("/").some((s) => s.startsWith(".")))) return null;
  if (existsSync(abs) && !relUnder(realpathSync(root), realpathSync(abs))) return null;
  return rel;
}

/** The writer needs the original Markdown, not the abbreviated text used
 * by parent listings and cards. Locate boundaries on the fence-aware view
 * but copy the passage from the source, including indentation and CRLF. */
export function indexIntroduction(body: string) {
  const source = body.split("\n");
  const { lines, fence } = scanProse(body, "index");
  let start = 0;
  while (start < source.length && !source[start]!.trim()) start++;
  if (/^ {0,3}#[ \t]/.test(lines[start] ?? "")) start++;
  while (start < source.length && !source[start]!.trim()) start++;
  let end = start;
  while (end < lines.length && !/^ {0,3}#{1,6}[ \t]/.test(lines[end]!)) end++;
  // The flat fence scanner does not parse list containers. An indented
  // heading in such an example may be code, not the end of the passage.
  const listFence = lines.slice(start, end).some((line) => {
    const text = line.trimStart();
    const item = text.replace(/^(?:(?:[-+*]|[0-9]{1,9}[.)])[ \t]+)+/, "");
    if (item === text) return false;
    return item.startsWith("~~~") || (item.startsWith("```") && !item.replace(/^`+/, "").includes("`"));
  });
  const rewriteError = listFence
    ? "list-prefixed code fence"
    : end === lines.length && fence
      ? "unclosed code fence"
      : null;
  while (end > start && !source[end - 1]!.trim()) end--;
  const passage = source.slice(start, end).join("\n").replace(/\r$/, "");
  // Indentation starts code only outside a running paragraph.
  const words: string[] = [];
  let inParagraph = false;
  for (const line of lines.slice(start, end)) {
    if (!inParagraph && /^(?: {4}|\t)/.test(line)) continue;
    const text = line.trim();
    inParagraph = !!text;
    if (text) words.push(text);
  }
  const prose = words.join(" ");
  const stop = prose.search(/\.\s/);
  return { passage, summary: stop < 0 ? prose : prose.slice(0, stop + 1), rewriteError };
}

/** First ATX `# heading` text in a markdown body, skipping fenced code
 *  (null: none) — the display-title fallback for index docs, which rarely
 *  carry frontmatter. */
export function firstHeading(body: string): string | null {
  let inFence = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^#\s+(\S.*)/.exec(line);
    if (m) return m[1]!.trimEnd();
  }
  return null;
}

export function titleFromSlug(slug: string): string {
  return slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function nowISO(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00");
}

// ANSI colors, gated on TTY and NO_COLOR so piped/captured output stays plain.
const tty = process.stdout.isTTY === true && !process.env.NO_COLOR;
const paint = (open: string) => (s: string) => (tty ? `\x1b[${open}m${s}\x1b[0m` : s);
export const c = {
  bold: paint("1"),
  dim: paint("2"),
  red: paint("31"),
  green: paint("32"),
  yellow: paint("33"),
  cyan: paint("36"),
};

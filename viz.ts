// Render the OKF bundle as a self-contained interactive 3D graph
// (<bundle>/viz.html, gitignored — regenerate any time), in the style of
// codebase-memory-mcp's graph-ui: Three.js instanced glow spheres + bloom,
// additive edge lines, orbit camera. The force layout runs HERE at generation
// time (layout3d.ts) so the viewer renders frozen positions — nothing ever
// simulates or jiggles at runtime. The viewer app (viz-app/) is bundled by
// Bun.build with three + postprocessing and inlined, so the output is still
// one offline file:// page. Repo-specific strings/settings come from an
// optional ./okflight.toml at the repo root (config-cli.ts); absent -> generic.

import { existsSync, lstatSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { extname, join, posix } from "node:path";
import { loadContext } from "./config-cli";
import {
  extractLinks,
  firstHeading,
  idsByBasename,
  indexBlurb,
  isExternal,
  linkFieldValues,
  nowISO,
  parseDoc,
  pathFieldValues,
  relUnder,
  resolveConceptRef,
  resolveLink,
  resolvePathFieldLenient,
  STATUSES,
  statusOf,
  str,
  titleFromSlug,
  TRUST_TIERS,
  trustTier,
  bundleFilter,
  walkMd,
} from "./lib";
import { layout3d } from "./layout3d";
import { collectLicenses, generatorInfo, OPTIONAL_DEPS, packageDir } from "./licenses";
import { displayName } from "./viz-app/config";
import {
  classifyRootLink,
  parsePackagePlatforms,
  repoNameFromUrl,
  type BuildStats,
  type DepLicense,
  type RootDoc,
  type RootLink,
} from "./viz-app/data";
import { esc } from "./viz-app/markdown";
import { THEMES } from "./viz-app/themes";

const argv = process.argv.slice(2);

// --check: typecheck the viewer app instead of building. `bun check` checks the
// TypeScript (tsc's errors, on every core), but it doesn't read .svelte files,
// so svelte-check follows for the components, through the `typescript`
// package's JS API. svelte-check only runs once `bun check` is clean, so a
// .ts error isn't reported twice. Both run on the bun running okf.
if (argv.includes("--check")) {
  if (!Bun.semver.satisfies(Bun.version, ">=1.4.3")) {
    console.error(`okf viz --check: needs bun >= 1.4.3 for \`bun check\` (this is bun ${Bun.version}).`);
    process.exit(1);
  }
  const run = (cmd: string[]) =>
    Bun.spawnSync(cmd, { cwd: import.meta.dir, stdout: "inherit", stderr: "inherit" }).exitCode ?? 1;
  // --no-script: run the checker itself even if a "check" script is ever added.
  const ts = run([process.execPath, "check", "--no-script", "-p", "./tsconfig.json"]);
  if (ts !== 0) process.exit(ts);
  process.exit(run([process.execPath, "x", "svelte-check", "--tsconfig", "./tsconfig.json"]));
}

// Build-phase timings, printed with the summary on every run.
const phases: [string, number][] = [];
let phaseT0 = performance.now();
const lap = (name: string) => {
  phases.push([name, performance.now() - phaseT0]);
  phaseT0 = performance.now();
};

// Config comes from the shared loader (config-cli.ts): optional repo-root
// TOML, normalized strictly — a malformed or misspelled config fails the
// build rather than silently rendering wrong. Absent file -> generic
// defaults (no facet filters, alphabetical types, flat legend).
const { root: repo, bundle, cfg: okfCfg, vcs } = loadContext();
const cfg = okfCfg.viz;
const inBundle = bundleFilter(cfg.bundle.include, cfg.bundle.exclude);
// --math: one-off override of display.math — KaTeX in, whatever the TOML says.
if (argv.includes("--math")) cfg.display.math = true;
const math = cfg.display.math;
const reserved = new Set(["index.md", "log.md", ...okfCfg.profile.reservedFiles]);
// Guard index reads and asset embeds (including tracked directory children),
// not just graph nodes. Don't descend into linked directories during discovery.
const realBundle = realpathSync(bundle);
function localFile(abs: string): boolean {
  const lexical = relUnder(bundle, abs);
  if (!lexical || lexical.split("/").some((part) => part.startsWith("."))) return false;
  try {
    const rel = relUnder(realBundle, realpathSync(abs));
    return !!rel && !rel.split("/").some((part) => part.startsWith("."));
  } catch {
    return false;
  }
}
const docs = walkMd(bundle, {
  dir: (rel) => inBundle.dir(rel) && !lstatSync(join(bundle, rel)).isSymbolicLink(),
  doc: (rel) => inBundle.doc(rel) && localFile(join(bundle, rel)),
});
const indexPath = join(bundle, "index.md");
const rootDoc = localFile(indexPath) && statSync(indexPath).isFile() ? parseDoc(bundle, "index.md") : null;
const version = str(rootDoc?.fm, "okf_version");
/** Last-modified date (YYYY-MM-DD) for embedded file/dir panels. */
const isoDate = (rel: string) => (vcs.lastModified(rel) ?? nowISO()).slice(0, 10);

interface Node {
  id: string;
  type: string;
  title: string;
  desc: string;
  fm: Record<string, unknown>;
  paths: Record<string, string>;
  body: string;
  x?: number;
  y?: number;
  z?: number;
}

const nodes: Node[] = [];
const edges: { s: string; t: string }[] = [];
const ids = new Set<string>();

for (const rel of docs) {
  if (reserved.has(rel.split("/").pop()!)) continue;
  const doc = parseDoc(bundle, rel);
  const type = str(doc.fm, "type");
  if (!type?.trim()) continue;
  const id = rel.replace(/\.md$/, "");
  ids.add(id);
  nodes.push({
    id,
    type,
    paths: Object.create(null),
    title: str(doc.fm, "title") ?? id,
    desc: str(doc.fm, "description") ?? "",
    fm: doc.fm ?? {},
    body: doc.body,
  });
}
for (const n of nodes) {
  for (const target of extractLinks(n.body)) {
    if (isExternal(target)) continue;
    const resolved = resolveLink(bundle, n.id + ".md", target);
    if (!resolved || !resolved.endsWith(".md")) continue;
    const t = resolved.replace(/\.md$/, "");
    if (ids.has(t) && t !== n.id) edges.push({ s: n.id, t });
  }
}
// Frontmatter link fields ([bundle] link-fields, e.g. related:) are edges too.
if (cfg.bundle.linkFields.length) {
  const byBase = idsByBasename(ids);
  for (const n of nodes)
    for (const field of cfg.bundle.linkFields)
      for (const v of linkFieldValues(n.fm, field)) {
        const t = resolveConceptRef(v, n.id + ".md", ids, byBase).id;
        if (t && t !== n.id) edges.push({ s: n.id, t });
      }
}

// --- Root + sub-bundle card sources ------------------------------------------
// index.md files are reserved (never nodes), but the cards view renders them:
// the bundle-root index becomes the no-selection root card (RawData.root) and
// every sub-bundle's index becomes its dir card's identity/focus target
// (RawData.bundles, keyed by dir path).
const indexLinks = (body: string, rel: string): RootLink[] => {
  const links: RootLink[] = [];
  const linkSeen = new Set<string>();
  for (const target of extractLinks(body)) {
    if (isExternal(target)) continue;
    const resolved = resolveLink(bundle, rel, target);
    if (!resolved || !resolved.endsWith(".md")) continue;
    const l = classifyRootLink(resolved, ids);
    const k = l && (l.kind === "concept" ? `c:${l.id}` : `d:${l.path}`);
    if (!l || linkSeen.has(k!)) continue;
    linkSeen.add(k!);
    links.push(l);
  }
  return links;
};

// Descriptions come from the index's hand-written blurb (the only prose
// `okf index` preserves on sub-bundles), first sentence — the same string
// parent listings display for the directory.
const firstSentence = (s: string) =>
  s
    .split(/(?<=\.)\s/)[0]!
    .replace(/\n/g, " ")
    .trim();

let root: RootDoc | null = null;
if (rootDoc) {
  const doc = rootDoc;
  root = {
    title: str(doc.fm, "title") || "",
    desc: str(doc.fm, "description") || firstSentence(indexBlurb(doc.body)),
    license: str(doc.fm, "license") || undefined,
    body: doc.body,
    links: indexLinks(doc.body, "index.md"),
  };
}

const bundles: Record<string, RootDoc> = {};
for (const rel of docs) {
  if (!rel.endsWith("/index.md")) continue;
  const doc = parseDoc(bundle, rel);
  const path = rel.slice(0, -"/index.md".length);
  const base = path.split("/").pop()!;
  // `okf index` regenerates the H1 as the bare dir name and drops sub-bundle
  // frontmatter, so an H1 only counts as a title when it says something the
  // slug doesn't; otherwise prettify the slug.
  const h1 = firstHeading(doc.body);
  bundles[path] = {
    title: str(doc.fm, "title") ?? (h1 && h1 !== base ? h1 : titleFromSlug(base)),
    desc: str(doc.fm, "description") ?? firstSentence(indexBlurb(doc.body)),
    body: doc.body,
    // A self-link would render a dir card pointing at its own focus — drop it.
    links: indexLinks(doc.body, rel).filter((l) => !(l.kind === "dir" && l.path === path)),
  };
}
lap("graph");

// --- Embed referenced source files, highlighted at generation time ----------
// The viewer is a self-contained file:// page (no fetch), so every bundle file a
// concept references is bundled in, pre-highlighted by a small lexer. Not
// tree-sitter — token-level only — but zero runtime deps and offline.

/** Escape text, wrapping any https?:// URLs in it as external links. */
function linkifyUrls(s: string): string {
  let out = "";
  let last = 0;
  for (const m of s.matchAll(/https?:\/\/[^\s"'`<>]+/g)) {
    let url = m[0];
    const trail = url.match(/[.,;:!?)\]}]+$/);
    if (trail) url = url.slice(0, -trail[0].length);
    out += esc(s.slice(last, m.index!));
    out += `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>`;
    last = m.index! + url.length;
  }
  return out + esc(s.slice(last));
}

const LANG_BY_EXT: Record<string, string> = {
  ".nix": "nix",
  ".ts": "ts",
  ".js": "ts",
  ".mjs": "ts",
  ".sh": "shell",
  ".zsh": "shell",
  ".bash": "shell",
  ".md": "markdown",
  ".toml": "toml",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".json": "json",
  ".lua": "lua",
  ".conf": "conf",
};

const KEYWORDS: Record<string, string> = {
  nix: "let in if then else with inherit rec assert import or true false null",
  ts: "const let var function return if else for while of in new import export from await async type interface class extends throw try catch switch case default break continue true false null undefined",
  shell:
    "if then else elif fi for while until do done case esac function local exec exit return set trap source alias export readonly echo shift",
  lua: "local function end if then else elseif for while do return require true false nil",
  toml: "true false",
  yaml: "true false null",
  json: "true false null",
};

function highlight(src: string, lang: string): string {
  const kw = new Set((KEYWORDS[lang] ?? "").split(" ").filter(Boolean));
  const NEVER = "(?!x)x";
  const comment =
    lang === "ts"
      ? "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/"
      : lang === "lua"
        ? "--\\[\\[[\\s\\S]*?\\]\\]|--[^\\n]*"
        : lang === "nix"
          ? "#[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/"
          : ["shell", "toml", "yaml", "conf"].includes(lang)
            ? "#[^\\n]*"
            : NEVER;
  const str =
    lang === "nix"
      ? `''(?:[^']|'[^'])*''|"(?:\\\\.|[^"\\\\])*"`
      : lang === "markdown" || lang === "text"
        ? NEVER
        : "`(?:\\\\.|[^`\\\\])*`|\"(?:\\\\.|[^\"\\\\\\n])*\"|'(?:\\\\.|[^'\\\\\\n])*'";
  const master = new RegExp(
    `(${comment})|(${str})|(\\b\\d[\\d._]*\\b)|(https?:\\/\\/[^\\s"'\`<>]+)|([A-Za-z_][\\w'-]*)`,
    "g",
  );
  let out = "";
  let last = 0;
  for (const m of src.matchAll(master)) {
    out += esc(src.slice(last, m.index!));
    const tok = m[0];
    if (m[1]) out += `<span class="tok-c">${linkifyUrls(tok)}</span>`;
    else if (m[2]) out += `<span class="tok-s">${linkifyUrls(tok)}</span>`;
    else if (m[3]) out += `<span class="tok-n">${esc(tok)}</span>`;
    else if (m[4]) out += linkifyUrls(tok);
    else out += kw.has(tok) ? `<span class="tok-k">${esc(tok)}</span>` : esc(tok);
    last = m.index! + tok.length;
  }
  return out + esc(src.slice(last));
}

interface Embedded {
  html: string;
  lang: string;
  lines: number;
  size: number;
  date: string;
  refs: string[];
  md?: string;
}
const files: Record<string, Embedded> = {};

function addFile(rel: string, ref: string) {
  const existing = files[rel];
  if (existing) {
    if (!existing.refs.includes(ref)) existing.refs.push(ref);
    return;
  }
  if (rel.split("/").includes("..")) return;
  const abs = join(repo, rel);
  if (!localFile(abs) || !statSync(abs).isFile()) return;
  const size = statSync(abs).size;
  if (size > cfg.embed.maxBytes) return;
  const text = readFileSync(abs, "utf8");
  if (text.includes("\u0000")) return;
  const lang = LANG_BY_EXT[extname(rel)] ?? "text";
  files[rel] = {
    // Markdown ships raw and is rendered by the viewer; everything else is
    // pre-highlighted into a source view here.
    html: lang === "markdown" ? "" : highlight(text, lang),
    ...(lang === "markdown" ? { md: text } : {}),
    lang,
    lines: text.split("\n").length,
    size,
    date: isoDate(rel),
    refs: [ref],
  };
}

// Referenced *directories* (sub-flakes, stow packages, plugin spec trees) get
// a browsable listing: the dir's git-tracked children are recorded and every
// descendant file is embedded via addFile (same size/binary caps).
interface EmbeddedDir {
  files: string[];
  dirs: string[];
  date: string;
  refs: string[];
}
const dirs: Record<string, EmbeddedDir> = {};

const childFiles = new Map<string, string[]>();
const childDirs = new Map<string, Set<string>>();
for (const f of vcs.trackedFiles()) {
  const rel = relUnder(bundle, join(repo, f));
  if (!rel || rel.split("/").some((part) => part.startsWith("."))) continue;
  const parts = f.split("/");
  for (let i = 0; i < parts.length - 1; i++) {
    const dir = parts.slice(0, i + 1).join("/");
    if (i + 2 === parts.length) {
      if (!childFiles.has(dir)) childFiles.set(dir, []);
      childFiles.get(dir)!.push(f);
    } else {
      if (!childDirs.has(dir)) childDirs.set(dir, new Set());
      childDirs.get(dir)!.add(parts.slice(0, i + 2).join("/"));
    }
  }
}

function addDir(rel: string, ref: string) {
  const existing = dirs[rel];
  if (existing) {
    if (!existing.refs.includes(ref)) existing.refs.push(ref);
    return;
  }
  const fs = (childFiles.get(rel) ?? []).slice().sort();
  const ds = [...(childDirs.get(rel) ?? [])].sort();
  if (!fs.length && !ds.length) return; // not a tracked directory
  dirs[rel] = { files: fs, dirs: ds, date: isoDate(rel), refs: [ref] };
  for (const f of fs) addFile(f, ref);
  for (const d of ds) addDir(d, ref);
}

/** Resource / link target that may be a file or a tracked directory. */
function addRepoPath(rel: string, ref: string) {
  rel = rel.replace(/\/$/, "");
  if (childFiles.has(rel) || childDirs.has(rel)) addDir(rel, ref);
  else addFile(rel, ref);
}

for (const n of nodes) {
  // Resolve once on disk. The panel and footnotes use exactly these choices,
  // including when a missing relative path must NOT fall back to the root.
  const values = pathFieldValues(n.fm);
  const resource = str(n.fm, "resource");
  if (resource) values.push(resource);
  for (const value of new Set(values)) {
    const { rel, exists } = resolvePathFieldLenient(bundle, n.id + ".md", value, version);
    if (!exists || !rel || !localFile(join(bundle, rel))) continue;
    n.paths[value] = rel;
    const t = rel.endsWith(".md") ? rel.slice(0, -3) : null;
    if (t && ids.has(t)) {
      if (t !== n.id) edges.push({ s: n.id, t });
    } else addRepoPath(posix.join(cfg.bundle.dir, rel), n.id);
  }
  // Bare repo-path mentions are only embeddable inside the bundle (addFile).
  for (const m of n.body.matchAll(/(?:^|[\s(`])((?:\.\/)?(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,6})/g)) {
    addFile(m[1].replace(/^\.\//, ""), n.id);
  }
}
const seen = new Set<string>();
const dedupedEdges = edges.filter((e) => {
  const k = `${e.s}\0${e.t}`;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
});
// --- Revision-citation outbound links ----------------------------------------
// Provider-defined citation spans (git: `abc1234` code spans, the profile's
// convention) become outbound forge links via vcs.commit-url-template. Every
// candidate is verified against the local workspace, so doc examples and
// other repos' revs stay plain code; verified citations link by full id
// (stable even if the abbreviation later becomes ambiguous).
const hashCandidates = new Set<string>();
if (vcs.revisionPattern) {
  for (const n of nodes) for (const m of n.body.matchAll(vcs.revisionPattern)) hashCandidates.add(m[1]);
  for (const f of Object.values(files))
    if (f.md) for (const m of f.md.matchAll(vcs.revisionPattern)) hashCandidates.add(m[1]);
}
const repoUrl = cfg.vcs.url ?? vcs.remoteUrl();
const commits = repoUrl ? vcs.resolveRevisions([...hashCandidates]) : {};
// The template pre-substituted with the resolved URL; the viewer only fills
// {hash}. Null: no URL -> citations render as plain code.
const commitUrl = repoUrl ? cfg.vcs.commitUrlTemplate.split("{url}").join(repoUrl) : null;
// Facet classifiers: for each facet with a classify source, build its
// name -> value map. "nix-optional-attrs" parses the configured file's
// `optionalAttrs` guard blocks (missing file -> {} -> every concept of that
// facet's classify.types falls through unresolved); "command" runs the
// configured argv at the workspace root and must print a JSON object of
// string values — any failure or out-of-range value fails the build
// (strict-config philosophy: silent misclassification is worse).
const facetMaps: Record<string, Record<string, string>> = {};
for (const f of cfg.facets) {
  const cl = f.classify;
  if (!cl) continue;
  if (cl.provider === "nix-optional-attrs") {
    const file = join(repo, cl.file);
    facetMaps[f.name] = existsSync(file) ? parsePackagePlatforms(readFileSync(file, "utf8"), cl.guards) : {};
    continue;
  }
  const r = Bun.spawnSync({ cmd: cl.command, cwd: repo, stdout: "pipe", stderr: "inherit" });
  if (r.exitCode !== 0) {
    console.error(`viz: facet.${f.name}.classify command failed (exit ${r.exitCode}): ${cl.command.join(" ")}`);
    process.exit(1);
  }
  let map: unknown;
  try {
    map = JSON.parse(r.stdout.toString());
  } catch {
    console.error(`viz: facet.${f.name}.classify command did not print valid JSON: ${cl.command.join(" ")}`);
    process.exit(1);
  }
  if (
    typeof map !== "object" ||
    map === null ||
    Array.isArray(map) ||
    Object.values(map).some((v) => typeof v !== "string")
  ) {
    console.error(`viz: facet.${f.name}.classify command must print a JSON object of string values`);
    process.exit(1);
  }
  const m = map as Record<string, string>;
  if (f.values.length)
    for (const [k, v] of Object.entries(m))
      if (!f.values.includes(v)) {
        console.error(`viz: facet.${f.name}.classify: "${k}" = "${v}" is not in facet.${f.name}.values`);
        process.exit(1);
      }
  facetMaps[f.name] = m;
}
// A concept explicitly frontmatter-tagged with a value outside its facet's
// declared `values` is unresolved (data.ts's facetValueOf), not a silent
// typo — warn at build time (buildModel runs app-side and never warns).
for (const f of cfg.facets) {
  if (!f.frontmatter || !f.values.length) continue;
  for (const n of nodes) {
    const v = n.fm[f.frontmatter];
    if (typeof v === "string" && !f.values.includes(v))
      console.warn(
        `viz: warning: ${n.id}: facet.${f.name}.frontmatter "${f.frontmatter}" = "${v}" is not in facet.${f.name}.values — unresolved`,
      );
  }
}
// Built-in OKF v0.2 lenses (§5.3, §5.4): a `status` facet when any concept
// leaves the stable default, and a `trust` facet when any concept carries
// `verified`. Every concept resolves (absence has spec meaning), so they ride
// the facet `ids` map. A workspace facet of the same name wins untouched.
const builtinFacet = (
  name: string,
  values: readonly string[],
  valueOf: (fm: Record<string, unknown>) => string,
  dflt: string,
) => {
  if (cfg.facets.some((f) => f.name === name)) return;
  const ids: Record<string, string> = {};
  for (const n of nodes) ids[n.id] = valueOf(n.fm);
  if (!Object.values(ids).some((v) => v !== dflt)) return;
  // Include the shared reader's unknown sentinel, never untrusted raw statuses.
  const options = [...new Set([...values, ...Object.values(ids)])];
  cfg.facets.push({ name, values: options, types: {}, ids, frontmatter: null, classify: null });
};
builtinFacet("status", STATUSES, statusOf, "stable");
builtinFacet("trust", TRUST_TIERS, trustTier, "unverified");
lap("sources");

// --- Frozen 3D layout ---------------------------------------------------------
const positions = layout3d(
  nodes.map((n) => n.id),
  dedupedEdges,
);
for (const n of nodes) Object.assign(n, positions.get(n.id));
lap("layout");

// --- Bundle the viewer app (Svelte 5 via viz-app/svelte-plugin.ts) ---------------
// Missing-deps check via actual resolution, not a node_modules path probe:
// an npm/bunx install lays the deps flat in the CONSUMER'S node_modules (a
// parent of this file), where they resolve fine — a beside-viz.ts existence
// check would trigger a spurious nested `bun install` of the full dev tree.
// Only a genuinely fresh checkout (nothing resolvable) self-heals here.
const unresolvable = ["svelte"].some((dep) => {
  try {
    Bun.resolveSync(dep, import.meta.dir);
    return false;
  } catch {
    return true;
  }
});
if (unresolvable) {
  console.log("viz: installing viewer dependencies (bun install)…");
  const r = Bun.spawnSync(["bun", "install"], { cwd: import.meta.dir, stdout: "inherit", stderr: "inherit" });
  if (r.exitCode !== 0) process.exit(r.exitCode ?? 1);
}
// Imported lazily so a fresh clone reaches the install step above first
// (the plugin pulls in svelte/compiler).
const { sveltePlugin } = await import("./viz-app/svelte-plugin");
const build = await Bun.build({
  entrypoints: [join(import.meta.dir, "viz-app", "main.ts")],
  target: "browser",
  format: "esm",
  minify: true,
  // "svelte" export condition: @threlte/core (and any Svelte library) points
  // it at uncompiled .svelte sources for our compiler; without it Bun picks
  // the package's default entry and the resolve fails.
  conditions: ["svelte"],
  plugins: [
    sveltePlugin(),
    // display.math off: markdown.ts never calls into katex, but its static
    // import would still pull the whole renderer into the page — alias it to
    // an empty stub so the bundle carries no KaTeX code at all.
    ...(math
      ? []
      : [
          {
            name: "okf-katex-stub",
            setup(b: Bun.PluginBuilder) {
              b.onResolve({ filter: /^katex$/ }, () => ({ path: join(import.meta.dir, "viz-app", "katex-stub.ts") }));
            },
          },
        ]),
  ],
});
if (!build.success) {
  for (const log of build.logs) console.error(String(log));
  process.exit(1);
}
const jsOut = build.outputs.find((o) => o.kind === "entry-point");
if (!jsOut) {
  console.error("viz: no entry-point in build output");
  process.exit(1);
}
const appJs = (await jsOut.text()).replace(/<\/script/gi, "<\\/script");
// Component CSS comes out as separate artifacts (the plugin compiles with
// css: "external") — inline them so the page stays a single offline file.
let appCss = "";
for (const o of build.outputs) if (o.path.endsWith(".css")) appCss += await o.text();
appCss = appCss.replace(/<\/style/gi, "<\\/style");
// KaTeX's stylesheet ships alongside a fonts/ directory it loads by relative
// URL — useless in a single-file page, so the woff2 faces ride inline as
// data URIs and the woff/ttf fallbacks (same glyphs, ~4x the bytes) are
// dropped. Every browser that can run the viewer's WebGL supports woff2.
const katexCss = () => {
  const katexDir = packageDir("katex", import.meta.dir);
  return readFileSync(join(katexDir, "dist", "katex.min.css"), "utf8")
    .replace(
      /src:([^;}]+)/g,
      (_m, src: string) =>
        "src:" +
        src
          .split(/,(?=\s*url\()/)
          .filter((part) => /\.woff2\)/.test(part))
          .map((part) =>
            part.replace(/url\((fonts\/[^)]+)\)/, (_u, rel: string) => {
              const bytes = readFileSync(join(katexDir, "dist", rel));
              return `url(data:font/woff2;base64,${bytes.toString("base64")})`;
            }),
          )
          .join(","),
    )
    .replace(/<\/style/gi, "<\\/style");
};
if (math) appCss = katexCss() + appCss;
// Minification just stripped the bundled deps' copyright headers, and MIT/
// zlib both require the notice to accompany every redistributed copy — ride
// each runtime dependency's LICENSE text along in the data blob (About
// modal, "Third-party licenses"). A dep whose license file can't be found
// fails the build rather than shipping notice-less.
let licenses: DepLicense[] = [];
try {
  licenses = collectLicenses(import.meta.dir, math ? [] : Object.keys(OPTIONAL_DEPS));
} catch (e) {
  console.error(`viz: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
// The page also identifies its generator: the About modal links back to the
// okflight project and shows its license + copyright (the viewer app baked
// into this page is okflight code).
const generator = generatorInfo(import.meta.dir);
lap("bundle");

// --- Build-time size breakdown (About modal) ---------------------------------
// Each section is measured as the exact text written into the page (i.e. after
// the </ escape below; appJs/appCss were already escaped) — in UTF-8 bytes,
// not string length: the embedded docs are full of multi-byte characters.
// totalBytes is self-referential — the stats blob sits inside the file it
// measures — so the page is assembled once with a 0 placeholder and the real
// total solved by fixed point: only the (ASCII) digit count of totalBytes
// feeds back into the length.
const szOf = (v: unknown) => Buffer.byteLength(JSON.stringify(v).replace(/<\//g, "<\\/"));
const generatedAt = nowISO();
const sectionBytes: BuildStats["bytes"] = {
  nodes: szOf(nodes),
  edges: szOf(dedupedEdges),
  files: szOf(files),
  dirs: szOf(dirs),
  appJs: Buffer.byteLength(appJs),
  appCss: Buffer.byteLength(appCss),
};

/** :root CSS declaration block for a named theme stop, from the app's THEMES. */
const themeCss = (name: string) =>
  Object.entries(THEMES.find((t) => t.name === name)!.vars)
    .map(([k, v]) => `${k}: ${v};`)
    .join(" ");

const assemble = (totalBytes: number) => {
  const stats: BuildStats = { generatedAt, totalBytes, bytes: sectionBytes };
  const data = JSON.stringify({
    nodes,
    edges: dedupedEdges,
    files,
    dirs,
    repoUrl,
    commitUrl,
    commits,
    facetMaps,
    cfg,
    stats,
    licenses,
    generator,
    root,
    bundles,
  }).replace(/<\//g, "<\\/");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(displayName(cfg, repoNameFromUrl(repoUrl), root?.title))} — ${esc(cfg.display.title)}</title>
<style>
  /* Un-picked defaults: the "light" and "dark" stops from viz-app/themes.ts,
     inlined at build time so the pre-hydration paint can never drift. */
  /* Keep the browser's root size. At 16px, body text is 15px. */
  :root {
    ${themeCss("light")}
    --text-micro: 0.625rem;
    --text-fine: 0.65625rem;
    --text-caption: 0.6875rem;
    --text-note: 0.71875rem;
    --text-xs: 0.75rem;
    --text-compact: 0.78125rem;
    --text-sm: 0.8125rem;
    --text-md: 0.875rem;
    --text-badge: 0.90625rem;
    --text-base: 0.9375rem;
    --text-title: 1rem;
    --text-lg: 1.0625rem;
    --text-xl: 1.125rem;
  }
  @media (prefers-color-scheme: dark) {
    :root { ${themeCss("dark")} }
  }
  * { box-sizing: border-box; margin: 0; }
  a { color: var(--link); text-underline-offset: 2px;
      text-decoration-color: color-mix(in srgb, var(--link) 45%, transparent); }
  a:hover { text-decoration-color: var(--link); }
  html, body { height: 100%; }
  body {
    font: var(--text-base)/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
    color: var(--ink-1); background: var(--page);
    position: relative; overflow: hidden;
  }
  /* Shared sidebar-control primitives (used by the legend head, the facet
     and neighborhood segmented controls) — global so the controls don't each
     re-declare an identical scoped copy. */
  .hint {
    margin-right: auto;
    color: var(--ink-muted); font-size: var(--text-caption);
    text-transform: uppercase; letter-spacing: 0.05em;
  }
  .seg {
    padding: 2px 6px; font: inherit; font-size: var(--text-xs);
    color: var(--ink-muted); background: none;
    border: 1px solid transparent; border-radius: 5px; cursor: pointer;
  }
  .seg:hover { color: var(--ink-1); }
  .seg.active {
    color: var(--ink-1); border-color: var(--grid);
    background: var(--page); font-weight: 600;
  }
</style>
<style>${appCss}</style>
</head>
<body>
<script id="data" type="application/json">${data}</script>
<script type="module">${appJs}</script>
</body>
</html>
`;
};

// Fixed point for totalBytes: base is the page byte length without the
// placeholder digit; adding the real number back only changes the length by
// its digit count, so two iterations always converge (digit-boundary
// crossings included).
const base = Buffer.byteLength(assemble(0)) - 1;
let total = base;
for (let i = 0; i < 3; i++) total = base + String(total).length;
const html = assemble(total);
const actual = Buffer.byteLength(html);
if (actual !== total) {
  console.error(`viz: totalBytes fixed point failed (${actual} != ${total}) — stats would lie, refusing to write`);
  process.exit(1);
}

const out = join(bundle, cfg.bundle.out);
writeFileSync(out, html);
lap("write");
const fmtMs = (ms: number) => (ms < 10 ? ms.toFixed(1) : String(Math.round(ms))) + "ms";
console.log(`viz build: ${phases.map(([n, ms]) => `${n} ${fmtMs(ms)}`).join(" · ")}`);
console.log(
  `viz: ${nodes.length} nodes, ${dedupedEdges.length} edges, ${Object.keys(files).length} files, ${Object.keys(dirs).length} dirs, ${Object.keys(commits).length}/${hashCandidates.size} commit links -> ${out} (${(total / 1024).toFixed(0)} KB)`,
);

// --perf: measure viewer startup in headless Chrome against the file we just wrote.
if (argv.includes("--perf")) {
  const { measureStartup, printStartup } = await import("./viz-perf");
  printStartup(await measureStartup(out));
}

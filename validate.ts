// OKF v0.3 §11: --spec fails only for bundle conformance errors. The default
// profile also checks concept quality and workspace policy; --strict promotes
// its warnings. Keep structural errors separate from all quality diagnostics.

import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { loadContext } from "./config-cli";
import {
  c,
  extractCitationsSection,
  extractFootnoteDefs,
  extractFootnoteRefs,
  extractLinks,
  type FM,
  idsByBasename,
  isActor,
  isExternal,
  isIsoDateTime,
  isPlainObject,
  isStale,
  linkFieldValues,
  list,
  parseDoc,
  pathKind,
  resolveConceptRef,
  resolveLink,
  resolvePathField,
  resolvePathFieldLenient,
  STATUSES,
  str,
  SUPPORTED_OKF_VERSIONS,
  bundleFilter,
} from "./lib";

const SPEC = process.argv.includes("--spec");
const STRICT = !SPEC && process.argv.includes("--strict");
const { root: repo, bundle, cfg } = loadContext();
const { requiredFields, rootedLinks, repoLinks } = cfg.profile;
const reserved = new Set(["index.md", "log.md", ...(SPEC ? [] : cfg.profile.reservedFiles)]);
// A field listed in both never double-reports — required wins.
const recommendedFields = cfg.profile.recommendedFields.filter((f) => !requiredFields.includes(f));

const errors: string[] = [];
const warnings: string[] = [];
const quality = SPEC ? warnings : errors;
const now = new Date();

if (!existsSync(bundle)) {
  console.error(`no bundle at ${bundle}`);
  process.exit(1);
}

/** The v0.2 keys whose presence marks a doc as post-v0.1 (for the version nudge). */
const V02_KEYS = [
  "generated",
  "verified",
  "sources",
  "usage_window",
  "status",
  "stale_after",
  "runtime",
  "computation",
  "executor",
  "attester",
];
let sawV02Fields = false;

// Empty lists, null and empty strings are absent (§11.2). An empty mapping
// is still an entry: check it for required keys.
const absent = (v: unknown) => v == null || v === "" || (Array.isArray(v) && !v.length);
const empty = (v: unknown) => absent(v) || (isPlainObject(v) && !Object.keys(v).length);

// A YAML mapping may itself define toString; diagnostics must not call it.
function display(value: unknown): string {
  if (isPlainObject(value)) return "[mapping]";
  if (Array.isArray(value)) return "[list]";
  return String(value);
}

// Retain malformed single items for the shape diagnostics below.
function entries(fm: FM, key: string): unknown[] {
  return absent(fm[key]) ? [] : list(fm, key) ?? [fm[key]];
}

/** Resolve a path-valued frontmatter field (§6.2) the way body links are
 *  checked: inside the bundle it must exist (warn), escaping into the repo
 *  follows the repoLinks policy. */
function checkPathField(rel: string, field: string, value: unknown) {
  if (typeof value !== "string" || !value) return;
  const kind = pathKind(value);
  if (kind === "url" || kind === "descriptor") return;
  const inBundle = resolvePathFieldLenient(bundle, rel, value, declaredVersion);
  if (inBundle.exists) return;
  if (SPEC || kind === "rooted") {
    warnings.push(
      inBundle.rel === null
        ? `${rel}: ${field} '${value}' escapes the bundle`
        : `${rel}: ${field} '${value}' does not resolve in the bundle`,
    );
    return;
  }
  // Relative and not in the bundle: it names something in the repository —
  // doc-relative (`../../src/x.py`), or workspace-relative as `okf scaffold`
  // writes `resource` (`src/x.py`); viz reads both the same way.
  if (repoLinks === "forbid") {
    quality.push(`${rel}: ${field} '${value}' leaves the bundle — profile forbids repo links`);
    return;
  }
  if (repoLinks !== "check") return;
  const docRel = resolveLink(repo, posix.join(cfg.viz.bundle.dir, rel), value);
  const rootRel = value.split("#")[0]!.split("/").includes("..") ? null : value.split("#")[0]!;
  if (docRel === null && rootRel === null) quality.push(`${rel}: ${field} '${value}' escapes the repository`);
  else if (!(docRel && existsSync(join(repo, docRel))) && !(rootRel && existsSync(join(repo, rootRel))))
    warnings.push(`${rel}: ${field} '${value}' does not resolve in the bundle or the repository`);
}

function checkActorAt(rel: string, field: string, e: FM, requireAt: boolean) {
  if (empty(e.by)) quality.push(`${rel}: ${field}.by is required (an actor, §7)`);
  else if (!isActor(e.by))
    quality.push(`${rel}: ${field}.by '${display(e.by)}' is not an actor (<scheme>:<id> | <producer>/<version>)`);
  if (requireAt && absent(e.at)) quality.push(`${rel}: ${field}.at is required`);
  else if (!absent(e.at) && !isIsoDateTime(e.at))
    quality.push(`${rel}: ${field}.at '${display(e.at)}' is not an ISO 8601 datetime with a UTC offset or a date`);
}

const checkWindow = (rel: string, field: string, w: unknown): boolean => {
  if (!isPlainObject(w)) {
    quality.push(`${rel}: ${field} must be a { from, to } mapping`);
    return false;
  }
  let ok = true;
  for (const k of ["from", "to"])
    if (!isIsoDateTime(w[k])) {
      quality.push(`${rel}: ${field}.${k} '${display(w[k])}' is not an ISO 8601 datetime`);
      ok = false;
    }
  if (ok && Date.parse(w.from as string) > Date.parse(w.to as string)) {
    quality.push(`${rel}: ${field}: from is after to`);
    ok = false;
  }
  return ok;
};

/** §5 provenance/trust/lifecycle families — only when present. */
function checkFamilies(rel: string, fm: FM, body: string) {
  // §5.2 generated / verified
  const gen = fm.generated;
  if (!absent(gen)) {
    if (!isPlainObject(gen)) quality.push(`${rel}: generated must be a { by, at } mapping`);
    else checkActorAt(rel, "generated", gen, false);
  }
  entries(fm, "verified").forEach((e, i) => {
    if (!isPlainObject(e)) quality.push(`${rel}: verified[${i}] must be a { by, at } mapping`);
    else checkActorAt(rel, `verified[${i}]`, e, true);
  });
  // §5.4 / §5.5 lifecycle
  if (!absent(fm.status) && !(STATUSES as readonly unknown[]).includes(fm.status))
    quality.push(`${rel}: status '${display(fm.status)}' must be one of ${STATUSES.join(" | ")}`);
  if (!absent(fm.stale_after)) {
    if (!isIsoDateTime(fm.stale_after))
      quality.push(`${rel}: stale_after '${display(fm.stale_after)}' is not an ISO 8601 datetime`);
    else if (isStale(fm, now)) warnings.push(`${rel}: stale since ${display(fm.stale_after)} (stale_after)`);
  }
  // §5.1 sources + usage_window
  const sharedWindow = fm.usage_window;
  if (!absent(sharedWindow)) checkWindow(rel, "usage_window", sharedWindow);
  const ids = new Set<string>();
  const src = entries(fm, "sources");
  src.forEach((s, i) => {
    const f = `sources[${i}]`;
    if (!isPlainObject(s)) {
      quality.push(`${rel}: ${f} must be a mapping with a resource`);
      return;
    }
    if (typeof s.resource !== "string" || !s.resource) {
      quality.push(`${rel}: ${f}.resource is required`);
      return; // §11.2: its id cannot satisfy a footnote
    }
    checkPathField(rel, `${f}.resource`, s.resource);
    if (!absent(s.id)) {
      if (typeof s.id !== "string" || !s.id) quality.push(`${rel}: ${f}.id must be a non-empty string`);
      else if (ids.has(s.id)) quality.push(`${rel}: duplicate sources id '${s.id}'`);
      else ids.add(s.id);
    }
    if (!absent(s.author) && !isActor(s.author))
      warnings.push(
        `${rel}: ${f}.author '${display(s.author)}' is not actor-shaped (§7: <scheme>:<id>, <producer>/<version>)`,
      );
    if (!absent(s.usage_count)) {
      if (typeof s.usage_count !== "number" || s.usage_count < 0)
        quality.push(`${rel}: ${f}.usage_count must be a non-negative number`);
      else if (absent(s.usage_window) && absent(sharedWindow))
        warnings.push(`${rel}: ${f}.usage_count has no usage_window framing it (§5.1)`);
    }
    if (!absent(s.usage_window)) checkWindow(rel, `${f}.usage_window`, s.usage_window);
    if (!absent(s.last_modified) && !isIsoDateTime(s.last_modified))
      quality.push(`${rel}: ${f}.last_modified '${display(s.last_modified)}' is not an ISO 8601 datetime`);
  });
  // Per-claim attribution: footnote labels are the join key into sources.
  const refs = extractFootnoteRefs(body);
  const defs = extractFootnoteDefs(body);
  for (const label of refs) {
    if (src.length && !ids.has(label)) quality.push(`${rel}: footnote [^${label}] has no matching sources[].id`);
    else if (!src.length) warnings.push(`${rel}: footnote [^${label}] but no sources frontmatter to key into`);
    if (!(label in defs)) warnings.push(`${rel}: footnote [^${label}] has no definition line`);
  }
  // v0.1 leftovers (§12.1) are only meaningful for legacy or unversioned bundles.
  if (declaredVersion && declaredVersion !== "0.1" && declaredVersion !== "0.2") return;
  if (!absent(fm.timestamp)) {
    if (absent(gen))
      warnings.push(`${rel}: 'timestamp' is superseded by generated.at in OKF v0.2 — run okf migrate`);
    if (typeof fm.timestamp === "string" && fm.timestamp && Number.isNaN(Date.parse(fm.timestamp)))
      warnings.push(`${rel}: timestamp '${fm.timestamp}' is not ISO-8601 parseable`);
  }
  // A Citations section is a migration target only while it still holds
  // linked items — migrate moves those into sources; prose/revision items
  // (`Commits \`abc\``) legitimately stay, so they never nag.
  const cites = extractCitationsSection(body);
  if (cites?.items.some((i) => i.resource))
    warnings.push(`${rel}: body Citations list is superseded by 'sources' frontmatter in OKF v0.2 — run okf migrate`);
}

/** §10 Attested Computation contract. */
function checkComputation(rel: string, fm: FM, body: string) {
  if (fm.type !== "Attested Computation") {
    for (const k of ["runtime", "parameters", "computation", "executor", "attester"])
      if (!absent(fm[k]))
        warnings.push(`${rel}: '${k}' is an Attested Computation field (§10) on a '${display(fm.type)}' concept`);
    return;
  }
  if (empty(fm.runtime) || typeof fm.runtime !== "string")
    quality.push(`${rel}: Attested Computation requires 'runtime' (§10.2)`);
  entries(fm, "parameters").forEach((p, i) => {
    if (!isPlainObject(p) || typeof p.name !== "string" || !p.name)
      quality.push(`${rel}: parameters[${i}] needs a name and type`);
    else {
      if (typeof p.type !== "string" || !p.type)
        quality.push(`${rel}: parameters[${i}].type must be a string`);
      if (!absent(p.required) && typeof p.required !== "boolean")
        quality.push(`${rel}: parameters[${i}].required must be a boolean`);
    }
  });
  // §10.3: the computation is inline (a fence under # Computation) XOR a file.
  const fence = hasComputationFence(body);
  const file = str(fm, "computation");
  if (!absent(fm.computation) && typeof fm.computation !== "string")
    quality.push(`${rel}: computation must be a path`);
  else if (file) checkPathField(rel, "computation", file);
  if (!file && !fence)
    quality.push(
      `${rel}: Attested Computation needs a 'computation' path or a code block under a Computation heading (§10.3)`,
    );
  else if (file && fence)
    warnings.push(`${rel}: both 'computation' and an inline Computation fence — the file wins (§10.3)`);
  for (const k of ["executor", "attester"] as const) {
    const v = fm[k];
    if (absent(v)) continue;
    if (!isPlainObject(v)) {
      quality.push(`${rel}: ${k} must be a mapping with a resource`);
      continue;
    }
    if (typeof v.resource !== "string" || !v.resource) quality.push(`${rel}: ${k}.resource is required`);
    else checkPathField(rel, `${k}.resource`, v.resource);
    if (k === "executor" && !absent(v.receipt)) {
      const r = v.receipt;
      if (!Array.isArray(r) || !r.length || !r.every((x) => typeof x === "string" && x))
        quality.push(`${rel}: executor.receipt must be a non-empty list of field names`);
    }
  }
}

/** A fenced or indented code block directly under a `Computation` heading. */
function hasComputationFence(body: string): boolean {
  const lines = body.split("\n");
  const at = lines.findIndex((l) => /^#{1,6}\s+Computation\s*$/i.test(l));
  if (at === -1) return false;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (/^#{1,6}\s/.test(l)) return false;
    if (/^\s*(```|~~~)/.test(l) || /^(\t| {4})\S/.test(l)) return true;
  }
  return false;
}

// §3.2: don't follow symlinks during discovery, and include underscore names.
// A profile may narrow the workspace scan, but not conformance at the root.
const filter = SPEC ? null : bundleFilter(cfg.viz.bundle.include, cfg.viz.bundle.exclude);
function markdownFiles(dir = ""): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(join(bundle, dir), { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const rel = posix.join(dir, entry.name);
    if (entry.isDirectory() && (!filter || filter.dir(rel))) files.push(...markdownFiles(rel));
    else if (entry.isFile() && rel.endsWith(".md") && (!filter || filter.doc(rel))) files.push(rel);
  }
  return files;
}

// The profile parser repairs hand-written v0.1 scalars. For §11.1 check the
// actual block instead, including a closing delimiter at EOF.
function readDoc(rel: string): { fm: FM | null; fmError: string | null; body: string } {
  if (!SPEC) return parseDoc(bundle, rel);
  const raw = readFileSync(join(bundle, rel), "utf8");
  const open = /^---\r?\n/.exec(raw);
  if (!open) return { fm: null, fmError: null, body: raw };
  const rest = raw.slice(open[0].length);
  const close = /^---(?:\r?\n|$)/m.exec(rest);
  if (!close) return { fm: null, fmError: "unterminated frontmatter block", body: raw };
  const body = rest.slice(close.index + close[0].length);
  try {
    const fm = Bun.YAML.parse(rest.slice(0, close.index));
    if (isPlainObject(fm)) return { fm, fmError: null, body };
    return { fm: null, fmError: "frontmatter must be a YAML mapping", body };
  } catch (e) {
    return { fm: null, fmError: `invalid YAML — ${String(e).split("\n")[0]}`, body };
  }
}

// The root declaration governs even concepts sorted before index.md or
// selected by a workspace include glob that omits the index itself.
const index = lstatSync(join(bundle, "index.md"), { throwIfNoEntry: false })?.isFile() ? readDoc("index.md") : null;
const version = index?.fm?.okf_version;
const declaredVersion = absent(version) ? null : display(version);
if (index?.fm && !declaredVersion) warnings.push("index.md: root index frontmatter should declare okf_version");
if (declaredVersion && !SUPPORTED_OKF_VERSIONS.includes(declaredVersion))
  warnings.push(
    `index.md: okf_version '${declaredVersion}' is not one this tooling knows (${SUPPORTED_OKF_VERSIONS.join(", ")}) — consuming best-effort (§12)`,
  );

function hasSection(body: string): boolean {
  let found = false;
  Bun.markdown.render(body, {
    heading() {
      found = true;
      return "";
    },
  });
  return found;
}

const files = markdownFiles().sort();
const docs = new Map<string, { fm: FM | null; body: string }>();
const conceptIds = new Set<string>();
for (const rel of files) {
  const doc = rel === "index.md" && index ? index : readDoc(rel);
  if (doc.fmError) {
    errors.push(`${rel}: frontmatter error — ${doc.fmError}`);
    continue;
  }
  if (reserved.has(posix.basename(rel))) {
    if (doc.fm && rel !== "index.md") errors.push(`${rel}: reserved file must not have frontmatter`);
    else if (SPEC && posix.basename(rel) === "index.md" && !hasSection(doc.body))
      errors.push(`${rel}: index needs a section heading (§8)`);
    docs.set(rel, { fm: null, body: doc.body }); // still check listing links
  } else if (!doc.fm || empty(doc.fm.type)) {
    warnings.push(`${rel}: skipped nonconcept Markdown (no non-empty 'type')`);
  } else {
    conceptIds.add(rel.slice(0, -3));
    docs.set(rel, { fm: doc.fm, body: doc.body });
  }
}

const replacements = new Map<string, string>();
function checkReplacement(rel: string, fm: FM) {
  const value = fm.superseded_by;
  if (absent(value)) return;
  if (fm.status !== "deprecated") {
    warnings.push(`${rel}: superseded_by only applies with status: deprecated`);
    return;
  }
  if (typeof value !== "string") {
    warnings.push(`${rel}: superseded_by must be one path to a replacement concept`);
    return;
  }
  const target = resolvePathFieldLenient(bundle, rel, value, declaredVersion).rel;
  if (!target?.endsWith(".md") || !conceptIds.has(target.slice(0, -3)))
    warnings.push(`${rel}: superseded_by '${value}' does not resolve to a concept`);
  else replacements.set(rel, target);
}

const linkFields = cfg.viz.bundle.linkFields;
const conceptsByBase = idsByBasename(conceptIds);
for (const [rel, doc] of docs) {
  if (doc.fm) {
    for (const f of requiredFields) if (empty(doc.fm[f])) quality.push(`${rel}: empty or missing '${f}'`);
    for (const f of recommendedFields)
      if (empty(doc.fm[f])) warnings.push(`${rel}: missing recommended field '${f}'`);
    if (doc.fm.type !== undefined && typeof doc.fm.type !== "string") quality.push(`${rel}: 'type' must be a string`);
    for (const f of ["title", "description"])
      if (!absent(doc.fm[f]) && typeof doc.fm[f] !== "string") quality.push(`${rel}: '${f}' must be a string`);
    const tags = entries(doc.fm, "tags");
    if (!tags.every((t) => typeof t === "string"))
      quality.push(`${rel}: 'tags' must be a list of strings`);
    for (const field of linkFields) {
      const raw = doc.fm[field];
      if (
        raw !== undefined &&
        raw !== null &&
        typeof raw !== "string" &&
        !(Array.isArray(raw) && raw.every((x) => typeof x === "string"))
      )
        quality.push(`${rel}: '${field}' must be a string or a list of strings (it is a link field)`);
      for (const v of linkFieldValues(doc.fm, field)) {
        const r = resolveConceptRef(v, rel, conceptIds, conceptsByBase);
        if (r.ambiguous)
          warnings.push(`${rel}: ${field} '${v}' matches several concepts (${r.ambiguous.join(", ")}) — use a path`);
        else if (!r.id) warnings.push(`${rel}: ${field} '${v}' does not resolve to a concept`);
      }
    }
    if (!absent(doc.fm.resource) && typeof doc.fm.resource !== "string")
      quality.push(`${rel}: 'resource' must be a URI or path`);
    else checkPathField(rel, "resource", doc.fm.resource);
    if (V02_KEYS.some((k) => !absent(doc.fm![k]))) sawV02Fields = true;
    checkFamilies(rel, doc.fm, doc.body);
    checkComputation(rel, doc.fm, doc.body);
    checkReplacement(rel, doc.fm);
  }

  for (const target of extractLinks(doc.body)) {
    if (isExternal(target)) continue;
    if (target.startsWith("/")) {
      if (!SPEC && rootedLinks === "error")
        quality.push(`${rel}: /-rooted link '${target}' — profile requires file-relative links`);
      else {
        const rooted = resolvePathField(bundle, rel, target);
        if (rooted === null || !existsSync(join(bundle, rooted)))
          warnings.push(`${rel}: dangling bundle link '${target}'`);
      }
      continue;
    }
    const inBundle = resolveLink(bundle, rel, target);
    if (inBundle !== null) {
      if (!existsSync(join(bundle, inBundle))) warnings.push(`${rel}: dangling bundle link '${target}'`);
    } else if (SPEC) {
      warnings.push(`${rel}: link '${target}' leaves the bundle`);
    } else if (repoLinks === "forbid") {
      quality.push(`${rel}: link '${target}' leaves the bundle — profile forbids repo links`);
    } else if (repoLinks === "check") {
      // Escapes the bundle — allowed (points into the repo), but verify it resolves.
      const inRepo = resolveLink(repo, posix.join(cfg.viz.bundle.dir, rel), target);
      if (inRepo === null) quality.push(`${rel}: link '${target}' escapes the repository`);
      else if (!existsSync(join(repo, inRepo))) warnings.push(`${rel}: dangling repo link '${target}'`);
    }
  }
}

// At most one outgoing replacement per concept. Walk each chain once and
// report only its cyclic suffix, even for a long chain ending in a self-loop.
const checked = new Set<string>();
for (const start of replacements.keys()) {
  if (checked.has(start)) continue;
  const chain = new Set<string>();
  let current: string | undefined = start;
  while (current && !checked.has(current)) {
    checked.add(current);
    chain.add(current);
    current = replacements.get(current);
  }
  if (current && chain.has(current)) {
    const path = [...chain];
    warnings.push(`${current}: circular superseded_by: ${path.slice(path.indexOf(current)).join(" -> ")} -> ${current}`);
  }
}

if (sawV02Fields && declaredVersion === "0.1")
  warnings.push("index.md: bundle declares okf_version '0.1' but concepts use v0.2 fields — run okf migrate to bump it");

for (const w of warnings) console.log(`${c.yellow("warn:")}  ${w}`);
for (const e of errors) console.log(`${c.red("ERROR:")} ${e}`);
const summary = `${files.length} files checked — ${errors.length} error(s), ${warnings.length} warning(s)`;
console.log("\n" + (errors.length ? c.red(summary) : warnings.length ? c.yellow(summary) : c.green(summary)));
process.exit(errors.length || (STRICT && warnings.length) ? 1 : 0);

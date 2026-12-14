// Preflight the complete plan, including a semantic round trip for every edit.
// The root declaration is the commit marker: write it only after the concepts.
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isMap, isNode, isScalar, parseDocument } from "yaml";
import { loadContext } from "./config-cli";
import {
  c,
  fmToYaml,
  isActor,
  isPlainObject,
  OKF_VERSION,
  parseFrontmatter,
  bundleFilter,
  walkMd,
  type FM,
  resolvePathFieldLenient,
  str,
  SUPPORTED_OKF_VERSIONS,
} from "./lib";
import { migrateDoc } from "./migrate-doc";
import { resolveActor } from "./scaffold-api";

const write = process.argv.includes("--write");
const actorFlag = process.argv.find((a) => a.startsWith("--actor="))?.slice("--actor=".length);
const { bundle, cfg } = loadContext();
const reserved = new Set(["index.md", "log.md", ...cfg.profile.reservedFiles]);
const actor = actorFlag ?? resolveActor(cfg);
const changes: { rel: string; notes: string[]; next: string; original: string | null }[] = [];

// Rewrite only path fields that actually needed the old bundle-root fallback.
// Keep a document-local match, an unresolved path, and a URI exactly as written.
function paths(fm: FM, rel: string, notes: string[]) {
  function rootField(parent: unknown, key: string) {
    if (!isPlainObject(parent)) return;
    const value = str(parent, key);
    if (!value || value.startsWith("/")) return;
    const legacy = resolvePathFieldLenient(bundle, rel, value);
    if (legacy.exists && !resolvePathFieldLenient(bundle, rel, value, OKF_VERSION).exists) {
      parent[key] = `/${value}`;
      notes.push(`${key}: ${value} -> /${value}`);
    }
  }
  rootField(fm, "resource");
  rootField(fm, "computation");
  if (fm.status === "deprecated") rootField(fm, "superseded_by");
  for (const key of ["executor", "attester"]) rootField(fm[key], "resource");
  for (const source of Array.isArray(fm.sources) ? fm.sources : [fm.sources]) rootField(source, "resource");
}

// Use YAML offsets, never a search/replace over Markdown, comments or extension
// values. A structural edit replaces just its owning key, not the whole document.
function render(raw: string, before: FM | null, after: FM, body: string) {
  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const yaml = (fm: FM) => fmToYaml(fm).slice(4, -4).replaceAll("\n", newline);
  if (!before) return `---${newline}${yaml(after)}---${newline}${body}`;
  const header = raw.slice(0, raw.length - parseFrontmatter(raw).body.length);
  const text = header.slice(3 + newline.length, header.lastIndexOf("---"));
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error(doc.errors[0]!.message);
  if (isMap(doc.contents) && doc.contents.flow) {
    const map = doc.contents;
    for (const key of Object.keys(before)) if (!Object.hasOwn(after, key)) map.delete(key);
    for (const [key, value] of Object.entries(after))
      if (!isDeepStrictEqual(before[key], value)) doc.setIn([key], value);
    return `---${newline}${doc.toString().replaceAll("\n", newline)}---${newline}${body}`;
  }
  const edits: { start: number; end: number; value: string }[] = [];
  const added = new Set(Object.keys(after).filter((k) => !Object.hasOwn(before, k)));
  function patch(path: (string | number)[], old: unknown, next: unknown): boolean {
    if (isDeepStrictEqual(old, next)) return true;
    const node = doc.getIn(path, true);
    if (typeof next === "string" && isScalar(node) && node.range) {
      edits.push({ start: node.range[0], end: node.range[1], value: JSON.stringify(next) });
      return true;
    }
    if ((Array.isArray(old) && Array.isArray(next)) || (isPlainObject(old) && isPlainObject(next))) {
      if (!isDeepStrictEqual(Object.keys(old), Object.keys(next))) return false;
      return Object.entries(old).every(([key, v]) =>
        patch([...path, Array.isArray(old) ? Number(key) : key], v, (next as FM)[key]),
      );
    }
    return false;
  }
  if (isMap(doc.contents))
    for (const pair of doc.contents.items) {
      if (!isScalar(pair.key) || !pair.key.range) throw new Error("unsupported YAML mapping key");
      const key = String(pair.key.value);
      const checkpoint = edits.length;
      if (patch([key], before[key], after[key])) continue;
      edits.length = checkpoint;
      const end = isNode(pair.value) ? pair.value.range?.[2] : undefined;
      if (end === undefined) throw new Error(`cannot safely update ${key}`);
      const dest = key === "timestamp" && added.delete("generated") ? "generated" : key;
      edits.push({
        start: pair.key.range[0],
        end,
        value: Object.hasOwn(after, dest) ? yaml({ [dest]: after[dest] }) : "",
      });
    }
  let out = text;
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start))
    out = out.slice(0, start) + value + out.slice(end);
  for (const key of added) out += yaml({ [key]: after[key] });
  return `---${newline}${out}---${newline}${body}`;
}

function plan(rel: string, original: string | null, after: FM, body: string, notes: string[]) {
  const raw = original ?? "";
  const next = render(raw, parseFrontmatter(raw).fm, after, body);
  const checked = parseFrontmatter(next);
  if (checked.fmError || !isDeepStrictEqual(checked.fm, after) || checked.body !== body)
    throw new Error(`cannot safely round-trip ${rel}; check YAML by hand`);
  changes.push({ rel, original, next, notes });
}

function prepare() {
  if (!isActor(actor)) throw new Error(`--actor '${actor}' is not an OKF actor`);
  const index = join(bundle, "index.md");
  const info = lstatSync(index, { throwIfNoEntry: false });
  if (info && !info.isFile()) throw new Error("index.md is not a regular file");
  const original = info ? readFileSync(index, "utf8") : null;
  const root = parseFrontmatter(original ?? "");
  if (root.fmError) throw new Error(`index.md: ${root.fmError}`);
  const version = root.fm?.okf_version;
  // A numeric YAML scalar loses trailing zeroes: 0.10 must never become 0.1.
  if (version !== undefined && original) {
    const node = parseDocument(
      original
        .slice(0, original.length - root.body.length)
        .trimEnd()
        .slice(0, -3),
    ).get("okf_version", true);
    if (!isScalar(node) || node.source !== version)
      throw new Error("ambiguous okf_version; quote an exact supported version");
  }
  if (version !== undefined && (typeof version !== "string" || !SUPPORTED_OKF_VERSIONS.includes(version)))
    throw new Error(`unsupported okf_version '${String(version)}'; refusing to change this bundle`);
  if (version === OKF_VERSION) return;
  const filter = bundleFilter(cfg.viz.bundle.include, cfg.viz.bundle.exclude);
  for (const rel of walkMd(bundle)) {
    const base = rel.split("/").pop()!;
    if (base === "index.md" || base === "log.md") continue;
    try {
      const raw = readFileSync(join(bundle, rel), "utf8");
      const { fm, fmError, body } = parseFrontmatter(raw);
      if (fmError) throw new Error(fmError);
      if (!fm || !str(fm, "type")?.trim()) continue;
      const next = structuredClone(fm);
      if (version !== "0.2" && next.timestamp != null && typeof next.timestamp !== "string")
        throw new Error("invalid timestamp field");
      if (version !== "0.2" && next.timestamp !== undefined && next.generated != null && !isPlainObject(next.generated))
        throw new Error("invalid generated field");
      const migrated = version === "0.2" ? null : migrateDoc(next, body, actor);
      const after = migrated?.fm ?? next;
      if (
        migrated &&
        after.sources !== next.sources &&
        next.sources != null &&
        !isPlainObject(next.sources) &&
        !(Array.isArray(next.sources) && next.sources.every(isPlainObject))
      )
        throw new Error("invalid sources field");
      const notes = migrated?.notes ?? [];
      paths(after, rel, notes);
      if (notes.length && (!filter.doc(rel) || reserved.has(base)))
        throw new Error("excluded concept needs migration; review bundle filters before upgrading");
      if (notes.length) plan(rel, raw, after, migrated?.body ?? body, notes);
    } catch (e) {
      throw new Error(`${rel}: ${(e as Error).message}`);
    }
  }
  plan("index.md", original, { ...root.fm, okf_version: OKF_VERSION }, original === null ? "# Contents\n" : root.body, [
    `okf_version ${version ?? "undeclared"} -> ${OKF_VERSION}`,
  ]);
}

try {
  prepare();
  for (const ch of changes) {
    console.log(`${write ? c.green("~") : c.yellow("~")} ${ch.rel}`);
    for (const n of ch.notes) console.log(`    ${n}`);
    if (!write) continue;
    const path = join(bundle, ch.rel);
    if (ch.original === null) writeFileSync(path, ch.next, { flag: "wx" });
    else {
      const info = lstatSync(path);
      if (!info.isFile() || readFileSync(path, "utf8") !== ch.original)
        throw new Error(`${ch.rel} changed during migration`);
      const tmp = `${path}.${crypto.randomUUID()}.tmp`;
      writeFileSync(tmp, ch.next, { flag: "wx", mode: info.mode });
      try {
        renameSync(tmp, path);
      } catch (e) {
        unlinkSync(tmp);
        throw e;
      }
    }
  }
  if (!changes.length) console.log(`migrate: nothing to do — bundle is already OKF v${OKF_VERSION}`);
  else if (write) console.log(`\nmigrate: ${changes.length} file(s) rewritten — run okf index && okf validate`);
  else console.log(`\nmigrate: ${changes.length} file(s) would change (dry run) — re-run with --write to apply`);
} catch (e) {
  console.error(`migrate: ${(e as Error).message}`);
  process.exitCode = 1;
}

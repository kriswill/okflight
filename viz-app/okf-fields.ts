// OKF v0.3 frontmatter readers (SPEC §5, §7, §13) — the trust, lifecycle and
// provenance derivations every consumer needs, in a browser-safe module (no
// node imports) shared by the CLI (lib.ts re-exports it) and the viewer app,
// so the detail panel and validate derive tiers/status/staleness identically.

/** Parsed frontmatter: any YAML mapping. v0.3 families nest (generated,
 *  verified, sources, executor…), so values are unknown — use str()/obj()/
 *  list() to read them shape-safely. */
export type FM = Record<string, unknown>;

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Date);
}

/** §11.2: these values are equivalent to an absent key, unlike false and zero. */
export function isAbsent(v: unknown): boolean {
  return v == null || v === "" || (Array.isArray(v) && v.length === 0);
}

/** Shape-safe frontmatter readers: the value if it has the expected shape, else undefined. */
export const str = (fm: FM | null | undefined, key: string): string | undefined => {
  const v = fm?.[key];
  return typeof v === "string" && v ? v : undefined;
};
export const obj = (fm: FM | null | undefined, key: string): Record<string, unknown> | undefined => {
  const v = fm?.[key];
  return isPlainObject(v) ? v : undefined;
};
export const list = (fm: FM | null | undefined, key: string): unknown[] | undefined => {
  const v = fm?.[key];
  if (isAbsent(v)) return undefined;
  if (Array.isArray(v)) return v;
  return ["tags", "sources", "verified", "parameters"].includes(key) ? [v] : undefined;
};

// --- OKF v0.3 trust / lifecycle / provenance readers (SPEC §5, §7, §13) -------

export type TrustTier = "unverified" | "machine-confirmed" | "human-reviewed";
export const TRUST_TIERS: readonly TrustTier[] = ["unverified", "machine-confirmed", "human-reviewed"];
export type Status = "draft" | "stable" | "deprecated" | "unknown";
export const STATUSES: readonly Status[] = ["draft", "stable", "deprecated"];

/** `verified` as a list: a bare {by, at} mapping is a one-element list (§5.2
 *  MUST); anything else non-list is empty. Entries are returned as written —
 *  validate checks their shape. */
export function asVerifiedList(v: unknown): Record<string, unknown>[] {
  if (Array.isArray(v)) return v.filter(isPlainObject);
  if (isPlainObject(v)) return [v];
  return [];
}

/** §5: require full dates or zoned date-times, not Date.parse's local-time
 *  and legacy formats. Check the calendar separately, before applying an
 *  offset: JS silently rolls e.g. February 30 into March. */
const TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})(?:T((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d+))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/i;
interface Instant {
  ms: number;
  tail: string; // RFC 3339 allows more fractional digits than Date can store.
}

function instant(value: unknown): Instant | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? { ms, tail: "" } : null;
  }
  if (typeof value !== "string") return null;
  const match = TIMESTAMP.exec(value);
  if (!match) return null;
  const [, date, time, fraction = "", zone] = match;
  const midnight = new Date(date);
  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) return null;
  if (!time) return { ms: midnight.getTime(), tail: "" };
  const millis = fraction.slice(0, 3).padEnd(3, "0");
  const ms = Date.parse(`${date}T${time}.${millis}${zone.toUpperCase()}`);
  return Number.isFinite(ms) ? { ms, tail: fraction.slice(3) } : null;
}

export function okfTimestamp(value: unknown): number | null {
  return instant(value)?.ms ?? null;
}

function atLeast(a: Instant, b: Instant): boolean {
  if (a.ms !== b.ms) return a.ms > b.ms;
  return a.tail.padEnd(b.tail.length, "0") >= b.tail.padEnd(a.tail.length, "0");
}

/** §7: accept any scheme, not just the three named by OKF. */
export function isActor(value: unknown): boolean {
  return typeof value === "string" && /^[^\s:/]+(?:\/\S+|:\S.*)$/.test(value);
}

/** Keep valid events in written order for the panel. A generation without
 *  its required actor is ignored (§11.2); with an actor but no comparable
 *  time, no event can be established as current (§5.3). */
export function verificationSummary(fm: FM | null | undefined) {
  const generated = obj(fm, "generated");
  const changed = isActor(generated?.by) ? instant(generated?.at) : undefined;
  const events: { event: FM; current: boolean }[] = [];
  let tier: TrustTier = "unverified";
  for (const event of asVerifiedList(fm?.verified)) {
    const at = instant(event.at);
    if (at === null || typeof event.by !== "string" || !isActor(event.by)) continue;
    const current = changed === undefined || (changed !== null && atLeast(at, changed));
    events.push({ event, current });
    if (!current) continue;
    if (event.by.startsWith("human:")) tier = "human-reviewed";
    else if (tier === "unverified") tier = "machine-confirmed";
  }
  return { events, tier };
}

export function trustTier(fm: FM | null | undefined): TrustTier {
  return verificationSummary(fm).tier;
}

/** Only absent status defaults to stable. Keep STATUSES the producer vocabulary. */
export function statusOf(fm: FM | null | undefined): Status {
  const s = fm?.status;
  if (isAbsent(s)) return "stable";
  return s === "draft" || s === "stable" || s === "deprecated" ? s : "unknown";
}

/** An unparseable deadline must not be treated as fresh (§5.5). */
export function isStale(fm: FM | null | undefined, now: Date = new Date()): boolean {
  const value = fm?.stale_after;
  if (isAbsent(value)) return false;
  const deadline = instant(value);
  return deadline === null || atLeast({ ms: now.getTime(), tail: "" }, deadline);
}

/** When the content last changed: `generated.at`, falling back to the v0.1
 *  `timestamp` (§13.1). */
export function generatedAt(fm: FM | null | undefined): string | undefined {
  const at = obj(fm, "generated")?.at;
  if (at instanceof Date && okfTimestamp(at) !== null) return at.toISOString();
  if (typeof at === "string" && at) return at;
  return str(fm, "timestamp");
}

/** The v0.3 path-valued fields beyond `resource` (§6.2, §10.2): computation,
 *  executor.resource, attester.resource, sources[].resource and a deprecated
 *  concept's replacement. Callers classify them with pathKind. */
export function pathFieldValues(fm: FM | null | undefined): string[] {
  const out: string[] = [];
  const c = str(fm, "computation");
  if (c) out.push(c);
  for (const k of ["executor", "attester"]) {
    const r = obj(fm, k)?.resource;
    if (typeof r === "string" && r) out.push(r);
  }
  for (const s of list(fm, "sources") ?? [])
    if (isPlainObject(s) && typeof s.resource === "string" && s.resource) out.push(s.resource);
  const replacement = str(fm, "superseded_by");
  if (replacement && statusOf(fm) === "deprecated") out.push(replacement);
  return out;
}

/** Fence and footnote-definition grammar shared by validate (lib.ts) and the
 *  viewer's renderer (markdown.ts), so both agree on what is prose: a fence
 *  opens at column 0 (as the renderer treats it); a definition may be
 *  indented. */
export const FENCE_RE = /^(```|~~~)/;
/** Group 2 is the raw text after the colon, leading whitespace included:
 *  callers trim it. (`:\s*(.*)$` overlaps on spaces and backtracks
 *  quadratically when `$` fails; without `$` the match cannot fail there, and
 *  a CRLF line's trailing `\r` falls to the callers' trim.) */
export const FOOTNOTE_DEF_RE = /^\s*\[\^([^\]\s]+)\]:(.*)/;

import type { ConceptNode, VizModel } from "./data";

export interface Hit {
  kind: "concept" | "bundle" | "file" | "dir";
  id: string;
  title: string;
  type: string;
  excerpt: string;
  rank: number;
}

// Search only what travels inside the offline document. No parsing the
// rendered page, remote lookups, or second copy in the generated HTML.
function metadata(fm: Record<string, unknown>) {
  // A scalar contributes its value; include custom keys, not JSON syntax.
  const parts: string[] = [];
  const visit = (x: unknown) => {
    if (Array.isArray(x)) x.forEach(visit);
    else if (x && typeof x === "object")
      for (const [k, v] of Object.entries(x)) {
        parts.push(k);
        visit(v);
      }
    else if (x != null) parts.push(String(x));
  };
  visit(fm);
  return parts.join(" ");
}
function fileText(html: string) {
  // viz.ts highlight() escapes source text and attribute values, so raw
  // angle brackets delimit only its generated span and link wrappers.
  // Collect text runs before decoding, exactly once. The result is plain
  // text for Svelte interpolation, never HTML for insertion.
  let text = "";
  let start = 0;
  while (start < html.length) {
    const open = html.indexOf("<", start);
    if (open === -1) {
      text += html.slice(start);
      break;
    }
    text += html.slice(start, open);
    const close = html.indexOf(">", open + 1);
    if (close === -1) break;
    start = close + 1;
  }
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}
function entry(
  kind: Hit["kind"],
  id: string,
  title: string,
  type: string,
  body: string,
  desc = "",
  tags = "",
  fields = "",
) {
  const parts = [title, tags, id, type, desc, body, fields].map((s) => s.replace(/\s+/g, " ").trim());
  return { kind, id, title, type, parts, folded: parts.map((s) => s.toLowerCase()) };
}
function concept(n: ConceptNode) {
  const tags = Array.isArray(n.fm.tags) ? n.fm.tags.join(" ") : String(n.fm.tags ?? "");
  return entry("concept", n.id, n.title, n.type, n.body, n.desc, tags, metadata(n.fm));
}
// Lowercasing can expand one source character into multiple UTF-16 units
// (e.g. İ). Only walk the original string when the lengths differ.
export function sourceRange(text: string, folded: string, start: number, length: number) {
  const end = start + length;
  if (text.length === folded.length) return { start, end };
  let source = 0,
    offset = 0,
    first = 0;
  for (const char of text) {
    if (offset <= start) first = source;
    offset += char.toLowerCase().length;
    source += char.length;
    if (offset >= end) break;
  }
  return { start: first, end: source };
}
function contextExcerpt(text: string, folded: string, term: string) {
  const { start: match, end: matchEnd } = sourceRange(text, folded, folded.indexOf(term), term.length);
  let start = Math.max(0, match - 28);
  let end = Math.min(text.length, Math.max(start + 125, matchEnd));
  // Trim only within the context. A long path may have no spaces at all.
  if (start && text[start - 1] !== " ") {
    const gap = text.slice(start, match).indexOf(" ");
    if (gap >= 0) start += gap + 1;
  }
  if (end < text.length && text[end] !== " ") {
    const gap = text.slice(matchEnd, end).lastIndexOf(" ");
    if (gap >= 0) end = matchEnd + gap;
  }
  return (start ? "…" : "") + text.slice(start, end).trim() + (end < text.length ? "…" : "");
}

export function buildSearch(model: VizModel) {
  const docs = model.nodes.map(concept);
  if (model.root)
    docs.push(
      entry("bundle", "", model.root.title || model.displayName, "Index", model.root.body ?? "", model.root.desc),
    );
  for (const [id, d] of Object.entries(model.bundles))
    docs.push(entry("bundle", id, d.title || id, "Index", d.body ?? "", d.desc));
  for (const [id, d] of Object.entries(model.files))
    docs.push(entry("file", id, id.split("/").at(-1)!, "File", d.md ?? fileText(d.html)));
  for (const [id, d] of Object.entries(model.dirs))
    docs.push(entry("dir", id, id, "Directory", [...d.files, ...d.dirs].join(" ")));
  return (query: string) => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const terms = [...new Set(q.split(/\s+/))];
    const hits: Hit[] = [];
    for (const { kind, id, title, type, parts, folded } of docs) {
      let rank = -1,
        field = 0,
        term = "";
      for (const word of terms) {
        const k = folded.findIndex((s) => s.includes(word));
        if (k < 0) {
          rank = -1;
          break;
        }
        if (k > rank) {
          rank = field = k;
          term = word;
        }
      }
      if (rank < 0) continue;
      const text = parts[field]!;
      const excerpt = field === 0 ? parts[4] || id : contextExcerpt(text, folded[field]!, term);
      if (folded[0] === q) rank = -2;
      else if (folded[0]!.startsWith(q)) rank = -1;
      hits.push({ kind, id, title, type, excerpt, rank });
    }
    return hits.sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title));
  };
}

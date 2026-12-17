// Minimal markdown renderer for concept bodies — headings, ul/ol with
// hard-wrap continuations, fences, pipe tables, inline code/bold/em/links,
// and autolinking of bare repo paths that resolve to embedded files.

import katex from "katex";

import { DEFAULT_BUNDLE_DIR } from "./config";
import { FENCE_RE, FOOTNOTE_DEF_RE } from "./okf-fields";

export const esc = (s: unknown) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Render one math span to KaTeX HTML. Parse errors render in place as
 *  KaTeX's red error markup rather than throwing — one bad formula must not
 *  take down the whole document. */
function tex(src: string, display: boolean): string {
  // Default output keeps the MathML layer alongside the visual HTML, so
  // screen readers and copy-paste get the formula rather than glyph soup.
  return katex.renderToString(src, { displayMode: display, throwOnError: false });
}

/** Placeholder for an already-rendered math span, parked through the inline
 *  pipeline so escaping/bold/link passes never see KaTeX's markup. NUL can't
 *  occur in the source (esc leaves it alone, no rule matches it). */
const MATH_OPEN = "\u0000m";
const MATH_CLOSE = "\u0000";

/** Replace inline math ($…$, \(…\)) with placeholders, leaving the rest of
 *  the line untouched. Code spans are skipped verbatim, so `$5 and $7` in
 *  backticks stays literal; an unpaired delimiter also stays literal. */
function extractMath(s: string, store: string[]): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "`") {
      const end = s.indexOf("`", i + 1);
      if (end < 0) {
        out += s.slice(i);
        break;
      }
      out += s.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (c === "\\" && (s[i + 1] === "(" || s[i + 1] === "$")) {
      // \( opens math; \$ is an escaped literal dollar.
      if (s[i + 1] === "$") {
        out += "$";
        i += 2;
        continue;
      }
      const end = s.indexOf("\\)", i + 2);
      if (end >= 0) {
        out += MATH_OPEN + (store.push(tex(s.slice(i + 2, end), false)) - 1) + MATH_CLOSE;
        i = end + 2;
        continue;
      }
    }
    if (c === "$") {
      // A closing $ must not be preceded by whitespace, and the span must be
      // non-empty — keeps prose like "$5 to $10" out of math mode.
      const m = /^\$(?!\s)((?:[^$\\\n]|\\.)+?)(?<!\s)\$(?!\d)/.exec(s.slice(i));
      if (m) {
        out += MATH_OPEN + (store.push(tex(m[1], false)) - 1) + MATH_CLOSE;
        i += m[0].length;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

const restoreMath = (html: string, store: string[]) =>
  html.replace(/\u0000m(\d+)\u0000/g, (_m, n) => store[Number(n)] ?? "");

export interface MdCtx {
  files: Record<string, unknown>;
  byId: Record<string, unknown>;
  dirs?: Record<string, unknown>;
  /** Revision-link template with only {hash} left to fill (model.commitUrl);
   *  null disables outbound revision links. */
  commitUrl?: string | null;
  /** Verified revision citations: literal as written -> full canonical id. */
  commits?: Record<string, string>;
  /** Repo-relative OKF bundle directory (cfg.bundle.dir). */
  bundleDir?: string;
  /** Embedded sub-bundle index docs by dir path — `<dir>/index.md` link
   *  targets resolve to data-bundle navigations when present. */
  bundles?: Record<string, unknown>;
  /** Embedded root index doc — gates the root `index.md` link target
   *  (data-bundle=""). */
  root?: unknown;
  /** Render LaTeX math via KaTeX (cfg.display.math). Off: delimiters stay
   *  literal text and the page carries no KaTeX code, CSS or fonts. */
  math?: boolean;
}

export function createMd({
  files,
  byId,
  dirs = {},
  commitUrl = null,
  commits = {},
  bundleDir = DEFAULT_BUNDLE_DIR,
  bundles = {},
  root = null,
  math = false,
}: MdCtx) {
  /** Resolve a relative link target against a repo-root-relative directory. */
  function resolveRel(dir: string[], target: string): string | null {
    if (/^[a-z][a-z0-9+.-]*:/.test(target) || target.startsWith("#")) return null;
    const base = target.startsWith("/") ? bundleParts.slice() : [...dir];
    let path: string;
    try {
      path = decodeURIComponent(target.split(/[?#]/)[0]);
    } catch {
      return null;
    }
    for (const part of path.split("/")) {
      if (part === "" || part === ".") continue;
      if (part === "..") base.pop();
      else base.push(part);
    }
    return base.join("/");
  }

  const bundleParts = bundleDir.split("/").filter((part) => part && part !== ".");
  const bundlePrefix = bundleParts.length ? bundleParts.join("/") + "/" : "";

  /** Directory (repo-relative) a concept's links resolve against. */
  const conceptDir = (fromId: string) => (bundlePrefix + fromId).split("/").slice(0, -1);

  /** Concept id if a repo-relative path is a bundle document, else null. */
  const conceptOf = (p: string | null) =>
    p && p.startsWith(bundlePrefix) && p.endsWith(".md") && Object.hasOwn(byId, p.slice(bundlePrefix.length, -3))
      ? p.slice(bundlePrefix.length, -3)
      : null;

  function resolveMd(fromId: string, target: string): string | null {
    return conceptOf(resolveRel(conceptDir(fromId), target));
  }

  /** Repo-relative path a concept-relative target names (no existence check). */
  const resolveFrom = (fromId: string, target: string): string | null => resolveRel(conceptDir(fromId), target);

  function resolveRepoFile(fromId: string, target: string): string | null {
    const p = resolveRel(conceptDir(fromId), target);
    return p && files[p] ? p : null;
  }

  /** Wrap bare repo-path mentions in file links; skips text inside anchors. */
  function autolinkPaths(html: string): string {
    let inA = 0;
    return html
      .split(/(<[^>]*>)/)
      .map((seg) => {
        if (seg.startsWith("<")) {
          if (/^<a[\s>]/i.test(seg)) inA++;
          else if (/^<\/a>/i.test(seg)) inA = Math.max(0, inA - 1);
          return seg;
        }
        if (inA) return seg;
        return seg.replace(/(^|[\s(])((?:\.\/)?(?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]{1,6})/g, (m, pre, p) => {
          const rel = p.replace(/^\.\//, "");
          return files[rel] ? `${pre}<a href="#" data-file="${rel}">${p}</a>` : m;
        });
      })
      .join("");
  }

  const inlineRaw = (s: string, dir: string[], refs: Map<string, string>) => {
    const codeSpans: string[] = [];
    return esc(s)
      .replace(/\x00c/g, "\uFFFDc")
      .replace(/(`+)([^`]+)\1/g, (_, ticks, code) => {
        codeSpans.push(code);
        return `\x00c${codeSpans.length - 1}\x00`;
      })
      .replace(/(?<!!)\[([^\]\n]+)\](?:\[([^\]\n]*)\]|(?![\[(]))/g, (raw, text, key) => {
        const target = refs.get((key || text).toLowerCase());
        return target ? `[${text}](${target})` : raw;
      })
      .replace(/&lt;(https?:\/\/(?:[^&\s]|&amp;)+)&gt;/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/(?<![\w*])\*(\S(?:[^*\n]*\S)?)\*(?![\w*])/g, "<em>$1</em>")
      .replace(/(?<!!)\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, txt, href) => {
        const p = resolveRel(dir, href);
        const nid = conceptOf(p);
        if (nid) return `<a href="#" data-node="${esc(nid)}">${txt}</a>`;
        // Index docs are reserved (never concepts): a bundle's index.md is a
        // focus navigation; the root's is the root card ("" path). Checked
        // BEFORE the file registry — an index that also got embedded as a
        // repo file must still navigate, not open the raw source view.
        if (p && p.startsWith(bundlePrefix) && (p.endsWith("/index.md") || p === bundlePrefix + "index.md")) {
          const bid = p === bundlePrefix + "index.md" ? "" : p.slice(bundlePrefix.length, -"/index.md".length);
          if (bid ? Object.hasOwn(bundles, bid) : root) return `<a href="#" data-bundle="${esc(bid)}">${txt}</a>`;
        }
        if (p && files[p]) return `<a href="#" data-file="${esc(p)}">${txt}</a>`;
        if (p && dirs[p]) return `<a href="#" data-dir="${esc(p)}">${txt}</a>`;
        if (/^https?:/.test(href)) return `<a href="${esc(href)}" target="_blank" rel="noopener">${txt}</a>`;
        return `<a title="${esc(href)}">${txt}</a>`;
      })
      .replace(/\x00c(\d+)\x00/g, (_m, index) => {
        const code = codeSpans[Number(index)]!;
        const oid = commitUrl && commits[code];
        return oid
          ? `<code><a href="${commitUrl.split("{hash}").join(oid)}" target="_blank" rel="noopener">${code}</a></code>`
          : `<code>${code}</code>`;
      });
  };
  /** Footnote marks `[^id]` (OKF §5.1 per-claim attribution) -> numbered
   *  superscripts, skipping text inside code/anchor tags; `order` records
   *  first-reference order so the footnotes list numbers to match. */
  function footnoteMarks(html: string, order: string[]): string {
    let depth = 0;
    return html
      .split(/(<[^>]*>)/)
      .map((seg) => {
        if (seg.startsWith("<")) {
          if (/^<(code|a)[\s>]/i.test(seg)) depth++;
          else if (/^<\/(code|a)>/i.test(seg)) depth = Math.max(0, depth - 1);
          return seg;
        }
        if (depth) return seg;
        return seg.replace(/\[\^([^\]\s]+)\]/g, (_m, id: string) => {
          let n = order.indexOf(id);
          if (n < 0) n = order.push(id) - 1;
          return `<sup class="fn"><a href="#" data-fn="${esc(id)}" title="${esc(id)}">${n + 1}</a></sup>`;
        });
      })
      .join("");
  }

  /** Graph generation resolves path fields on disk. Only old embeds, which
   *  lack this map entirely, need the former best-effort path guesses. */
  function pathLink(fromId: string, value: string): string | null {
    const paths = (byId[fromId] as { paths?: Record<string, string> } | undefined)?.paths;
    if (paths && !Object.hasOwn(paths, value)) return null;
    const clean = value.replace(/\/$/, "");
    const candidates = paths
      ? [bundlePrefix + paths[value]]
      : [resolveFrom(fromId, clean), bundlePrefix + clean, clean];
    for (const p of candidates) {
      if (!p) continue;
      const nid = conceptOf(p);
      if (nid) return `<a href="#" data-node="${esc(nid)}">${esc(value)}</a>`;
      if (Object.hasOwn(files, p)) return `<a href="#" data-file="${esc(p)}">${esc(value)}</a>`;
      if (Object.hasOwn(dirs, p)) return `<a href="#" data-dir="${esc(p)}">${esc(value)}</a>`;
    }
    return null;
  }

  function render(md: string, dir: string[], sources: Record<string, unknown>[] = [], fromId = ""): string {
    const fnOrder: string[] = [];
    const refs = new Map<string, string>();
    const inline = (s: string) => {
      const html = math
        ? (() => {
            const spans: string[] = [];
            return restoreMath(autolinkPaths(inlineRaw(extractMath(s, spans), dir, refs)), spans);
          })()
        : autolinkPaths(inlineRaw(s, dir, refs));
      return footnoteMarks(html, fnOrder);
    };
    // Footnote definitions (`[^id]: text`) are lifted out of the flow and
    // rendered as a list at the end, in first-reference order; a definition
    // whose id matches a `sources[].id` links to that source's resource.
    const fnDefs: Record<string, string> = {};
    const lines: string[] = [];
    let scanFence = false;
    for (const line of md.split("\n")) {
      if (FENCE_RE.test(line)) scanFence = !scanFence;
      const m = !scanFence && FOOTNOTE_DEF_RE.exec(line);
      const def = !scanFence && /^ {0,3}\[([^\]^]+)\]:\s*<?([^>\s]+)>?\s*$/.exec(line);
      if (def) {
        const key = esc(def[1]).toLowerCase();
        if (!refs.has(key)) refs.set(key, esc(def[2]));
        continue;
      }
      if (m) fnDefs[m[1]!] = m[2]!.trim();
      else lines.push(line);
    }
    const out: string[] = [];
    let inFence = false;
    let fence: string[] = [];
    let list: { type: string; items: string[] } | null = null;
    /** Open display-math block: the delimiter that closes it + its lines. */
    let mathBlock: { close: string; lines: string[] } | null = null;
    let para: string[] = [];
    let tbl: string[] = [];
    // Format complete items and paragraphs so inline spans can cross soft wraps.
    const flushList = () => {
      if (list) {
        out.push(`<${list.type}><li>${list.items.map(inline).join("</li><li>")}</li></${list.type}>`);
        list = null;
      }
    };
    const flushPara = () => {
      if (para.length) {
        out.push(`<p>${inline(para.join(" "))}</p>`);
        para = [];
      }
    };
    const splitRow = (line: string) =>
      line
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split(/(?<!\\)\|/)
        .map((c) => c.trim().replace(/\\\|/g, "|"));
    const flushTable = () => {
      if (!tbl.length) return;
      const lines = tbl;
      tbl = [];
      const sep = lines.length > 1 ? splitRow(lines[1]) : null;
      if (!sep || !sep.every((c) => /^:?-+:?$/.test(c))) {
        // Not a real table (no delimiter row) — keep old paragraph behavior.
        for (const l of lines) para.push(l);
        flushPara();
        return;
      }
      const align = sep.map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : ""));
      const row = (tag: string, cells: string[]) =>
        cells
          .map((c, i) => `<${tag}${align[i] ? ` style="text-align:${align[i]}"` : ""}>${inline(c)}</${tag}>`)
          .join("");
      const head = `<thead><tr>${row("th", splitRow(lines[0]))}</tr></thead>`;
      const body = lines
        .slice(2)
        .map((l) => `<tr>${row("td", splitRow(l))}</tr>`)
        .join("");
      out.push(`<div class="tbl-wrap"><table>${head}${body ? `<tbody>${body}</tbody>` : ""}</table></div>`);
    };
    for (const line of lines) {
      if (mathBlock) {
        const end = line.indexOf(mathBlock.close);
        if (end < 0) {
          mathBlock.lines.push(line);
          continue;
        }
        mathBlock.lines.push(line.slice(0, end));
        out.push(tex(mathBlock.lines.join("\n").trim(), true));
        mathBlock = null;
        continue;
      }
      // Display math on its own block: $$…$$ or \[…\], opened and closed on
      // one line or spanning several. Checked before fences/lists so a body
      // that starts a line with $$ never falls through to paragraph text.
      const mOpen = math && !inFence && line.match(/^\s*(\$\$|\\\[)(.*)$/);
      if (mOpen) {
        flushTable();
        flushList();
        flushPara();
        const close = mOpen[1] === "$$" ? "$$" : "\\]";
        const rest = mOpen[2];
        const end = rest.indexOf(close);
        if (end >= 0) out.push(tex(rest.slice(0, end).trim(), true));
        else mathBlock = { close, lines: [rest] };
        continue;
      }
      if (/^(```|~~~)/.test(line)) {
        flushTable();
        flushList();
        flushPara();
        if (inFence) {
          out.push(`<pre><code>${esc(fence.join("\n"))}</code></pre>`);
          fence = [];
        }
        inFence = !inFence;
        continue;
      }
      if (inFence) {
        fence.push(line);
        continue;
      }
      if (/^\s*\|/.test(line) && line.trim().length > 1) {
        flushList();
        flushPara();
        tbl.push(line);
        continue;
      }
      flushTable();
      const h = line.match(/^(#{1,4})\s+(.*)/);
      if (h) {
        flushList();
        flushPara();
        out.push(`<h3>${inline(h[2])}</h3>`);
        continue;
      }
      const ul = line.match(/^\s*[-*]\s+(.*)/);
      const ol = ul ? null : line.match(/^\s*\d+[.)]\s+(.*)/);
      if (ul || ol) {
        flushPara();
        const type = ul ? "ul" : "ol";
        if (list && list.type !== type) flushList();
        list = list || { type, items: [] };
        list.items.push((ul || ol)![1]);
        continue;
      }
      if (list && /^\s{2,}\S/.test(line)) {
        list.items[list.items.length - 1] += " " + line.trim();
        continue;
      }
      if (!line.trim()) {
        flushList();
        flushPara();
        continue;
      }
      flushList();
      para.push(line);
    }
    // An unterminated display block still renders what it collected.
    if (mathBlock) out.push(tex(mathBlock.lines.join("\n").trim(), true));
    flushTable();
    flushList();
    flushPara();
    if (inFence) out.push(`<pre><code>${esc(fence.join("\n"))}</code></pre>`);
    const noted = [...fnOrder, ...Object.keys(fnDefs).filter((id) => !fnOrder.includes(id))];
    if (noted.length) {
      const items = noted.map((id) => {
        const src = sources.find((s) => s.id === id && typeof s.resource === "string" && s.resource);
        const res = src && typeof src.resource === "string" ? src.resource : null;
        const text =
          fnDefs[id] !== undefined
            ? inline(fnDefs[id]!)
            : src && typeof src.title === "string"
              ? esc(src.title)
              : esc(id);
        let link = "";
        if (res) {
          link = /^https?:\/\//.test(res)
            ? `<a href="${esc(res)}" target="_blank" rel="noopener">${esc(res)}</a>`
            : (pathLink(fromId, res) ?? `<span class="dim">${esc(res)}</span>`);
        }
        return `<li data-fn-target="${esc(id)}">${text}${link ? ` — ${link}` : ""}</li>`;
      });
      out.push(`<div class="footnotes"><ol>${items.join("")}</ol></div>`);
    }
    return out.join("");
  }

  /** Render a concept body; links resolve relative to the concept's id.
   *  `sources` (the concept's frontmatter list) lets footnotes resolve to
   *  their source resource (OKF §5.1). */
  const mdToHtml = (md: string, fromId: string, opts: { sources?: Record<string, unknown>[] } = {}) =>
    render(md, conceptDir(fromId), opts.sources ?? [], fromId);

  /** Render an embedded repo markdown file; links resolve relative to it. */
  const mdFileToHtml = (md: string, path: string) => render(md, path.split("/").slice(0, -1));

  return { mdToHtml, mdFileToHtml, autolinkPaths, resolveMd, resolveRepoFile, resolveFrom, pathLink };
}

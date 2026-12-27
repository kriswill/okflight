// Regenerate index.md files throughout the bundle (OKF SPEC §8:
// progressive disclosure — one directory level at a time).
//
// Preserve each index's frontmatter and introduction. The title and
// sections after the introduction are generated, not hand-maintained.

import { existsSync, readdirSync, readFileSync, lstatSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { loadContext } from "./config-cli";
import {
  fmToYaml,
  indexIntroduction,
  OKF_VERSION,
  parseDoc,
  parseFrontmatter,
  statusOf,
  str,
  titleFromSlug,
} from "./lib";

const { bundle, cfg } = loadContext();
const bundleName = basename(cfg.viz.bundle.dir);
const reserved = new Set(["index.md", "log.md", ...cfg.profile.reservedFiles]);

interface DirInfo {
  rel: string;
  summary: string;
}

const segment = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
function listDir(absDir: string) {
  const entries = readdirSync(absDir)
    .filter((e) => !e.startsWith(".") && e !== "_okflight")
    .sort();
  const dirs = entries.filter((e) => lstatSync(join(absDir, e)).isDirectory());
  const mds = entries.filter((e) => e.endsWith(".md") && !reserved.has(e) && lstatSync(join(absDir, e)).isFile());
  return { dirs, mds };
}

// Finish parsing the whole bundle before overwriting even the first index.
const planned = new Map<string, string>();
function planDir(relDir: string): DirInfo {
  const absDir = join(bundle, relDir);
  const { dirs, mds } = listDir(absDir);
  const children = dirs.map((d) => planDir(relDir ? `${relDir}/${d}` : d));

  const absIndex = join(absDir, "index.md");
  if (lstatSync(absIndex, { throwIfNoEntry: false })?.isSymbolicLink())
    throw new Error(`Refusing linked index: ${absIndex}`);
  const raw = existsSync(absIndex) ? readFileSync(absIndex, "utf8") : "";
  const { fm, fmError, body } = parseFrontmatter(raw);
  if (fmError) throw new Error(`index-gen: ${absIndex} frontmatter is malformed (${fmError}); fix it and re-run`);
  const { passage, summary, rewriteError } = indexIntroduction(body);
  if (rewriteError)
    throw new Error(
      `index-gen: ${rewriteError} in ${absIndex}; move the example into a closed, standalone fence and re-run`,
    );
  const eol = raw.split("\n", 1)[0]!.endsWith("\r") ? "\r\n" : "\n";

  const conceptLines = mds.flatMap((f) => {
    const doc = parseDoc(bundle, relDir ? `${relDir}/${f}` : f);
    if (!str(doc.fm, "type")?.trim()) return [];
    const title = str(doc.fm, "title") || titleFromSlug(f.replace(/\.md$/, ""));
    const desc = str(doc.fm, "description") || "";
    // Lifecycle (OKF §5.4) is liftable into the listing: a deprecated concept
    // stays listed (links and history) but says so before anyone opens it.
    const mark = statusOf(doc.fm) === "deprecated" ? " _(deprecated)_" : "";
    return `* [${title}](${segment(f)})${mark}${desc ? ` - ${desc}` : ""}`;
  });
  const dirLines = children.map((c) => {
    const name = c.rel.split("/").pop()!;
    return `* [${name}](${segment(name)}/index.md)${c.summary ? ` - ${c.summary}` : ""}`;
  });

  const isRoot = relDir === "";
  const parts: string[] = [];
  if (fm) {
    const header = raw.slice(0, raw.length - body.length);
    parts.push(header.endsWith("\n") ? header : header + eol);
  } else if (isRoot && !existsSync(absIndex) && !readdirSync(absDir).length)
    parts.push(fmToYaml({ okf_version: OKF_VERSION }));
  parts.push(`# ${isRoot ? bundleName : relDir.split("/").pop()!}${eol}`);
  if (passage) parts.push(passage + eol);
  if (conceptLines.length) parts.push(["## Concepts", "", ...conceptLines, ""].join(eol));
  if (dirLines.length) parts.push(["## Subdirectories", "", ...dirLines, ""].join(eol));

  planned.set(relDir ? `${relDir}/index.md` : "index.md", parts.join(eol));
  return { rel: relDir, summary };
}

planDir("");
for (const [rel, content] of planned) {
  writeFileSync(join(bundle, rel), content);
  console.log(`  ~ ${rel}`);
}
console.log("index-gen: done");

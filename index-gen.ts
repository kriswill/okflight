// Regenerate index.md files throughout the bundle (OKF SPEC §8:
// progressive disclosure — one directory level at a time).
//
// Hand-maintained parts are preserved on regeneration:
//   - the bundle-root index.md frontmatter (okf_version etc.)
//   - each index.md's "blurb": prose between the top of the body and the
//     first `# ` heading, used as the directory's description in its parent.
// Everything from the first heading down is regenerated.

import { existsSync, readdirSync, readFileSync, lstatSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { loadContext } from "./config-cli";
import {
  fmToYaml,
  indexBlurb,
  OKF_VERSION,
  parseDoc,
  parseFrontmatter,
  statusOf,
  str,
  titleFromSlug,
  type FM,
} from "./lib";

const { bundle, cfg } = loadContext();
const bundleName = basename(cfg.viz.bundle.dir);
const reserved = new Set(["index.md", "log.md", ...cfg.profile.reservedFiles]);

interface DirInfo {
  rel: string;
  blurb: string;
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

function existingBlurbAndFm(absIndex: string): { blurb: string; fm: FM | null; fmError: string | null } {
  if (!existsSync(absIndex)) return { blurb: "", fm: null, fmError: null };
  const { fm, fmError, body } = parseFrontmatter(readFileSync(absIndex, "utf8"));
  return { blurb: indexBlurb(body), fm, fmError };
}

function genDir(relDir: string): DirInfo {
  const absDir = join(bundle, relDir);
  const { dirs, mds } = listDir(absDir);
  const children = dirs.map((d) => genDir(relDir ? `${relDir}/${d}` : d));

  const absIndex = join(absDir, "index.md");
  if (lstatSync(absIndex, { throwIfNoEntry: false })?.isSymbolicLink())
    throw new Error(`Refusing linked index: ${absIndex}`);
  const { blurb, fm, fmError } = existingBlurbAndFm(absIndex);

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
    const firstSentence = c.blurb
      .split(/(?<=\.)\s/)[0]
      .replace(/\n/g, " ")
      .trim();
    return `* [${name}](${segment(name)}/index.md)${firstSentence ? ` - ${firstSentence}` : ""}`;
  });

  const isRoot = relDir === "";
  const parts: string[] = [];
  if (isRoot) {
    // The root frontmatter is preserved verbatim — if it won't parse, bail
    // rather than silently overwrite it with a stub.
    if (fmError) {
      console.error(
        `index-gen: ${cfg.viz.bundle.dir}/index.md frontmatter is malformed (${fmError}); fix it and re-run`,
      );
      process.exit(1);
    }
    if (fm) {
      const raw = readFileSync(absIndex, "utf8");
      parts.push(raw.slice(0, raw.length - parseFrontmatter(raw).body.length));
    } else if (!existsSync(absIndex) && !readdirSync(absDir).length) parts.push(fmToYaml({ okf_version: OKF_VERSION }));
  }
  parts.push(`# ${isRoot ? bundleName : relDir.split("/").pop()!}\n`);
  if (blurb) parts.push(blurb + "\n");
  if (conceptLines.length) parts.push(`## Concepts\n\n${conceptLines.join("\n")}\n`);
  if (dirLines.length) parts.push(`## Subdirectories\n\n${dirLines.join("\n")}\n`);

  writeFileSync(absIndex, parts.join("\n"));
  console.log(`  ~ ${relDir ? relDir + "/" : ""}index.md`);
  return { rel: relDir, blurb };
}

genDir("");
console.log("index-gen: done");

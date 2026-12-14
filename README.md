# okflight

[![Version](https://badgen.net/npm/v/@kriswill/okflight?color=green)](https://www.npmjs.com/package/@kriswill/okflight) [![FlakeHub](https://img.shields.io/endpoint?url=https://flakehub.com/f/kriswill/okflight/badge)](https://flakehub.com/flake/kriswill/okflight) [![License](https://badgen.net/npm/license/@kriswill/okflight)](LICENSE)
[![ci](https://github.com/kriswill/okflight/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kriswill/okflight/actions/workflows/ci.yml)
[![release](https://github.com/kriswill/okflight/actions/workflows/release.yml/badge.svg)](https://github.com/kriswill/okflight/actions/workflows/release.yml)

`okf` — a CLI for maintaining an [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)
knowledge bundle: `scaffold` stubs catalog docs from the repo sources, `index`
regenerates progressive-disclosure `index.md` listings, `validate` checks
spec/profile conformance and links, `migrate` upgrades older bundles to v0.3,
and `viz` renders the bundle as a
self-contained interactive 3D graph (single offline HTML file — Svelte 5 viewer
around Three.js glow spheres, bundled at generation time by `Bun.build`).
Since minification strips the bundled libraries' copyright headers and their
MIT/zlib terms require notices to accompany redistributed copies, `viz` embeds
each runtime dependency's LICENSE text (collected from `node_modules` at build
time) in the page — see the "Licenses" tab in the viewer's About modal, which
also carries okflight's own MIT notice (the embedded viewer app is okflight
code) and links back to this project.

### LaTeX math (opt-in)

Concept bodies may carry LaTeX — inline `$…$` or `\(…\)`, display
`$$…$$` or `\[…\]` (single line or a multi-line block). `viz` typesets it
with [KaTeX](https://katex.org/), MathML layer included so copy-paste and
screen readers get the formula. Because the renderer plus its inlined woff2
fonts add about 1.3 MB to every `viz.html`, math is **off by default**;
turn it on either way:

```toml
[display]
math = true          # okflight.toml — every build of this workspace
```

```sh
okf viz --math       # one run, whatever the TOML says
```

With math off the page carries no KaTeX code, stylesheet, fonts or license
notice, and the delimiters stay literal text — nothing is stripped, so a
bundle that later enables math renders the same source. Dollar amounts in
prose (`$5 to $10`) and anything inside code spans or fences are never
treated as math either way.

okf operates on a **workspace**: the nearest directory at or above cwd holding
an `okflight.toml` (the pre-rebrand name `okf.toml` is still discovered, with a
rename nudge), else the git toplevel (zero-config mode). `okf init [--dir=<d>]`
bootstraps a fresh workspace — a commented starter `okflight.toml` plus the
bundle skeleton (`<d>/index.md`, `<d>/log.md`); it never overwrites. `okf setup`
is the guided superset — see "Integrating into a repo" below. **Git is optional** —
`[vcs] provider = "auto"|"git"|"none"` selects the version-control adapter
(auto = git when the root is a git toplevel); the `none` provider walks the
filesystem (minus `[vcs] ignore` globs), stamps mtime dates, and skips commit
links, so any directory tree — no VCS at all — can host a bundle.

### OKF v0.3: provenance, trust, lifecycle, attestation

The v0.3 spec makes an agent-maintained corpus self-describing through a few
optional frontmatter families, and okflight reads all of them:

- **`generated: { by, at }`** — who wrote the content and when (supersedes
  the v0.1 `timestamp`; `validate` still reads a legacy `timestamp` and
  nudges you to `okf migrate`). `by` is an **actor** — `human:<id>`,
  `team:<id>`, `process:<id>`, another `<scheme>:<id>`, or `<producer>/<version>`.
- **`verified`** — one `{ by, at }` or a list of them. `validate` accepts
  both; the viewer derives the **trust tier** (unverified /
  machine-confirmed / human-reviewed — a `human:` verifier is what lifts it).
  Only events at or after `generated.at` count. Without `generated`, all valid
  events count. Older reviews remain visible as history.
- **`status`** (`draft` | `stable` | `deprecated`, default stable) and
  **`stale_after`** (an absolute instant): `index` marks deprecated concepts
  in listings, `validate` warns once content is past due, and the viewer
  shows a stale badge.
  Deprecated concepts can name their replacement with `superseded_by`.
  Date-only values mean midnight UTC; date-times need an explicit offset.
- **`sources`** — the materials a concept derives from (`resource` required;
  `id`, `title`, and the credibility signals `author`, `usage_count`,
  `last_modified`, framed by a sibling `usage_window`). Per-claim
  attribution is a markdown footnote whose label is a `sources[].id`
  (`…as documented.[^ga4-schema]`); `validate` checks every footnote keys
  into `sources`, and the viewer renders footnotes linked to their source.
- **`type: Attested Computation`** — a sanctioned computation as its own
  concept: `runtime` (required), typed `parameters`, the computation inline
  under a `# Computation` fence or in a file named by `computation`, plus
  `executor { resource, receipt }` and `attester { resource }`. `validate`
  checks the contract; `viz` embeds the referenced files and links them from
  the panel.

`viz` adds two built-in lenses when a bundle uses them — **status** and
**trust** — beside any `[facet.*]` you define (a workspace facet of the same
name wins). Root `index.md` metadata (`title`, `description`, `license`)
travels with the bundle. Markdown without a nonempty `type` is not a concept.

### Upgrade an existing bundle

Start from a clean checkout or a backup. Run these commands in the workspace:

```sh
okf migrate                 # preview; no files written
okf migrate --write         # apply after reviewing the plan
okf validate --spec         # OKF v0.3 conformance only
okf index                   # regenerate listings if managed by OKFlight
okf validate                # also enforce workspace quality policy
```

`migrate` accepts v0.1, v0.2 and unversioned bundles. For v0.1 and
unversioned documents it converts `timestamp` to `generated` and moves
simple linked citation items into `sources`. Set `--actor=human:your-id` to
identify the original author where appropriate; otherwise `[scaffold] actor`
or `okflight/<version>` supplies `generated.by`. Review unversioned bundles
carefully if `Citations` is an ordinary heading rather than legacy metadata.

Paths resolve relative to the document first. If an old path worked only
from the bundle root, migration adds `/` to preserve its target. Unresolved
paths stay unchanged. Verification history is never refreshed by migration.

The command preflights the whole bundle. If a filtered-out concept needs
changes, it stops rather than editing outside the configured selection or
stamping a partially migrated bundle. After preflight it writes
one file at a time, updating or creating the root `index.md` last. A disk
error can leave earlier edits in place. Inspect the diff before retrying.
Unknown versions are refused; a v0.3 bundle is a no-op.

### Workspace configuration

All commands read that one optional config file (strict-validated; malformed
config fails the command): `[bundle] dir` sets the bundle root (default
`knowledge/`), `[profile]` tunes validation policy (`required-fields`,
`recommended-fields` — default `title`, `description`, `generated` —
`reserved-files`, `rooted-links = "error"|"allow"` for body links,
`repo-links = "check"|"ignore"|"forbid"` — defaults reproduce the stock
OKF-plus-reference-tooling behavior), `[vcs]` adds `url` and
`commit-url-template = "{url}/commit/{hash}"` for forge-agnostic revision
links, and the remaining sections drive the viz viewer. Facet filter lenses
can classify concepts via `[facet.<name>.classify]` — the built-in
`nix-optional-attrs` parser or `provider = "command"` running any repo
script that prints a JSON name→value map.

`okf scaffold` runs the workspace's own metadata pass: `[scaffold] script`
(a TS/JS module dynamically imported; its default export receives the
injected `ScaffoldContext` API from `scaffold-api.ts` — emit with
idempotence/`--force`, VCS timestamps, comment extraction, text helpers) or
`command` (any argv, `OKF_*` env), plus declarative `[[scaffold.collect]]`
entries (glob + templates with `{name}`/`{Title}`/`{path}`/… placeholders,
validated at load) for repos with simple needs. It is a bun/TypeScript
project run from source — no compile step.

## Outputs

- `packages.<system>.okf` (= `default`) — the CLI: sources + vendored
  `node_modules` in the store, wrapped as `bin/okf` (`bun run --prefer-offline
  --no-install …` with git on PATH). Systems: `aarch64-darwin`, `aarch64-linux`,
  `x86_64-linux`.
- `checks.<system>.test` — the viewer unit tests (`bun test`) run offline
  against the vendored deps.
- `devShells.<system>.default` — bun + git for hacking on okf standalone.

## Consuming from a parent flake

```nix
inputs.okf = {
  url = "github:kriswill/okflight";
  inputs.nixpkgs.follows = "nixpkgs";
  inputs.flake-parts.follows = "flake-parts";
};
```

then re-export `inputs.okf.packages.${system}.okf` from the parent's packages
module. `follows` makes the parent build against the parent's nixpkgs; the
lock here only governs standalone builds (`nix build .#okf`), so drv paths
may legitimately differ between the two. Advance the parent's pin with
`nix flake update okf`. While this repository is private, either consume it
as `git+ssh://git@github.com/kriswill/okflight.git` with an SSH key
authorized for the repo (auth rides the SSH agent — e.g. 1Password,
enclave-gated, no token at rest), or keep the `github:` form and set
`access-tokens = github.com=<token>` in `nix.conf`.

A vendored copy (or in-tree checkout) works too via a relative-path input
(`url = "./path/to/okflight"`) — edits then flow through on the next
evaluation, no lock bump needed.

## Integrating into a repo (`okf setup`)

`okf setup` is the guided wizard that makes a repository receive okflight —
interactive on a TTY (Enter accepts every default), flag-driven for agents
and CI (`--yes` plus `--dir=`/`--title=`/`--skills-dir=`/`--no-skill`/
`--no-scripts`/`--no-gitignore`). It writes, and never overwrites:

- `okflight.toml` — the commented starter config (as `init` does), with
  `[scaffold] script` pre-wired when the scripts starter is chosen;
- the bundle skeleton — `<dir>/index.md`, `<dir>/log.md`;
- `.agents/skills/knowledge-bundle/SKILL.md` — an agent skill teaching the
  bundle-maintenance loop (when to scaffold/index/validate, entry quality
  bar, decision-record template), with the bundle dir substituted in; point
  `--skills-dir=` at `.claude/skills` (or symlink) for Claude Code;
- `<dir>/_okflight/scripts/` — the repo-owned metadata pass: a starter
  `main.ts` (run by `okf scaffold` with the injected `ScaffoldContext`) plus
  the vendored `scaffold-api.d.ts` type surface, so the scripts typecheck
  with no okflight checkout at runtime. The `_` prefix keeps the directory
  out of the bundle walk;
- a `.gitignore` entry for the generated `<dir>/viz.html`.

The installed templates live in this repo's `templates/`; a test keeps the
vendored `scaffold-api.d.ts` member-for-member in sync with
`scaffold-api.ts`. If setup finds a `flake.nix` it prints the
`inputs.okf` wiring as a next step (it never edits your flake).

## Adopting okf in any repo (no Nix required)

okf is published to npm as
[`@kriswill/okflight`](https://www.npmjs.com/package/@kriswill/okflight) —
scoped because the registry's typosquat guard reserves the bare name's
neighborhood for `inflight` — shipping these TypeScript sources as-is plus
one node-compatible launcher (`bin/okf.mjs`, the only non-`.ts` code in the
package):

```sh
bunx @kriswill/okflight setup   # guided integration (or `init` for the bare skeleton)
npx @kriswill/okflight setup    # identical — no bun preinstalled required, see below
```

okf runs on Bun ≥ 1.3.13 (`Bun.TOML`, `yaml` for frontmatter, `Bun.Glob`, and `okf viz` invokes `Bun.build` +
the Svelte plugin at generation time), so the launcher re-execs through a
bun: first the one on `PATH`, else the [`bun` npm
package](https://www.npmjs.com/package/bun) that installs alongside as an
`optionalDependency` — which is what makes plain `npx @kriswill/okflight`
work with no prerequisites (`--no-optional` skips the ~90 MB and the launcher
then explains itself). Under `bunx --bun` it imports the CLI in-process with
no re-exec at all. Installed commands are unscoped either way: `okf` and
`okflight` both land on PATH. Publishing is `npm publish` from a clean
checkout — there is no build step (publishConfig pins public access).

Working from a clone works the same way (also how nix consumers hack on it):

```sh
git clone https://github.com/kriswill/okflight ~/src/okflight
cd ~/src/okflight && bun install      # once; vendors the viz viewer deps
cd ~/src/your-project
bun ~/src/okflight/okf.ts setup       # guided integration
bun ~/src/okflight/okf.ts validate && bun ~/src/okflight/okf.ts viz
```

Any language, any domain, git or no VCS at all (`[vcs] provider = "none"`).
Wire your own metadata pass via `[scaffold]` (script with the injected
`ScaffoldContext` API, any-language `command`, or declarative
`[[scaffold.collect]]` globs).

## Dependency vendoring (the FOD hash)

`node_modules` is a fixed-output derivation running `bun install
--frozen-lockfile --omit=optional` (no bun packaging helper exists in nixpkgs;
this mirrors its `opencode`/`helix-gpt` packages). With optionals omitted —
the only one is the `bun` npm package backing the npx fallback, which the nix
wrapper has no use for — the installed tree is pure JS with no
os/cpu-conditional packages, so **one hash serves all platforms**. When
`bun.lock` changes (or a
nixpkgs bump changes bun and the install layout shifts — the failure is a loud
hash mismatch), refresh it:

1. In `package.nix`, set the FOD's `outputHash = lib.fakeHash;`
2. `nix build .#okf.node_modules` — copy the `got:` sha256 back in.

## Development

A consuming repo can wrap a checkout of this working tree
(`bun path/to/okflight/okf.ts`) for live edits with no rebuild; nix
consumers get the pinned store build. Standalone:

```sh
nix develop            # or any ambient bun
bun install
bun test
bun okf.ts help
```

**Dev-tree only** (not available from the nix-built package):

- `okf viz --perf` — needs a locally installed Chrome (puppeteer-core).

`okf viz --check` typechecks the project with `bun check` (bun ≥ 1.4.3), then
runs svelte-check over the `.svelte` components, which `bun check` doesn't
read. svelte-check only runs once `bun check` is clean. Both are available in
the dev tree and the nix-built package.

For plain-TS iteration, run `bun check` on its own (about 50 ms; checks
everything but `.svelte` files).

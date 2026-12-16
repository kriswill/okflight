# OKFlight reference

This guide describes OKFlight v0.6.0 (OKF v0.3). For v0.5.0, see [the tagged README](https://github.com/kriswill/okflight/blob/v0.5.0/README.md). For a first graph, start with the [quick start](https://kris.net/okflight/#start).

## Workspace

Run `okf init` to create a minimal workspace or `okf setup` to add repository integration. Neither replaces existing notes. `okf setup` can add an ignore rule for the generated viewer, an agent skill and a TypeScript scaffold starter. Run `okf help setup` for noninteractive options.

OKFlight looks for `okflight.toml` in the current directory and its parents, then falls back to the Git root. Rename a legacy `okf.toml` rather than keeping both. Git is optional.

```toml
[bundle]
dir = "knowledge"
include = ["**/*.md"]
exclude = ["archive/**"]
link-fields = ["related"]

[display]
title = "Operations guide"
math = true

[vcs]
provider = "none"
```

- `include` and `exclude` select files for the viewer and profile validation. Exclusions win for concept discovery. A selected note can still embed a referenced attachment from an excluded directory. `link-fields` adds graph edges from named frontmatter fields.
- `[vcs] provider` accepts `auto`, `git` or `none`. Without Git, OKFlight uses file modification times and omits commit links. Use `url` and `commit-url-template` for a custom forge.
- `[profile]` controls `required-fields`, `recommended-fields`, `reserved-files`, `rooted-links` (`error` or `allow`) and `repo-links` (`check`, `ignore` or `forbid`). `okf validate --strict` treats warnings as failures. `okf validate --spec` checks the whole bundle against the format rather than enforcing those preferences. `--spec` ignores `--strict`.
- `[facet.<name>]` adds viewer filters. A classifier can read Nix `optionalAttrs` or run a configured command that prints a JSON map. Only run commands in workspaces you trust.

## Write and maintain notes

A concept is a Markdown file with a nonempty `type` in YAML frontmatter. `index.md` and `log.md` are reserved. `okf index` regenerates listings. Keep hand-written introductions below the title and before the first section. Root metadata can include `okf_version`, `title`, `description` and `license`.

Use ordinary Markdown links. `../policies/hold.md` starts from the note's directory; `/policies/hold.md` starts from the bundle root. Both are legal in OKF. The default profile requires relative body links. Encode spaces as `%20`.

| Field | Meaning |
| --- | --- |
| `generated` | Last meaningful edit, for example `{ by: human:lee, at: 2026-06-08T18:08:00Z }`. |
| `verified` | One `{ by, at }` event or a list. Only checks at or after `generated.at` count. Without `generated`, all valid checks count. If `generated.by` is valid but `generated.at` is missing or invalid, none count. A current `human:` check earns human-reviewed status. Other actors, including `team:`, count as machine checks. |
| `status` | `draft`, `stable` (default) or `deprecated`. Use `superseded_by` to link a replacement for a deprecated note. |
| `stale_after` | When to check the note again. Date-only values mean midnight UTC. Date-times need an offset. |
| `sources` | Each source needs `resource`. Give it an `id` to match a footnote such as `[^timetable]`. Put commit hashes in the body. |

For `type: Attested Computation`, describe the runtime, typed parameters, computation and attestation contract. OKFlight checks the description and displays references; it does not run or certify the computation. See [OKF §10](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md#10-attested-computations).

## Generate notes from source

`okf scaffold` runs the metadata pass you configure. Choose a `[scaffold] script` (a TypeScript or JavaScript module whose default export receives [ScaffoldContext](../scaffold-api.ts)) or a `command` (an argument list, with `OKF_*` environment variables). Use `[[scaffold.collect]]` for declarative glob and template mappings. Review generated stubs before committing. `--force` can overwrite work.

## Share the viewer

`okf viz` creates `knowledge/viz.html` by default. The page includes the notes, referenced files selected for embedding, viewer code and license notices. You can open it without a server. External links still require a connection. Check the snapshot before publishing it.

For LaTeX, use `okf viz --math` once or enable `[display] math = true`. Write inline math as `$…$` or `\(…\)` and display math as `$$…$$` or `\[…\]`. The optional KaTeX renderer and fonts add about 1.3 MB. Without math support the delimiters stay visible.

## Migrate to OKF v0.3

Use OKFlight v0.6.0 or later. Check your version with `okf version`. Start from a clean checkout or backup.

```sh
okf migrate                 # preview only
okf migrate --write         # apply the reviewed plan
okf validate --spec
okf index                   # only if OKFlight manages your listings
okf validate
```

Migration accepts v0.1, v0.2 and unversioned bundles. For v0.1 and unversioned notes it moves `timestamp` to `generated` and simple links from a Citations list to `sources`. Review unversioned headings carefully. Set `--actor=human:lee` only if Lee wrote the original material. Otherwise the actor defaults to `[scaffold] actor` or `okflight/<version>`.

Paths that relied on a legacy root fallback gain a leading `/`. Unresolved paths and verification dates stay unchanged. A filtered-out concept that needs edits blocks the upgrade. OKFlight preflights the bundle, then writes one file at a time and stamps the root index last. If a write fails, inspect the diff before retrying. Unknown versions are refused; v0.3 needs no migration.

## Nix

Run `nix run github:kriswill/okflight -- help` for the default branch or use a [FlakeHub release](https://flakehub.com/flake/kriswill/okflight). Supported systems: `aarch64-darwin`, `aarch64-linux` and `x86_64-linux`.

```nix
inputs.okf = {
  url = "github:kriswill/okflight";
  inputs.nixpkgs.follows = "nixpkgs";
  inputs.flake-parts.follows = "flake-parts";
};
```

Use `inputs.okf.packages.${system}.okf` in the parent flake. Omit `follows` for inputs the parent does not provide. Run `nix flake update okf` to advance the pin. The package includes Bun and vendored dependencies; `checks.<system>.test` runs the suite offline.

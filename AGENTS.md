# Working on OKFlight

OKFlight runs TypeScript directly under Bun. The CLI entry point is `okf.ts`. The Svelte viewer lives in `viz-app/`; `viz.ts` builds the self-contained page. Keep field semantics shared between the CLI and viewer in `viz-app/okf-fields.ts`.

## Run from source

Use `nix develop` or a recent Bun with Git. `bun check` needs Bun 1.4.3 or later.

```sh
bun install --frozen-lockfile
bun okf.ts help
bun test
bun okf.ts viz --check
bun fmt --check
```

To use the checkout in another workspace, run `bun /absolute/path/to/okflight/okf.ts validate` there. Keep experiments in disposable bundles. Never run a write migration on someone else's notes as a test.

## Check your change

- Add a regression test for behavior changes. Use `test/` for CLI behavior and `viz-app/` for viewer units. Treat Markdown in `test/fixtures/` as test inputs, including deliberately invalid examples.
- For viewer changes, run `bun viz-e2e-cards.ts` and `bun viz-e2e-graph.ts` with `PUPPETEER_EXECUTABLE_PATH` pointing at a WebGL 2 capable Chromium browser. Preserve offline use and third-party notices. `bun okf.ts viz --perf` also needs a local browser and development dependencies.
- For setup changes, check `test/setup.test.ts`. Keep the shipped scaffold declarations in `templates/scaffold/` aligned with `scaffold-api.ts`.
- For packaging changes, run `nix flake check` and `nix build .#okf`. Inspect `bun pm pack --dry-run` for npm file coverage.

## Refresh vendored dependencies

When `bun.lock` or the Bun install layout changes, cached Nix builds can hide an old dependency tree. Temporarily set `outputHash = lib.fakeHash;` in `package.nix`. Run `nix build .#okf.node_modules`, replace the placeholder with the reported `got:` hash, then run the build again and verify with `nix build .#okf.node_modules --rebuild`. Commit the real hash alongside the lockfile.

## Documentation

Keep the [quick start](https://kris.net/okflight/#start) usable with the published CLI. Label unreleased features in the [reference](docs/reference.md). The [site](docs/index.html) uses the [railway example](docs/example/knowledge/index.md). From `docs/example/`, run `bun ../../okf.ts validate --strict` and `bun ../../okf.ts viz`. Publish the site page with `docs/dotfiles.webp` beside it, and the generated `knowledge/viz.html` as `demo.html`, with the repository license. Do not commit generated HTML to the source branch.

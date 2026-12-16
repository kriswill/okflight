# OKFlight

[![Version](https://badgen.net/npm/v/@kriswill/okflight?color=green)](https://www.npmjs.com/package/@kriswill/okflight) [![FlakeHub](https://img.shields.io/endpoint?url=https://flakehub.com/f/kriswill/okflight/badge)](https://flakehub.com/flake/kriswill/okflight) [![License](https://badgen.net/npm/license/@kriswill/okflight)](LICENSE)
[![ci](https://github.com/kriswill/okflight/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kriswill/okflight/actions/workflows/ci.yml)
[![release](https://github.com/kriswill/okflight/actions/workflows/release.yml/badge.svg)](https://github.com/kriswill/okflight/actions/workflows/release.yml)

Turn linked Markdown notes into a single HTML file you can search, explore and share offline.
OKFlight checks the links, builds directory indexes and shows how a decision connects to the evidence behind it. Your source stays in plain text.

[Open the railway demo](https://kriswill.github.io/okflight/demo.html#c/board) · [Getting started](https://kriswill.github.io/okflight/) · [Reference](docs/reference.md)

Start on the departure board. Why did the 18:10 leave at 18:14? Follow the decision to the ferry arrival and the five-minute rule. [Read the five source notes](docs/example/knowledge/index.md) to see how the graph works.

## Explore a real repository

[Browse the dotfiles bundle](https://kris.net/dotfiles/) to see how a Nix configuration supports both macOS and NixOS. Start with [Add a Feature Module](https://kris.net/dotfiles/#c/playbooks/add-module), compare [Cross-OS Module Twins](https://kris.net/dotfiles/#c/patterns/cross-os-module-twins), or follow [Add a Custom Package](https://kris.net/dotfiles/#c/playbooks/add-package).

[![The dotfiles cards view connects the repository index to decisions, hosts, modules and playbooks.](docs/dotfiles.webp)](https://kris.net/dotfiles/)

This snapshot shows 336 concepts and 1,585 links.

## Install

```sh
npm install -g @kriswill/okflight
okf version
```

Both `okf` and `okflight` run the same CLI. With npm's default optional dependencies, you don't need to install Bun separately. For one-off use, replace `okf` with `npx @kriswill/okflight` or `bunx --bun @kriswill/okflight`.

**Version note:** The published `0.5.0` release targets OKF v0.2. The `main` branch targets [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md). The quick start works with both. Use [a checkout](AGENTS.md) for v0.3 migration and `validate --spec`.

## Make your first graph

Run `okf init` in an empty directory. It creates `okflight.toml` and a `knowledge/` directory. Save these two files there.

**`knowledge/board.md`**

```markdown
---
type: Reference
title: Departure board
description: The 18:10 left at 18:14.
---
The dispatcher [held the train](hold.md) for ferry passengers.
```

**`knowledge/hold.md`**

```markdown
---
type: Decision
title: Hold the train
description: Wait for the last ferry connection.
---
The ferry docked at 18:11. The walk to the platform takes three minutes.
```

```sh
okf index
okf validate
okf viz
```

Open `knowledge/viz.html` in a WebGL 2 browser. Select **Departure board**, then follow the link to **Hold the train**. The example omits the optional `generated` field, so validation warns about it. Add the real author and edit time to your own notes.

Share the HTML file with anyone who should see the notes and embedded files. Review its contents first. Edit the Markdown and run `okf viz` again to refresh the snapshot.

## Work in an existing repository

- Run `okf setup` for the guided setup, including an optional agent skill and scaffolding scripts. Use `okf init` for just the config and bundle skeleton.
- Run `okf help` or `okf help viz` to inspect commands and flags.
- See the [reference](docs/reference.md) for configuration, Nix, math, review history and migration. See [AGENTS.md](AGENTS.md) for development and testing.

[MIT license](LICENSE) · [Report a bug](https://github.com/kriswill/okflight/issues/new)

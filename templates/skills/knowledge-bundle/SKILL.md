---
name: knowledge-bundle
description: Maintain the {bundle}/ knowledge bundle when components, decisions or procedures change. Use to write notes, check links, rebuild indexes or regenerate the viewer.
---

# Maintain {bundle}/

Read `okflight.toml` and, if present, `{bundle}/okf-profile.md`. Follow the project's naming and layout conventions. Keep notes in [Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md).

## Update the relevant notes

- For a new component, run `okf scaffold` if configured. Replace stubs with the details someone maintaining the component would need. Avoid `--force` unless replacing existing work is intentional.
- For a decision, explain the constraint, the choice and the consequence. Link affected concepts using relative Markdown paths. Put commit hashes in the body.
- For a retired concept, keep the old path, set `status: deprecated` and point `superseded_by` at its replacement. Check incoming links.
- Record changes in the owning directory's `log.md` under `## YYYY-MM-DD`, newest first. Use the root log for bundle-wide changes.

{scaffold-note}

## Write a decision

Adapt this example. Replace the author, timestamp and paths with real values.

```markdown
---
type: Decision
title: Keep the old endpoint during migration
description: Existing clients need one release to switch to the new URL.
status: stable
generated: { by: human:lee, at: 2026-06-08T12:00:00Z }
---

## Context

The [client](../components/client.md) updates monthly.

## Decision

Serve both endpoints for one release. Check traffic before retiring the old URL.
```

Use `generated` for the last meaningful edit. Use the actual actor, such as `human:<id>` or `<producer>/<version>`. Record `verified` only after a real check. Keep earlier checks as history. Give each cited source a `resource` and an `id` matching the footnote label, for example `[^policy]`.

## Check the result

Run commands from the workspace. Review the diff before committing.

```sh
okf index            # rebuild listings; preserve the introductory blurb
okf validate         # check links and workspace policy
okf validate --spec  # check OKF v0.3 independently of profile rules
okf viz              # rebuild the offline viewer when needed
```

Keep generated HTML out of commits unless the project explicitly publishes it. Check embedded content before sharing. For an older bundle, preview `okf migrate` and get approval before `--write`.

---
name: release-procedure
description: Prepare, ship and verify this project's release (dev -> main). Use from /release or when the user asks to ship, publish or deploy. The procedure section is filled in with the real, tested commands the first time you ship.
---

# Ship a release

## Rules (always)

- **Version source of truth:** the manifest of the chosen stack. A release declares `patch`, `minor` or `major` and updates the manifest and `CHANGELOG.md`.
- **Every merge to `main` is a release.** The release workflow validates the declared version and publishes or deploys. Release workflows do not run for `dev`.
- A `v<version>` tag is created on the merged `main` commit **only** if the ecosystem requires one; it must match the manifest.
- **A release PR carries its docs.** Version bump, changelog and every doc the release makes stale land in the release PR itself.
- Resolve every tool/action version live while wiring the workflow. Never from memory.
- This is a **public** project: publish only to public registries/hosting you control, with narrowly scoped credentials, checksums or signatures for downloadable binaries, and provenance where the registry supports it.

## Procedure: NOT YET FILLED IN

The stack is chosen at `/bootstrap`. The first time you ship, replace this section with the exact steps that **worked**, including:

1. How to bump the version and write the changelog.
2. The check command(s) that must pass (`node .claude/hooks/run-checks.mjs release`).
3. How the `dev` -> `main` promotion PR is opened and what the release workflow does after merge.
4. How to verify from a clean install/deployment.
5. **Recovery:** how to revert, yank/deprecate, or roll back a bad release.

Only commands that were actually run belong here.

## Skeleton to adapt

```text
1. Declare patch|minor|major; update <manifest> and CHANGELOG.md.
2. node .claude/hooks/run-checks.mjs release
3. Open the dev -> main promotion PR; the human merges it.
4. Verify the automatic publish/deploy. Tag only if the ecosystem requires it.
5. Verify from a clean install or deployment check: <stack-specific verification>.
6. Move shipped issues to stage:released; set the phase back to build.
```

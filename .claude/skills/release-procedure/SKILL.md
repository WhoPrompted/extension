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

## Procedure: DRAFT (not yet shipped; replace with what actually worked on the first release)

Stack: VS Code extension, manifest = `package.json` (`version`). No git tag is required by the Marketplace; tag `v<version>` anyway
only if the release workflow needs it.

1. Declare patch|minor|major: `npm version <bump> --no-git-tag-version`; add the `CHANGELOG.md` entry.
2. `node .claude/hooks/run-checks.mjs release`
3. `npm run package` builds `whoprompted-<version>.vsix` (verified at bootstrap, 2026-12-09: 8 files, ~5 KB).
4. Open the dev -> main promotion PR (merge commit); the human merges it.
5. Publish (not yet run, credentials not set up):
   - Marketplace: `npx vsce publish --no-dependencies --packagePath whoprompted-<version>.vsix` with `VSCE_PAT`
     (publisher `WhoPrompted` must exist first).
   - Open VSX: `npx ovsx publish whoprompted-<version>.vsix -p $OVSX_PAT`.
6. Verify from a clean install: `code --install-extension whoprompted-<version>.vsix`, run "WhoPrompted: Show status".
7. Recovery: publish a fixed patch version to both registries and revert the bad change on `main` via PR.
   Unpublish/deprecate options on each registry are unverified: check them before relying on them.
8. Move shipped issues to stage:released; set the phase back to build.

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

## Prerequisites (human, once, before the first release; ADR 0009)

Never paste a token into an issue, a PR, a commit or a chat; it goes only into the secret form.

- **P1. Open VSX namespace.** Create an Open VSX access token (open-vsx.org, signed in with GitHub, Settings, Access Tokens). Then
  `npx ovsx create-namespace PrakashSewani -p <token>` (the string must match the publisher exactly, case included) and
  `npx ovsx verify-pat PrakashSewani -p <token>`. For the verified badge, request a claim by opening an issue on `EclipseFdn/open-vsx.org`.
  The namespace exists (created 2026-12-10). It stays unverified until the claim `EclipseFdn/open-vsx.org#17039` is granted.
- **P2. Marketplace token.** An Azure DevOps PAT for the existing publisher `PrakashSewani` (scope: Marketplace, Manage; organization: all accessible).
- **P3. Repository secrets.** In `WhoPrompted/extension` (Settings, Secrets and variables, Actions) add `VSCE_PAT` and `OVSX_PAT`.
  Repository secrets are not shared with ClassSpy; add them here.

## Procedure (first run: 1.0.0 on 2026-12-10)

Stack: VS Code extension, manifest = `package.json` (`version`). Identity `PrakashSewani.whoprompted` on both stores. The tag `v<version>` is required: the publish workflow is triggered by the GitHub release and fails unless the tag equals `v<package.json version>` and its commit is on `main`.

1. Declare patch|minor|major: `npm version <bump> --no-git-tag-version`; add the `CHANGELOG.md` entry.
2. `node .claude/hooks/run-checks.mjs release`
3. `npm run package` builds `whoprompted-<version>.vsix` (do not commit it). Check the listing before you go on (AGENTS.md, *Marketplace listing*): `npx vsce ls --no-dependencies` lists only `dist/`, README, CHANGELOG, LICENSE, `package.json` and the icon; the `.vsix`'s `extension.vsixmanifest` has `Tags` and `Categories` filled; the README has no maintainer-only section. Optional dry run: Actions, "publish", Run workflow (`workflow_dispatch` only packages and uploads the artifact).
4. Open the dev -> main promotion PR; the human merges it with a **merge commit**. The 1.0.0 promotion (#42) was squash-merged by mistake, so `main` left `dev`'s history.
   The first back-merge (#43) was squash-merged too and did not fix it; the fix is #60 (`main` into `dev`, merge commit, no file changes). If the web UI fails or defaults to squash, use
   `gh api -X PUT repos/WhoPrompted/extension/pulls/<n>/merge -f merge_method=merge -f sha=<dev head sha>`. Check with `git merge-base --is-ancestor origin/dev origin/main`.
5. `gh release create v<version> --target <main merge sha> --title v<version> --notes-file <the CHANGELOG entry>` starts `.github/workflows/publish.yml`:
   `package` builds the `.vsix`, then `marketplace` and `openvsx` publish that same file (about a minute for 1.0.0). If one fails, re-run only that job (`--skip-duplicate` makes it safe).
6. Verify:
   - The Marketplace serves the CI artifact: `gh run download <run id> -D <dir>` and
     `curl -sL --compressed https://marketplace.visualstudio.com/_apis/public/gallery/publishers/PrakashSewani/vsextensions/whoprompted/<version>/vspackage`
     give the same `shasum -a 256` (identical for 1.0.0).
   - A new Marketplace extension is verified by Microsoft before VS Code can install it; until then `code --install-extension` says "not found".
   - Open VSX: `ovsx publish` prints "Published", but the listing (`https://open-vsx.org/api/PrakashSewani/whoprompted`) stays 404 until the namespace claim is granted.
   - Then, from a clean install: first **uninstall any local `WhoPrompted.whoprompted` build** (it is a different extension that registers the same commands),
     install `PrakashSewani.whoprompted` and run "WhoPrompted: Manage agent hooks". `code --extensions-dir <tmp> --user-data-dir <tmp> --install-extension PrakashSewani.whoprompted` keeps the check off your real profile.
7. Recovery: publish a fixed patch version to both registries and revert the bad change on `main` via PR.
   Unpublish/deprecate options on each registry are unverified: check them before relying on them.
8. Move shipped issues to stage:released; set the phase back to build.

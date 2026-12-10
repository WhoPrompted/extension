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
  Until the namespace is granted (the claim is `EclipseFdn/open-vsx.org#17039`), the `openvsx` publish job fails by design. The `marketplace` job does not depend on it and still publishes.
- **P2. Marketplace token.** An Azure DevOps PAT for the existing publisher `PrakashSewani` (scope: Marketplace, Manage; organization: all accessible).
- **P3. Repository secrets.** In `WhoPrompted/extension` (Settings, Secrets and variables, Actions) add `VSCE_PAT` and `OVSX_PAT`.
  Repository secrets are not shared with ClassSpy; add them here.

## Procedure: DRAFT (workflow built in #8, not yet run on a real release; replace with what actually worked)

Stack: VS Code extension, manifest = `package.json` (`version`). Identity `PrakashSewani.whoprompted` on both stores. The tag `v<version>` is required: the publish workflow is triggered by the GitHub release and fails unless the tag equals `v<package.json version>` and its commit is on `main`.

1. Declare patch|minor|major: `npm version <bump> --no-git-tag-version`; add the `CHANGELOG.md` entry.
2. `node .claude/hooks/run-checks.mjs release`
3. `npm run package` builds `whoprompted-<version>.vsix` (do not commit it). Optional dry run: Actions, "publish", Run workflow (`workflow_dispatch` only packages and uploads the artifact).
4. Open the dev -> main promotion PR (merge commit); the human merges it.
5. Create the GitHub release `v<version>` on the merged `main` commit (human, or `gh release create v<version> --target main`). Publishing the release starts `.github/workflows/publish.yml`:
   one job builds the `.vsix`, then `marketplace` and `openvsx` publish that same file. Check both jobs are green. If one fails, re-run only that job (`--skip-duplicate` makes it safe). Until the Open VSX namespace is granted (P1), a red `openvsx` job is expected: re-run it once the namespace exists.
6. Verify from a clean install: first **uninstall any local `WhoPrompted.whoprompted` build** (it is a different extension that registers the same commands),
   then install `PrakashSewani.whoprompted` from the Marketplace (and the `.vsix` from Open VSX for a fork), and run "WhoPrompted: Manage agent hooks".
7. Recovery: publish a fixed patch version to both registries and revert the bad change on `main` via PR.
   Unpublish/deprecate options on each registry are unverified: check them before relying on them.
8. Move shipped issues to stage:released; set the phase back to build.

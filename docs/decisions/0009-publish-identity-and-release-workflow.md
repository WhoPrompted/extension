# 0009. Publish as `PrakashSewani.whoprompted` to both stores from one VSIX built on a GitHub release from `main`

- Status: accepted
- Date: 2026-12-10
- Issue: #8

## Context
- The extension identity is `<publisher>.<name>`. Once installs exist it cannot change without losing them, their reviews and each user's `globalState`; a new publisher is a new extension.
- `package.json` says `"publisher": "WhoPrompted"`, which no store account owns. The human chose the existing Marketplace publisher `PrakashSewani` (#8, 2026-12-10). Open VSX needs a namespace with the exact same string (`ovsx create-namespace PrakashSewani`).
- Nothing in code depends on the publisher: command IDs, the setting and `globalState` keys are `whoprompted.*`, the hook runtime is `~/.whoprompted/`, the Agent Trace vendor key is `io.github.whoprompted` (the GitHub org, not the publisher), the git hook is `hook.whoprompted.*`, and the extension's own folder is read from `ctx.extension.extensionPath`.
- Every merge to `main` is a release (AGENTS.md). The maintainer's ClassSpy publishes on a GitHub release. `@vscode/vsce` 4.1.1 and `ovsx` 1.4.0 are already devDependencies and both support `--packagePath` and `--skip-duplicate` (checked locally 2026-12-10).

## Decision
1. Publisher `PrakashSewani`, name `whoprompted`, on both stores; never changed after the first publish.
2. One workflow, triggered by a published GitHub release whose tag is `v<package.json version>` and whose commit is on `main`. One job builds a single `.vsix` and uploads it as an artifact; two independent jobs publish **that same file** with `vsce publish --packagePath` and `ovsx publish --packagePath`, both with `--skip-duplicate` so a re-run only retries the store that failed. `workflow_dispatch` only packages and uploads the artifact.
3. Tokens are repository secrets, exposed only as environment variables to their own publish step. Tools run from the lockfile (`npx` on the devDependencies); no new dependency.

## Alternatives considered
- Keep `WhoPrompted` as a new publisher: a second publisher account to verify and maintain; the human chose the existing one.
- Trigger on push to `main`: no tag to check the version against, and a re-run means re-pushing. The release trigger matches ClassSpy and the existing tag rule.
- Publish each store from its own build: the stores could receive different bytes.

## Consequences
- Both stores get identical bytes at the same version; a failed store is visible as its own failed job and is retried by re-running it.
- The release procedure gains one step: create the GitHub release `v<version>` on the merged `main` commit.
- A maintainer's local install of `WhoPrompted.whoprompted` (built from source) is a different extension; uninstall it before installing the published one, or both register the same commands.
- Open VSX installs in forks also depend on `engines.vscode` being at or below the fork's VS Code base (see the enabler filed from #8).

## Confirmation
Confirmed by the human at G2 (plan approval, #8), 2026-12-10.

# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** build
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
**1.0.1**, a patch from the 1.0 review (2026-12-11): milestone `v1.0.1` with #35, #45 to #49, #51 and #52, plus #44 (store listing, already on `dev`). Not ready to release: follow the order under *Handoff*.

1.0.0 is released (2026-12-10, `major`, the first public release).
- GitHub release `v1.0.0` on `main` (76c1c4f). The `publish.yml` run 48604809616 is green: `package`, `marketplace`, `openvsx`.
- The Marketplace file is byte-identical to the CI artifact (sha256 `8b10e3a9…`).
- Marketplace: published; Microsoft is verifying the new extension, so VS Code cannot install it yet.
- Open VSX: uploaded. It lists once the namespace claim (EclipseFdn/open-vsx.org#17039) is granted.
- Shipped, `stage:released`: #2 to #5, #8, #11, #13, and the hardening fixes #25, #28, #36.

#9 (product website, code in the private website repo) is done. The site deploys only on release day: the deploy refuses while the hover screenshot is a placeholder or either store listing is missing.

## Queue (ordered)
1. #60 merges `main` back into `dev` with no file changes. Merge it with a **merge commit** (`gh pr merge 60 --merge`). #43 was squash-merged too, so the first back-merge did not take, and the next promotion would conflict.
2. 1.0.1, in the order under *Handoff*. Approved (2026-12-11), build in this order: **#51** (value 4, size S, unblocks #54 and #6), then **#52** (value 4, size M). No dependencies on each other or on #45. Still `stage:planned` or earlier: #45 (needs `/plan`) and the harden-phase bugs.
3. Website release day for #9, once both listings are live.
4. v1.1, after 1.0.1 ships.

Not queued, all `stage:idea`:
- v1.1: #6, #7, #15, #18, #23, #26, #32, #33, #34.
- v1.2: #17. v2: #30, #39, #40.
- No milestone yet: #50, #53, #54, #55, #56, #57, #58, #59 (from the 1.0 review) and #31 (parked).

WIP: 0 of 2 in `stage:building`; #51 and #52 are `stage:approved`.

## Blocked
- Open VSX listing: waits for the namespace claim EclipseFdn/open-vsx.org#17039.
- Marketplace install: waits for Microsoft's verification of the new extension.

## Handoff
Next, in order. The human runs every gate and phase command; agents stop at each one. Do not bump the version or open the `dev` -> `main` PR before step 6.
1. Merge #60 with a **merge commit** and check `git merge-base --is-ancestor origin/main origin/dev`. Merge the 1.0.1 docs PR.
2. `/phase build`, so the phase no longer reads `release`. Then `/plan 45`, `/plan 51`, `/plan 52`, `/approve 51`, `/approve 52`. #45 gets a plan because it amends ADR 0005. The other bugs need none: in `harden`, `/build` fixes a `type:bug` or `type:security` issue directly (`docs/workflow.md`).
3. `/build 51`, `/build 52` (enablers cannot be built in `harden`), `/review` each, merge.
4. `/phase harden`, then `/build` 45, 46, 47, 48, 49 and 35, two at a time (WIP limit), each with a regression test. `/review` each, merge.
5. After #52 merges and its two jobs have reported once on a PR into `main`, the repo setting it needs (admin, not a file): `main` requires the `checks` status check and allows no bypass (`enforce_admins` is off today).
6. `/harden` (QA, security and docs over all of 1.0.1), then `/release` (`patch`, 1.0.1).
7. When the Marketplace has verified the extension: uninstall any local `WhoPrompted.whoprompted` build, install `PrakashSewani.whoprompted`, and run "WhoPrompted: Manage agent hooks". Do the manual checks below once against the published build.
8. Website release day (#9): the hover screenshot, the Cloudflare token and the website repo secrets, then deploy.
9. `/phase build` to start v1.1.

`/goal` fits one stretch between two gates, with a condition a command can check. For example, after step 2: "PRs into dev are open for #51 and #52 and their CI checks pass". Not the whole release: the gates stop it.

Manual checks with no automated test (ADR 0012), once against the published build:
- #3: a new edit shows within about 1 s in a repo whose `.git/whoprompted` did not exist yet, and in a worktree.
- #4: onboarding offer, Node-missing message, scope and sharing pickers, diff tabs, Apply, and a second run that reports nothing to change.
- #5: the `TESTING.md` checklist in `../playground`.
- #11: hover a Claude Code line with a local session and click Open session; a record with no transcript shows "not found on this machine"; with `claude` off PATH it shows "not installed".
- #13: Manage agent hooks (status, Remove and Restore diffs), then uninstall the extension and restart the editor to see the hooks go.

Prerequisites for #8 (P1 to P3 in `.claude/skills/release-procedure/SKILL.md`): the Open VSX namespace `PrakashSewani` exists and stays unverified until EclipseFdn/open-vsx.org#17039 is granted. The `VSCE_PAT` and `OVSX_PAT` repo secrets are set.

Release checks: `.claude/checks.json -> release` now runs build, typecheck, lint, format, test and `npm audit --omit=dev` plus the secret scan. The audit is the production-dependency audit on purpose: the two open Dependabot alerts (#34) are dev-only and unreachable, so a full audit would fail on them. `npm run package` passes `--githubBranch main`, so README links and images on the store page point at `main` (1.0.0 was packaged before this and points at `dev`).

## Last hardening report
QA (2026-12-10). Tooling: ADR 0012 (`node:test` on an esbuild bundle, ESLint + typescript-eslint, Prettier). `node .claude/hooks/run-checks.mjs harden` passes on Node 26 and on Node 22.24; also run with a `git` shim reporting 2.43 (CI-like, pre-2.54 hook form).
- **Tests:** 107 (104 pass, 1 skipped when a real `claude` is in a fixed search folder, 2 `todo` for open bugs). Unit tests against the `vscode` stub; end to end: `dist/hook.js` capture and share, onboarding into a temp HOME and repo, commit, clone, and `dist/uninstall.js` (last-editor, fail-safe, symlink cases). A mutation spot check on `src/` (10 deliberate breakages): 9 are caught by the suite, one is equivalent (a crash instead of an early return).
- **Coverage** (Node built-in; the `import` lines of every file show as uncovered, so read the numbers a few points low; it varies by about 3 points per run): all `src/` about 79% lines, 90% branches, 96% functions. Weakest files: `onboarding.ts` 56% (VS Code UI flow, manual checklist), `store.ts` 80%, `spool.ts` 78% (imports only), `install.ts` 85%, `capture.ts` 89%, `uninstall.ts` 94%.
- **Caps (#5):** 20,000 hashed lines make a 380 KB pack line (cap 1,000,000), so the line-hash cap is safe; above it the record keeps `content_hash` and loses `line_hashes` (about 450 bytes up to 100,000 lines, still loaded). The real limit is the number of separate ranges: about 146 bytes each, skipped from about 6,850 (#26). `annotate` per keystroke: 6 ms at 10,000 lines, 34 ms at 50,000 (the cap); above 50,000 it uses the whole-range check (about 0 ms).
- **Node 18:** `dist/hook.js` capture and `share` run correctly on Node 18.20.8 (record written, pack created, exit 0, no output).
- **Bugs filed:** #25 (medium, v1): backup copies of two same-named files in one millisecond collide, so uninstall and Remove skip clones; breaks #13 AC9 for two or more clones. #26 (low, v1.1): a record with more than about 6,850 separate ranges is dropped whole by the store.
- **Gaps:** hover, annotation and onboarding UI are manual (no `@vscode/test-electron`); the `vscode` stub can drift from the real API; `behindSymlink` check-to-write race (no `O_NOFOLLOW`) not testable; `.github/workflows/publish.yml` (#8) never run, needs the first release; Windows paths and the `vscode:uninstall` run by a real editor were not run; the git shim run was local. CI on PR #27 (GitHub Actions, Node 22) runs the harden checks and passes.

Security (2026-12-11, release 1.0.1; the 1.0.0 report is in git history). Threat model in `docs/security.md`, updated for #44-#52. Recommendation: ship with known risks.
- **Findings:** #72 (low, v1.2): repairing a gone-Node `pre-commit` block (#47) writes the script `core.hooksPath` names without the symlink and inside-the-repository checks. Nothing blocks 1.0.1. Still open from 1.0.0: #32 (medium, v1.1), #33, #34 (low, v1.1). #35 is fixed.
- **Checked:**
  - Secrets: the tree scan passes, and the commits since `v1.0.0` have no credentials. `npm audit --omit=dev` is clean. The full audit shows only the dev-only minimatch alerts (#34).
  - #51: `tool.name` is checked against a slug pattern and only shown as escaped hover text. A record that names another agent never reaches the transcript lookup.
  - #46: the share step runs git with fixed argument lists (`--` before the path). `GIT_INDEX_FILE` comes from `--absolute-git-dir`, which is right per worktree. `add -f` stages only a pack that share created, and only on the real index.
  - #47: the old Node path is only tested with `access`, never run. Only our hook entries are replaced, and the user's hooks stay. The new line is quoted and previewed as in setup. `mayRun` is unchanged, and #33 still applies.
  - #48: the marker is written atomically before `hook.js` and removed with `rm`, which does not follow a symlink.
  - #49: `CLAUDE_CONFIG_DIR` is used only when absolute, with one rule everywhere. That it is trusted is recorded as an accepted risk.
  - Workflows: `contents: read`. The repository default is read. All four actions are pinned by SHA, and each SHA was checked live against its tag (all latest).
  - Repository settings: secret scanning, push protection and private vulnerability reporting are on.
- **Gap:** `main` has no required status checks yet (#52 AC7, a human step). `publish.yml` runs the full checks itself.
- **Not checked:** Windows, a real VS Code host, a `publish.yml` run, and Node 18 locally.

Docs (2026-12-10).
- #28 fixed: the README "Turn it off" text and the banner now match v1 (Claude Code only, no agent logo). The PNG was re-rendered from the SVG with resvg and the Inter and DejaVu fonts.
- README notes symlinked paths, ranges made only of weak lines, and Restore's symlink refusal.
- ADR 0008 states the same-line newest-wins trade-off, also noted on #15.
- `docs/security.md` is linked from README, CONTRIBUTING and SECURITY. CONTRIBUTING has a maintainer note on reviewing `.agent-trace/` packs in outside PRs.
- The release skill records the Open VSX namespace state: it exists, and stays unverified until EclipseFdn/open-vsx.org#17039 is granted.
- Every command in README, CONTRIBUTING and docs/ was run in a temp HOME and passed, except those that need a real editor, tokens or a publish.

# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** build (since 2026-12-12, for v1.1)
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
**1.1.0 is on hold until #81 and #91 pass** (owner, 2026-12-12). All other v1.1 work completes as planned; the release (G4) waits for the owner's #81 checklist and #91 agent-mode prompt, planned for 2026-12-13, and for #15 and #92, which depend on them.

**v1.1 (1.1.0) is in build** (2026-12-12). The human picked the whole v1.1 milestone; Claude runs `/plan`, the human keeps `/approve`, merging, `/harden` and `/release` (ADR 0016). 1.1.0 ships without Windows automatic setup: #95 and #96 moved to v1.2 (owner, 2026-12-12).

**Merged into `dev` for 1.1.0:** #78 (G1 by Claude, phase=build), #85 (#34 minimatch override), #86 (#54 adapter layer), #93 (WIP limit 3), #94 (#33 folder identity), #99 (#7 Windows and no-Node measurement), #101 (#32 matching bounds, pack caps), #100 (#88 Codex CLI, merged). The issues behind them stay at `stage:review` until `/harden`.

**Building (WIP 3 of 3):** #57 and #55 (implementers running), #81 (spike, waits on the owner's checklist).

**1.0.1 is released** (2026-12-11, `patch`; PR #76, GitHub release `v1.0.1`, `publish.yml` run 48817446312 green). Branch protection on `main` is on: `checks` and `hook-node18` required, no admin bypass (ADR 0014). 1.0.0: 2026-12-10, `major`. #9 (website, private repo) is done; the site deploys only on release day (hover screenshot and both store listings must exist).

## Queue (ordered)
Approved, waiting for a WIP slot (not re-scored here; #89 first because it unblocks #90 and #92 and its dependency #100 is merged):
1. #92 Capture Copilot agent mode and CLI edits (value 5, size M): approved at G2 on 2026-12-13, in build (PR into `dev`). Dependencies #54, #88, #89 merged; ADR 0029 lands with its PR. The owner deferred the hands-on AC1 check; the PR lists the assumptions to confirm before release.
2. #89 Capture opencode edits (merged).
3. #15 Credit human rewrites and share them with teammates.
4. #80 Show `changed since <agent> wrote it`.
5. #53 Onboarding consent and manifest wiring have no tests.

Waiting on the owner (approved, not buildable yet): #91 spike (Copilot model), needs one agent-mode prompt from the owner.

Not queued, `stage:idea`, v1.1: #6 (parent of #88/#89/#90/#92), #18, #82, #90, #92. #90 and #92 wait on #89's shared pieces.
- v1.2: #95, #96, #97, #83, #72, #70, #69, #59, #58, #56, #50, #26, #23, #17. v2: #30, #39, #40. Parked: #31. No milestone: #84, #87, #98.

WIP: 3 of 3 in `stage:building` (#57, #55, #81). The `stage:` labels on #57 and #55 still read `approved` until the implementers' PRs open; only #81 carries `stage:building` today.

## Blocked
- #89: not blocked (its dependency #100 is merged), but held by WIP 3 of 3. Start with `/build 89` when #57, #55 or #81 finishes.
- #91: waits on the owner's one agent-mode prompt.
- #81: waits on the owner's checklist.
- #90, #92 (`stage:idea`): need #89 merged first (shared plugin delivery and changed-lines comparison).
- Open VSX and the Marketplace list 1.0.1 (rechecked 2026-12-12); nothing else blocked.

## Handoff
Next, in order (the human):
1. Give the #81 checklist and the #91 agent-mode prompt (they unblock two spikes).
2. G3: merge the PRs for #57 and #55 when reviewed, then `/build 89`.
3. G2: `/approve` the plans for #90 and #92 after Claude drafts them, once #89 is building or merged.
4. Optional: verify `main` protection with a failing test PR into `main` (close it unmerged).
5. Install `PrakashSewani.whoprompted` from the Marketplace and do the manual checks below once against the published build.
6. Website release day (#9): hover screenshot, Cloudflare token and the website repo secrets, then deploy.

Manual checks with no automated test (ADR 0012), once against the published build:
- #3: a new edit shows within about 1 s in a repo whose `.git/whoprompted` did not exist yet, and in a worktree.
- #4: onboarding offer, Node-missing message, scope and sharing pickers, diff tabs, Apply, and a second run that reports nothing to change.
- #5: the `TESTING.md` checklist in `../playground`.
- #11: hover a Claude Code line with a local session and click Open session; a record with no transcript shows "not found on this machine"; with `claude` off PATH it shows "not installed".
- #13: Manage agent hooks (status, Remove and Restore diffs), then uninstall the extension and restart the editor to see the hooks go.

Prerequisites for #8 (P1 to P3 in `.claude/skills/release-procedure/SKILL.md`): the Open VSX namespace `PrakashSewani` exists and stays unverified until EclipseFdn/open-vsx.org#17039 is granted. The `VSCE_PAT` and `OVSX_PAT` repo secrets are set.

Release checks: `.claude/checks.json -> release` now runs build, typecheck, lint, format, test and `npm audit --omit=dev` plus the secret scan. The audit covers production dependencies on purpose (owner's decision on #34, 2026-12-12): it guards what ships to users. Dev-only advisories arrive as Dependabot alerts and are fixed through issues, so they never block a release. `npm run package` passes `--githubBranch main`, so README links and images on the store page point at `main` (1.0.0 was packaged before this and points at `dev`).

## Last hardening report
QA (2026-12-11, release 1.0.1; the 1.0.0 QA report is in git history). Tooling unchanged (ADR 0012). `node .claude/hooks/run-checks.mjs harden` passes on Node 26.13 (secret scan, compile, typecheck, lint, format, test, coverage). The local Node 18 run was not done here (the sandbox refused the download); CI runs `scripts/smoke-hook.mjs` on Node 18 for PRs into `main`.
- **Tests:** 137 (135 pass, 1 skipped when a real `claude` is in a fixed search folder, 1 `todo` for #26), up from 126. Added per shipped issue:
  - #51: `tool` absent, valid, any valid slug, and 12 malformed forms in the store (`test/store.test.ts`); a committed record keeps the 1.0 rule.
  - #46: worktree and custom `GIT_INDEX_FILE` (`test/hook.e2e.test.ts`). With `share.ts` reverted to before #66, five #46 tests fail.
  - #45: capture, store and hover end to end, from the spool and from the committed pack (`test/trace-to-hover.test.ts`). With `capture.ts` reverted to before #67, two of them fail.
  - #52, #35: workflow rules (SHA pins, release suite on PRs into `main` and in `publish`, Node 18 job only on `main`, store jobs `needs: package`) in `test/workflows.test.ts`; `scripts/smoke-hook.mjs` now stages the file, runs `share` and checks the pack record, and a test runs it.
  - #47, #48, #49, #44: already covered by the PR tests; reviewed against their ACs, no gap.
- **Coverage** (same method as before): all `src/` about 81% lines, 90% branches, 97% functions. Weakest: `onboarding.ts` 54% (VS Code UI flow, manual checklist), `store.ts` 79%, `spool.ts` 78%, `install.ts` 85%. Quirk: the number for `onboarding.ts` falls to 14% if a test file that sorts before `remove.test.ts` imports the extension modules (the esbuild bundle's module order); the new file is named `trace-to-hover` for that reason. `smoke-hook.mjs` also shows in the table because the e2e test runs it.
- **Regression against 1.0.0:** a record captured by the 1.0.0 `hook.js` (built from tag `v1.0.0`) and one from the current hook, for the same untouched edit, have the same spool fields and the same pack record apart from `id` and `timestamp`. The 1.0.0 store reads the current record and the current store reads the 1.0.0 record, both giving the same entry.
- **Listing (#44):** `vsce ls` ships only `dist/`, README, CHANGELOG, LICENSE, `package.json` and the icon; categories `AI`, `Visualization`; 20 keywords; no workflow terms in the README.
- **Bugs filed:** #69 (low, v1.2): a custom `GIT_INDEX_FILE` leaves records in the spool until a default-index commit. #70 (low, v1.2): capture above 20,000 lines is slower than 1.0.0 (500,000 lines: about 180 ms). Neither blocks 1.0.1.
- **Gaps:** #52 AC7 (branch protection on `main`) is a human step and is not set today (`required_status_checks` is null, `enforce_admins` off); not testable from a file. Hover, annotation and onboarding UI stay manual; the `vscode` stub can drift; the Node 18 run is CI-only; Windows paths and a real editor were not run.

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

Docs (2026-12-11, release 1.0.1): README Usage and Set up reworded and Known limits completed; CHANGELOG gains #51; ADR 0005 status and index note ADR 0013; smoke command documented; listing check passed (Tags, Categories, links); README manual setup run end to end in a temp HOME.

Docs (2026-12-10).
- #28 fixed: the README "Turn it off" text and the banner now match v1 (Claude Code only, no agent logo). The PNG was re-rendered from the SVG with resvg and the Inter and DejaVu fonts.
- README notes symlinked paths, ranges made only of weak lines, and Restore's symlink refusal.
- ADR 0008 states the same-line newest-wins trade-off, also noted on #15.
- `docs/security.md` is linked from README, CONTRIBUTING and SECURITY. CONTRIBUTING has a maintainer note on reviewing `.agent-trace/` packs in outside PRs.
- The release skill records the Open VSX namespace state: it exists, and stays unverified until EclipseFdn/open-vsx.org#17039 is granted.
- Every command in README, CONTRIBUTING and docs/ was run in a temp HOME and passed, except those that need a real editor, tokens or a publish.

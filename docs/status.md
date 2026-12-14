# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** build (since 2026-12-13, after the 1.1.0 release; build ran 2026-12-12 to 2026-12-13 for v1.1, then harden and release on 2026-12-13)
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
**v1.2** (milestone not yet scoped: the owner picks the scope after the website work). Open v1.2 issues: #70 is merged into `dev` (PR #126, issue closed) and stays `stage:review` until release; #96 and #69 are `stage:approved` (G2 on 2026-12-14); #95 was parked out of the milestone the same day (found by us, no user reports; community vote decides); the others are `stage:idea` or `stage:planned`: #123 (leftovers from the #115 and #119 reviews), #97 (Windows: Open session), #82, #83, #72, #59, #58, #56, #50, #26, #23, #17. #127 is the owner checklist for v1.2 (every hands-on task on the owner). Windows automatic setup (#96) is in v1.2 (owner, 2026-12-12). Claude runs `/plan`, `/build` and `/review`, the human keeps `/approve`, merging, `/harden` and `/release` (ADR 0016).

**1.1.0 is released** (2026-12-13, `minor`; PR #121 version and changelog into `dev`, PR #122 `dev` to `main` as a merge commit `53f288f`, GitHub release `v1.1.0`, `publish.yml` run 49128443342 green: package, Marketplace, Open VSX). The Marketplace shows 1.1.0 as the public version and its vspackage sha256 matches the CI artifact; Open VSX lists 1.1.0 as current. All 19 shipped issues are `stage:released` (#54, #88, #89, #90, #92, #113, #15, #18, #80, #115, #55, #57, #32, #33, #34, #107, #7, #53, #119); milestone v1.1 is closed. The owner hands-on verified the v1.1 manual checks on 2026-12-13; Copilot with Copilot Fusion (automatic model choice, see the #92 comment); opencode was run by the owner; pi and Codex CLI were not run by hand.

**1.0.1 is released** (2026-12-11, `patch`; PR #76, GitHub release `v1.0.1`, `publish.yml` run 48817446312 green). Branch protection on `main` is on: `checks` and `hook-node18` required, no admin bypass (ADR 0014). 1.0.0: 2026-12-10, `major`. #9 (website, separate repo) is built and closed; its deploy (release day) starts 2026-12-14 (hover screenshot and both store listings must exist).

## Queue (ordered)
Plans approved by the owner (G2) on 2026-12-14. #69 is `stage:building`; #70 is merged (PR #126) and stays `stage:review` until release.
1. **#69** A custom `GIT_INDEX_FILE` leaves a commit's records in the spool on every later run (value 1, size S). One settle rule in the share step plus two doc paragraphs. No dependency (#70 touched capture only). Building now (branch `fix/69-share-scratch-index`).
2. **#96** Windows automatic setup and hook management for Claude Code (value 3, size M). One PR. Needs ADR 0032 first (see Blocked). Higher value, but it cannot start until the ADR exists, so #69 goes first (equal value/size ratio, ready now).

Not queued: v1.2: #123, #97, #82, #83, #72, #59, #58, #56, #50, #26, #23, #17. v2: #30, #39, #40. Parked: #31. No milestone: #84, #87, #98, #95 (parked for votes).

WIP: 1 of 2 in `stage:building` (#69; #70 is in `stage:review`, merged).

## Blocked
- #96 is not blocked by another issue (nothing must land first; #95 is parked, #97 and #98 are independent), but `/build 96` waits for **ADR 0032** (`docs/decisions/0032-windows-claude-code-hook-and-no-capture-budget.md`), written by the architect (see the architect review comment on #96).
- #96 cannot merge (G3) until the owner has done the Windows check (AC11, item 1 of #127).
- Open VSX and the Marketplace list 1.1.0 (verified 2026-12-13).

## Handoff
1.1.0 is out; this branch only resets the phase, the WIP limit and this file. Pending, by the owner:
1. A clean install from the Marketplace and one look at the live store page (title, icon, banner, links, tags).
2. Website (#9, separate repo) starts 2026-12-14: hover screenshot, Cloudflare token and the website repo secrets, then deploy.
3. v1.2 has started: #70 is merged; #69 and #96 are approved. Next: `/build 69` now; for #96 the architect writes ADR 0032, then `/build 96`. #95 is parked without a milestone (community vote); pick the rest of the v1.2 scope so Claude can `/plan` it.
3a. [#127](https://github.com/WhoPrompted/extension/issues/127) is the owner checklist for v1.2 (assigned to the owner; close it when every item is ticked, before `/release`). Item 1: the Windows check for #96 (AC11: AC2 to AC9 and AC12 on a real Windows machine) before merging the #96 PR.
4. Optional: verify `main` protection with a failing test PR into `main` (close it unmerged).
Cleaning stale local branches and worktrees is left to the owner.

Manual checks with no automated test (ADR 0012), once against the published build:
- #3: a new edit shows within about 1 s in a repo whose `.git/whoprompted` did not exist yet, and in a worktree.
- #4: the diff tab layout and the wording of the offer, the Node-missing message and the pickers. Automated since 1.1 (`v11-onboarding`): nothing is written before Apply, Apply writes what the tabs show, and a second run reports nothing to change.
- #5: the `TESTING.md` checklist in `../playground`.
- #11: hover a Claude Code line with a local session and click Open session; a record with no transcript shows "not found on this machine"; with `claude` off PATH it shows "not installed".
- #13: the Remove, Restore and Remove all data screens as a person reads them, then uninstall the extension and restart the editor to see the hooks go. Automated since 1.1: that cancelling writes nothing, what Remove all data deletes, skips and leaves, and the uninstall script for every agent.

Prerequisites for #8 (P1 to P3 in `.claude/skills/release-procedure/SKILL.md`): the Open VSX namespace `PrakashSewani` exists and stays unverified until EclipseFdn/open-vsx.org#17039 is granted. The `VSCE_PAT` and `OVSX_PAT` repo secrets are set.

Release checks: `.claude/checks.json -> release` now runs build, typecheck, lint, format, test and `npm audit --omit=dev` plus the secret scan. The audit covers production dependencies on purpose (owner's decision on #34, 2026-12-12): it guards what ships to users. Dev-only advisories arrive as Dependabot alerts and are fixed through issues, so they never block a release. `npm run package` passes `--githubBranch main`, so README links and images on the store page point at `main` (1.0.0 was packaged before this and points at `dev`).

## Last hardening report
QA (2026-12-13, release 1.1.0; the 1.0.1 and 1.0.0 QA reports are in git history). Tooling unchanged (ADR 0012); no new dependency. `node .claude/hooks/run-checks.mjs harden` passes (secret scan, compile, typecheck, lint, format, test, coverage) on Node 26.13. Node 18 locally was not run (CI only).
- **Found at the start:** `build` does not lint, format or test, so `dev` failed three of the seven harden checks. Lint (6 errors, comma expressions in `attribution.ts`, `lines.ts`, `patch.ts`) and format (15 files) are fixed in two `style:` commits with no behaviour change; 14 existing tests failed because ADR 0022 (short lines) and ADR 0024 (`changed since`) changed what they asserted. Their fixtures now use long lines, and a rewritten line asserts the `changed since` label.
- **Tests:** 262 (260 pass, 1 skipped when a real `claude` is in a fixed search folder, 1 `todo` for #26), up from 137: 125 new. New files, all named `v11-*` so they sort after `remove.test.ts` (coverage quirk below): `v11-hook-agents` (Codex #88, opencode #89, pi #90, Copilot #92 and #113, plugin cap #107, adapter rules #54), `v11-agents-setup` (setup, status and Remove of each agent, registry, offered claims #18, Remove all data scan #115), `v11-onboarding` (#53 consent, #115, #18, #33), `v11-manifest` (#53 AC5, #34), `v11-matching` (#57, #80, #15 labels, #32 bounds), `v11-rewrites` (#15 tracker), `v11-store` (#32 caps, #55); plus one uninstall end-to-end for every 1.1 agent. The `vscode` stub gained scripted answers (`ui`), `Selection`, `Uri.parse` and the calls onboarding needs.
- **#53 (built here):** AC1 to AC4 are 17 menu scenarios and 3 start-up flows (first start, new-agent notice, sharing offer) of declining or dismissing at each step (Manage menu, set up, remove, restore, Remove all data), each comparing every file in HOME and the repository before and after, plus "the later prompt was never asked"; AC2 and AC3 are one Apply run (diff tab text equals the file, backups byte for byte, a second run says there is nothing to change); AC5 is `v11-manifest`. AC8 was checked by hand: applying without asking, a cancelled agents list treated as a pick, the command renamed in the manifest only, and the setting renamed in the manifest only each fail the checks, and pass again when reverted. AC6 stays with #79 (no real editor, so no new ADR). One product-code seam was not needed: tests wait on the start-up through the extension's own subscriptions.
- **Coverage** (same method as before, varies by a few points between runs): all files 71% to 87% lines across three runs of the same code (the bundle-order quirk below), 89% branches, 85% to 86% functions. Weakest: `transcript.ts` 53% (Claude Code's, unchanged), `node.ts` 76%, `onboarding.ts` 79%, `store.ts` 81%. The per-agent editor parts show 47 to 68% lines because of the import-line noise and the bundle-order quirk (it also hides `extension.ts`, 10%, although `activate` runs in `v11-manifest`); function coverage there is 67 to 98%.
- **Regression against 1.0.1:** the `hook.js` built from tag `v1.0.1` and the current one, run on the same Edit and Write events in two fresh repositories, give the same spool files (names and fields, no `tool`), the same pack records after a commit (agent `claude-code`, version and model from the transcript) apart from `id` and `timestamp`, and print nothing and exit 0. The Claude Code hook command line is pinned byte for byte in a test.
- **Bugs filed:** none. Nothing in the 1.1 scope failed an acceptance criterion that a test could reach.
- **Gaps:** the plugin inside a real opencode and pi, Codex's `/hooks` trust and Copilot's event shape (assumptions in ADR 0027 and 0029) are not testable here and were checked by hand by the owner on 2026-12-13; the editor UI (diff tab layout, wording), a real VS Code (#79), Windows (#95, #96) and Node 18 locally were not run. #55's speed is checked by array identity, not by timing (a timing test would be flaky). #15 is covered for typing, the other edit kinds, and a shifted line; undo, save, reload and restart persistence of a credited line are not. The `vscode` stub can drift. The Copilot start-event lookup reads a 2 MB tail per record in `share`; 400 records took 250 ms, so no bug is filed.

Security (2026-12-13, release 1.1.0; the 1.0.1 and 1.0.0 reports are in git history). Threat model in `docs/security.md`, updated for the 1.1 agents, #15, #18, #113 and #115. Recommendation: ship with known risks.
- **Findings:** #119 (low, v1.2): Codex and Copilot capture read the paths in the model's patch or tool arguments without `safePath` (opencode and pi have it since #89), so a prompt-injected agent can make the hook read outside the project, block on a FIFO, or write a spool record into another local clone. Reproduced with a Codex event. Nothing blocks 1.1.0. Still open: #72 (low, v1.2), #84 (low, the minimatch override), the #33 `/.vol` residual.
- **Checked:**
  - Secrets: the tree scan passes; the commits since `v1.0.1` hold no credentials, internal hosts or customer data. `npm audit --omit=dev` and the full `npm audit` both report 0 (the #34 override holds). No new dependency; still only `esbuild` and `@vscode/vsce-sign` (dev) have install scripts. The .vsix allow-list adds only `dist/plugin.cjs`.
  - Loaders and launcher: fixed text, mark-checked before overwrite, repository scope refused while tracked and excluded from git; the launcher's Node path passes `safeNode`; the committed Copilot file holds only the fixed guarded line; status never runs a path read from a repository file.
  - Untrusted paths: opencode and pi apply `safePath` and a regular-file check before every read (#89, #107 budget); Codex and Copilot do not (#119). Copilot's log read is bounded (2 MB tail, ID and model patterns).
  - Commits: packs gain no new fields; call IDs, raw model fields and log paths stay local; person records (#15) are local hashes that share never reads.
  - #115 and `uninstall.ts`: index-listed files only, typed by name, symlinked paths and spools skipped and named, committed files never touched, `~/.whoprompted` last and skipped if a link.
  - #18 (`wx` claim files), #113 (retry map keyed by local records), #32, #33, #34, #55 as in their fixes.
  - Workflows unchanged since `v1.0.1`; all four action SHAs checked live against their latest tags. Repository: secret scanning, push protection, private vulnerability reporting and Dependabot security updates on; default token read-only.
- **Not checked:** Windows (#95, #96), a real opencode, pi, Codex or Copilot process (event shapes are the ADR 0027 to 0029 assumptions), a real VS Code host, a `publish.yml` run, and timing of the #113 background read under many records.

Docs (2026-12-13, release 1.1.0). Drift fixed toward the code: README (Node need for opencode and pi, Windows limits merged into one bullet, Copilot limits stated honestly: checked with Copilot's automatic model choice, and "model unknown" until the later lookup, `COPILOT_HOME`, Copilot added to the Copy session ID list, `copilot.sh` upkeep, Remove all data on Windows, what uninstall leaves); CHANGELOG `[Unreleased]` drafted in full for 1.1.0 and its compare links; `docs/architecture.md` (Copilot's later model lookup #113, uninstall deletes `copilot.sh`, `copilot.sh` and `offered/` in the contracts, Windows status and Remove rows); `docs/product.md` (release plan: #82, #95, #96 are v1.2; Windows setup); `docs/agents.md` (Copilot hands-on state); this file (phase, queue, handoff). Verified in a temp HOME and repository: the README's manual Claude Code setup (hook JSON, git hook, ignore lines) captures an edit and the commit adds the pack; `npm run build`, `node scripts/smoke-hook.mjs`, `npm run package` and the listing check (`vsce ls`, Tags, Categories, links on `main`). Not run: the Windows steps, `code --install-extension`, `npm ci` (node_modules was present), and the opencode, pi, Codex and Copilot setups in a real editor.

Docs (2026-12-11, release 1.0.1): README Usage and Set up reworded and Known limits completed; CHANGELOG gains #51; ADR 0005 status and index note ADR 0013; smoke command documented; listing check passed (Tags, Categories, links); README manual setup run end to end in a temp HOME.

Docs (2026-12-10).
- #28 fixed: the README "Turn it off" text and the banner now match v1 (Claude Code only, no agent logo). The PNG was re-rendered from the SVG with resvg and the Inter and DejaVu fonts.
- README notes symlinked paths, ranges made only of weak lines, and Restore's symlink refusal.
- ADR 0008 states the same-line newest-wins trade-off, also noted on #15.
- `docs/security.md` is linked from README, CONTRIBUTING and SECURITY. CONTRIBUTING has a maintainer note on reviewing `.agent-trace/` packs in outside PRs.
- The release skill records the Open VSX namespace state: it exists, and stays unverified until EclipseFdn/open-vsx.org#17039 is granted.
- Every command in README, CONTRIBUTING and docs/ was run in a temp HOME and passed, except those that need a real editor, tokens or a publish.

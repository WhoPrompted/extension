# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** harden
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
Release plan agreed (2026-12-10): milestones v1, v1.1 and v1.2 (see `docs/product.md`, *Release plan*). #2 to #5, #8 and #11 are merged into `dev` (#11 via PR #22, ADR 0010 accepted). #20 (engine floor) is closed as not needed. Now: #13 (manage agent hooks: status, remove, restore, uninstall cleanup) is built on `feat/13-manage-agent-hooks` and in PR review; ADR 0011 is accepted. v1 order agreed by the human: #13, #9, then harden and release.

## Queue (ordered)
1. #13 Manage agent hooks: `stage:building` (PR into `dev`). Depends on #4 (merged).

Needs `/plan` first: #9 (product website).

Not queued: v1.1: #6, #7, #15, #18, #23. v1.2: #17. All `stage:idea`.

WIP: 0 of 2 in `stage:building`.

## Blocked
_none_

## Handoff
Next: `/review 13`. Then `/plan 9`. By hand for #13 (not run in the build environment): in an Extension Development Host open Manage agent hooks (status, Remove, Restore diffs); then uninstall the extension and restart the editor to see the hooks disappear (VS Code runs `vscode:uninstall` only at the next start, and only when no version is left). By hand in an Extension Development Host for #11 (merged, not run in the build environment): hover a Claude Code line with a local session, click Open session (terminal resumes it in the repo root); a record whose ID has no transcript shows the "not found on this machine" message; with `claude` off PATH shows "not installed". Human prerequisites for #8 before the first release: P1 to P3 in `.claude/skills/release-procedure/SKILL.md` (Open VSX namespace `PrakashSewani`, `VSCE_PAT` and `OVSX_PAT` repo secrets). Uninstall any local `WhoPrompted.whoprompted` build before testing the published one. By hand in an Extension Development Host (not run in the build environment): the `../playground` repo (sibling of this one) holds real multi-session, multi-model records and a `TESTING.md` checklist for #5. For #4: onboarding offer, Node-missing message, scope and sharing pickers, diff tabs, Apply, and a second run reporting nothing to change. For #3: a new edit appears within about 1 s in a repo whose `.git/whoprompted` did not exist yet, and in a worktree. #2 to #5, #8 and #11 carry `stage:review` until hardening. QA harden pass done (see *Last hardening report*); security and docs passes follow. The hover, annotation and onboarding screens above are NOT covered by automated tests (ADR 0012): keep that manual checklist for the release.

## Last hardening report
QA (2026-12-10). Tooling: ADR 0012 (`node:test` on an esbuild bundle, ESLint + typescript-eslint, Prettier). `node .claude/hooks/run-checks.mjs harden` passes on Node 26 and on Node 22.24; also run with a `git` shim reporting 2.43 (CI-like, pre-2.54 hook form).
- **Tests:** 107 (104 pass, 1 skipped when a real `claude` is in a fixed search folder, 2 `todo` for open bugs). Unit tests against the `vscode` stub; end to end: `dist/hook.js` capture and share, onboarding into a temp HOME and repo, commit, clone, and `dist/uninstall.js` (last-editor, fail-safe, symlink cases). A mutation spot check on `src/` (10 deliberate breakages): 9 are caught by the suite, one is equivalent (a crash instead of an early return).
- **Coverage** (Node built-in; the `import` lines of every file show as uncovered, so read the numbers a few points low; it varies by about 3 points per run): all `src/` about 79% lines, 90% branches, 96% functions. Weakest files: `onboarding.ts` 56% (VS Code UI flow, manual checklist), `store.ts` 80%, `spool.ts` 78% (imports only), `install.ts` 85%, `capture.ts` 89%, `uninstall.ts` 94%.
- **Caps (#5):** 20,000 hashed lines make a 380 KB pack line (cap 1,000,000), so the line-hash cap is safe; above it the record keeps `content_hash` and loses `line_hashes` (about 450 bytes up to 100,000 lines, still loaded). The real limit is the number of separate ranges: about 146 bytes each, skipped from about 6,850 (#26). `annotate` per keystroke: 6 ms at 10,000 lines, 34 ms at 50,000 (the cap); above 50,000 it uses the whole-range check (about 0 ms).
- **Node 18:** `dist/hook.js` capture and `share` run correctly on Node 18.20.8 (record written, pack created, exit 0, no output).
- **Bugs filed:** #25 (medium, v1): backup copies of two same-named files in one millisecond collide, so uninstall and Remove skip clones; breaks #13 AC9 for two or more clones. #26 (low, v1.1): a record with more than about 6,850 separate ranges is dropped whole by the store.
- **Gaps:** hover, annotation and onboarding UI are manual (no `@vscode/test-electron`); the `vscode` stub can drift from the real API; `behindSymlink` check-to-write race (no `O_NOFOLLOW`) not testable; `.github/workflows/publish.yml` (#8) never run, needs the first release; Windows paths and the `vscode:uninstall` run by a real editor were not run; the Node 22 and git shim runs were local, not CI.

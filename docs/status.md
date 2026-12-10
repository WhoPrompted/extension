# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** build
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
Release plan agreed (2026-12-10): milestones v1, v1.1 and v1.2 (see `docs/product.md`, *Release plan*). #2 to #5, #8 and #11 are merged into `dev` (#11 via PR #22, ADR 0010 accepted). #20 (engine floor) is closed as not needed. Now: #13 (manage agent hooks: status, remove, restore, uninstall cleanup) is built on `feat/13-manage-agent-hooks` and in PR review; ADR 0011 is accepted. v1 order agreed by the human: #13, #9, then harden and release.

## Queue (ordered)
1. #9 Product website (code in the private website repo): `stage:approved`, ready for `/build 9`. Site is built now and kept ready; it deploys only on release day, and the deploy refuses while either store listing is missing. Needs the human's hover screenshot before `/review`, and the Cloudflare token and website repo secrets before release day.

Not queued: v1.1: #6, #7, #15, #18, #23. v1.2: #17. All `stage:idea`.

WIP: 0 of 2 in `stage:building`. #13 is merged (`stage:review`).

## Blocked
_none_

## Handoff
Next: `/build 9`. By hand for #13 (not run in the build environment): in an Extension Development Host open Manage agent hooks (status, Remove, Restore diffs); then uninstall the extension and restart the editor to see the hooks disappear (VS Code runs `vscode:uninstall` only at the next start, and only when no version is left). By hand in an Extension Development Host for #11 (merged, not run in the build environment): hover a Claude Code line with a local session, click Open session (terminal resumes it in the repo root); a record whose ID has no transcript shows the "not found on this machine" message; with `claude` off PATH shows "not installed". Human prerequisites for #8 before the first release: P1 to P3 in `.claude/skills/release-procedure/SKILL.md` (Open VSX namespace `PrakashSewani`, `VSCE_PAT` and `OVSX_PAT` repo secrets). Uninstall any local `WhoPrompted.whoprompted` build before testing the published one. By hand in an Extension Development Host (not run in the build environment): the `../playground` repo (sibling of this one) holds real multi-session, multi-model records and a `TESTING.md` checklist for #5. For #4: onboarding offer, Node-missing message, scope and sharing pickers, diff tabs, Apply, and a second run reporting nothing to change. For #3: a new edit appears within about 1 s in a repo whose `.git/whoprompted` did not exist yet, and in a worktree. #2 to #5, #8 and #11 carry `stage:review` until hardening. QA in harden: run `dist/hook.js` once on Node 18. Measure the 20k-line and 50k-line caps (#5).

## Last hardening report
_none yet_

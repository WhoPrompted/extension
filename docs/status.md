# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** build
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
#5 Attribution follows moved lines: approved and queued (`stage:approved`), not yet started. #2, #3 and #4 are merged into `dev` (PRs #10, #12, #14).

## Queue (ordered)
1. #5 Attribution follows moved lines; human rewrites switch to the human (`stage:approved`; value 5, size M; ADR 0008 accepted on approval)

Not queued: #15 (credit human rewrites; depends on #5, `stage:idea`), #13 (manage hooks; depends on #4, `stage:idea`), #11 (open session from hover, `stage:idea`).

WIP: 0 of 2 in `stage:building`.

## Blocked
_none_

## Handoff
Run `/build 5`: branch `feat/5-<slug>` from the updated `dev` (#4 is merged, so the `docs/architecture.md` overlap is gone). The architect's ADR 0008 and the README index edit are still uncommitted in the working tree; the PR must include them and mark ADR 0008 accepted and ADRs 0003 and 0006 amended. By hand in an Extension Development Host (not run in the build environment) for #4: onboarding offer, Node-missing message, scope and sharing pickers, diff tabs, Apply, a second run reporting nothing to change; for #3: a new edit appears within ~1 s in a repo whose `.git/whoprompted` did not exist yet, and in a worktree. #2, #3 and #4 still carry `stage:review` until hardening. QA in harden: run `dist/hook.js` once on Node 18. Ideas #6-#9, #11, #13 and #15 await `/plan` (G1).

## Last hardening report
_none yet_

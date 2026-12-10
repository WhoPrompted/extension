# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** build
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
#4 Onboarding (first run and per-repository sharing setup, Claude Code): built on `feat/4-onboarding`, PR into `dev` awaiting review. #2 and #3 are merged into `dev` (PRs #10, #12).

## Queue (ordered)
1. #4 Onboarding: detect installed agents and install hooks with approval (`stage:building`; PR into `dev`)

Not queued: #13 (manage hooks; depends on #4, `stage:idea`), #11 (open session from hover, `stage:idea`).

WIP: 1 of 2 in `stage:building` (#4).

## Blocked
_none_

## Handoff
Run `/review 4`, then merge its PR (G3). By hand in an Extension Development Host (not run in the build environment): onboarding offer, Node-missing message, scope and sharing pickers, diff tabs, Apply, a second run reporting nothing to change. Also still to check from #3: a new edit appears within ~1 s in a repo whose `.git/whoprompted` did not exist yet, and in a worktree. #2 and #3 still carry `stage:review` until hardening. QA in harden: run `dist/hook.js` once on Node 18. Ideas #5-#9, #11 and #13 await `/plan` (G1).

## Last hardening report
_none yet_

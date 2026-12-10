# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** build
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
Release plan agreed (2026-12-10): milestones v1, v1.1 and v1.2 (see `docs/product.md`, *Release plan*). #5 is merged into `dev` (PR #16), as are #2, #3 and #4. v1 work left: #8 (name check first), #11, #13, #9, then harden and release.

## Queue (ordered)
_empty_: nothing is approved. Suggested next for v1: `/plan 8` (the Marketplace name check can force a rename), then #11 and #13, with #9 alongside.

Not queued: v1.1: #6, #7, #15, #18. v1.2: #17. All `stage:idea`.

WIP: 0 of 2 in `stage:building`.

## Blocked
_none_

## Handoff
Next: `/plan 8`. By hand in an Extension Development Host (not run in the build environment): the `../playground` repo (sibling of this one) holds real multi-session, multi-model records and a `TESTING.md` checklist for #5. For #4: onboarding offer, Node-missing message, scope and sharing pickers, diff tabs, Apply, and a second run reporting nothing to change. For #3: a new edit appears within about 1 s in a repo whose `.git/whoprompted` did not exist yet, and in a worktree. #2 to #5 carry `stage:review` until hardening. QA in harden: run `dist/hook.js` once on Node 18. Measure the 20k-line and 50k-line caps (#5).

## Last hardening report
_none yet_

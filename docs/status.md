# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** build
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
Release plan agreed (2026-12-10): milestones v1, v1.1 and v1.2 (see `docs/product.md`, *Release plan*). #5 is merged into `dev` (PR #16), as are #2, #3 and #4. #20 (engine floor) is closed as not needed: every fork's base is at or above 1.108 (table in ADR 0002). #8 (publish workflow, ADR 0009 accepted) is `stage:building`. v1 work left after it: #11, #13, #9, then harden and release.

## Queue (ordered)
1. #8 Publish to the VS Code Marketplace and Open VSX: `stage:building`.

Needs `/plan` first: #11, #13, #9 (v1).

Not queued: v1.1: #6, #7, #15, #18. v1.2: #17. All `stage:idea`.

WIP: 1 of 2 in `stage:building`.

## Blocked
_none_

## Handoff
Next: `/review 8`. Human prerequisites for #8 before the first release: P1 to P3 in `.claude/skills/release-procedure/SKILL.md` (Open VSX namespace `PrakashSewani`, `VSCE_PAT` and `OVSX_PAT` repo secrets). Uninstall any local `WhoPrompted.whoprompted` build before testing the published one. By hand in an Extension Development Host (not run in the build environment): the `../playground` repo (sibling of this one) holds real multi-session, multi-model records and a `TESTING.md` checklist for #5. For #4: onboarding offer, Node-missing message, scope and sharing pickers, diff tabs, Apply, and a second run reporting nothing to change. For #3: a new edit appears within about 1 s in a repo whose `.git/whoprompted` did not exist yet, and in a worktree. #2 to #5 carry `stage:review` until hardening. QA in harden: run `dist/hook.js` once on Node 18. Measure the 20k-line and 50k-line caps (#5).

## Last hardening report
_none yet_

# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** build
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
#2 Capture Claude Code edits as Agent Trace records: built, PR open into `dev` (`stage:building`). ADRs 0003 and 0004 accepted in that PR.

## Queue (ordered)
1. #2 Capture Claude Code edits as Agent Trace records (`stage:building`; value 5, size M; no dependencies)

WIP: 1 of 2 in `stage:building`.

## Blocked
_none_

## Handoff
Run `/review 2`, then merge the PR (G3). #4 (onboarding) grows: it must also install or chain the git pre-commit hook and add the `.gitignore` and `.gitattributes` lines. Ideas #3 and #5-#9 await `/plan` (G1).

## Last hardening report
_none yet_

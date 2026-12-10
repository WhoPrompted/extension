# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** build
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
#3 Show agent, model and session on hover: built, PR open into `dev` (`stage:building`). ADR 0006 accepted (G2, 2026-12-10). The watcher spike on `.git/whoprompted` could not be run in the build environment; verify by hand (see the PR).

## Queue (ordered)
1. #2 Capture Claude Code edits as Agent Trace records (`stage:review`; PR open, awaiting G3)
2. #3 Show agent, model and session on hover for agent-written lines (`stage:approved`; value 5, size M; depends on #2 only, which is in review and its format is stable)

WIP: 1 of 2 in `stage:building` (#3).

## Blocked
_none_

## Handoff
Run `/review 3`, then merge its PR (G3). Before merging, check by hand that a new edit appears within ~1 s in a repo whose `.git/whoprompted` did not exist yet, and in a worktree (architect risk 1). Follow-up #11 (open session from hover) is `stage:idea`, not queued. #4 (onboarding) grows: it must also install or chain the git pre-commit hook and add the `.gitignore` and `.gitattributes` lines. Ideas #3 and #5-#9 await `/plan` (G1).

## Last hardening report
_none yet_

---
description: Show or switch the project phase (build | harden | release). Only the human switches phases.
argument-hint: [build|harden|release]
disable-model-invocation: true
---

Phase command: `$ARGUMENTS`

- If empty: print the contents of `.claude/phase` and one line of what it allows (see `AGENTS.md`, *Current phase*), plus the configured checks
  for it from `.claude/checks.json`.
- If it is `build`, `harden` or `release`: write exactly that word and a newline to `.claude/phase`, then print the new phase and what
  became allowed/forbidden. Remind the human that the change is local to this checkout; commit it on a `chore/` branch so CI and teammates see it.
  Note that SessionStart context refreshes on the next session; for this session, treat the new phase as in force immediately.
- Anything else: reject it and list the valid values.

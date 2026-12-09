---
description: Switch to the harden phase and run qa -> security -> docs in order. This is where tests, lint and the rest finally happen.
argument-hint: [optional focus, e.g. "auth module"]
disable-model-invocation: true
---

The human is ending feature-first development and starting hardening. Focus: $ARGUMENTS

1. Write `harden` to `.claude/phase`.
2. Delegate sequentially, each after the previous finished and reported (never in parallel):
   - **qa**: tests per acceptance criterion, lint/format/coverage wiring, run `node .claude/hooks/run-checks.mjs harden`.
   - **security**: threat model, secrets, dependencies, code review. Findings become issues.
   - **docs**: polish pass and command verification.
3. For each issue that shipped, `node .claude/hooks/set-stage.mjs <n> hardening`.
4. Report one short block: tests added, coverage, findings by severity (issue numbers), doc drift fixed, remaining blockers.
   Then tell the human: "Fix the blocking findings with `/build <n>` (stay in `harden`), and when you are satisfied
   run `/release` (gate G4)."

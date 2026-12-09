---
description: Implement an approved issue on a feature branch and open a PR into dev. Feature-first: no tests, lint or formatting in the build phase.
argument-hint: <issue number>
---

Build issue **#$ARGUMENTS**.

1. Read `.claude/phase`. Features are `build`-phase work. In `harden`/`release` only fixes are allowed: the issue must be `type:bug` or
   `type:security`; for anything else, stop and ask the human whether to switch phase.
2. `gh issue view $ARGUMENTS --json labels`. It must carry `stage:approved` (the human ran `/approve`). One exception: in `harden`/`release`,
   a `type:bug` or `type:security` issue needs no `/approve`, because the human running this command is the approval. If a gate is missing,
   stop and say which.
3. Delegate to the **implementer** agent with the issue number, the current phase, and this reminder: "Run only the current phase's checks.
   In build: no tests, lint, formatting or coverage. Update affected docs in the same PR. Stop and re-plan on any material deviation."
4. If the implementer reports a deviation or blocker, relay it verbatim and stop.
5. Otherwise `node .claude/hooks/set-stage.mjs $ARGUMENTS building` and report: PR URL, files changed (one line each), checks run and their result.
   Then tell the human: "Run `/review $ARGUMENTS` for the reviewer pass, then merge the PR into `dev` yourself (gate G3)."

---
description: Gate G2. Accepts the architect-reviewed plan; release-train-engineer queues it (WIP-limited).
argument-hint: <issue number>
disable-model-invocation: true
---

The human accepted the reviewed plan on issue **#$ARGUMENTS** by running this command (gate G2). This message is the written acceptance.

1. `gh issue view $ARGUMENTS --json labels,comments`. It must carry `stage:planned` and contain both `## Plan (draft)` and `## Architect review`.
   If not, stop and say what is missing.
2. Add a short issue comment: "Plan approved by the human (G2)." with today's date.
3. Delegate to the **release-train-engineer** agent: "Queue issue #$ARGUMENTS: set stage approved, check dependencies and the WIP limit,
   update docs/status.md."
4. Relay its report (queue order, blockers, WIP). Then tell the human the next step:
   "Run `/build $ARGUMENTS` to start implementation."  (If WIP is at the limit, say which issue to finish first.)

Do not start implementation in this command.

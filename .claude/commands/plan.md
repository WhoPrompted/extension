---
description: Gate G1. Approves the idea; product-owner drafts the plan, architect reviews it. Stops at G2.
argument-hint: <issue number>
disable-model-invocation: true
---

The human approved idea issue **#$ARGUMENTS** by running this command (gate G1).

1. `gh issue view $ARGUMENTS --json number,title,labels,body`. If it does not carry `stage:idea`, stop and say what stage it is in.
2. Delegate to the **product-owner** agent (Agent tool): "Draft the plan for issue #$ARGUMENTS following the plan-template skill."
   Wait for its report. If it has open questions for the human, **stop here**, relay them, and tell the human to answer and rerun `/plan $ARGUMENTS`.
3. Delegate to the **architect** agent: "Review the draft plan in issue #$ARGUMENTS."
   - Verdict `rework` or `split`: relay it and stop. The human decides (rerun `/plan`, or file the split issues the architect proposed).
   - Verdict `approve` / `approve with changes`: if changes were requested, ask the **product-owner** to apply them (one more delegation), then continue.
4. `node .claude/hooks/set-stage.mjs $ARGUMENTS planned`.
5. Report in at most 12 lines: the plan's problem and outcome, acceptance criteria (numbered), the architect's approach and top risks,
   links to any ADR. Then tell the human:
   "**Gate G2.** Read the issue. Run `/approve $ARGUMENTS` to accept the reviewed plan and queue it."

Never run `/approve` yourself.

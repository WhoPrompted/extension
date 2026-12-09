---
description: Code-reviewer checks the PR for an issue against its approved plan. Ends at gate G3 (the human merges).
argument-hint: <issue number or PR number>
---

Review the work for **#$ARGUMENTS**.

1. Resolve the PR: if `$ARGUMENTS` is an issue, find its PR (`gh pr list --search "#$ARGUMENTS in:body" --state open`); if it is already a PR, use it.
2. Delegate to the **code-reviewer** agent with the PR and issue numbers.
3. If it returns `changes requested`, relay the blocking findings and tell the human to rerun `/build $ARGUMENTS` (the implementer will address them) or fix them.
   Do not edit code in this command.
4. If `ready to merge`: `node .claude/hooks/set-stage.mjs <issue> review`, then tell the human:
   "**Gate G3.** Merge the PR into `dev` when you are happy. I will never merge it."

---
description: Capture an idea, enhancement or feature as a GitHub issue (stage:idea). Stops at gate G1.
argument-hint: <short description of the idea>
---

Capture this as a backlog item: $ARGUMENTS

1. If the text is too vague to title and describe (no discernible user or problem), ask **one** batch of questions first. Otherwise do not ask.
2. Pick the type: `type:feature` (new capability), `type:enhancement` (improve existing), `type:bug`, or `type:enabler` (technical, no user story).
3. Create the issue: `gh issue create --title "<clear title>" --label "stage:idea,type:<type>" --body-file -` with this body, in the human's words
   where possible: **Idea** (what and who) · **Why now** (problem or opportunity) · **Rough scope** · **Open questions**.
   Do NOT draft a plan, pick technology, or estimate. That comes after approval.
4. Mirror to the board: `node .claude/hooks/set-stage.mjs <n> idea`.
5. Report the issue URL and stop. Tell the human:
   "**Gate G1.** Run `/plan <n>` to approve this idea and have the product owner draft the plan."

Do not run `/plan` yourself.

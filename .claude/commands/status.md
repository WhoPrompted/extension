---
description: Cheap status board: phase, items per stage, WIP, blockers. Read-only.
---

Show project status without reading code.

1. `cat .claude/phase`, then `gh issue list --state open --limit 100 --json number,title,labels` and group by the `stage:*` label
   (Idea, Planned, Approved, Building, Review, Hardening). Mark items with the `blocked` label.
2. Open PRs: `gh pr list --json number,title,headRefName,isDraft`.
3. Print a compact table plus WIP count against the limit in `docs/workflow.md`, then the single most useful next action and which command runs it.
4. Do not edit anything. If `docs/status.md` disagrees with GitHub, say so and suggest asking the release-train-engineer to reconcile.

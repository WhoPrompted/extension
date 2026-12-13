@AGENTS.md

# Claude Code specifics

- **Phase first.** The current phase is injected at session start from `.claude/phase`. In `build` do not write tests, lint, format, or
  chase coverage. Compile/typecheck/secret-scan only (`node .claude/hooks/run-checks.mjs`).
- **You orchestrate the agent chain.** Subagents cannot spawn subagents. Slash commands in `.claude/commands/` delegate one step to one
  agent with the Agent tool, then stop at the human gate. Run `/plan` yourself only for ideas in scope (ADR 0016). Never run `/approve`,
  `/harden`, `/release`, `/phase` or `/bootstrap` on the human's behalf.
- **Those commands are human-typed.** They are marked `disable-model-invocation`. If one is needed, tell the human which to run.
- **Issues are the backlog.** Use `gh issue`, `gh pr`, `gh project`. Read `.claude/project.json` for the Project number.
- **Skills:** `project-setup` (day zero), `plan-template`, `adr`, `release-procedure`. Load a skill only when its command needs it.
- **Models are pinned per agent** in `.claude/agents/*.md`. Do not override them to save a step.
- If `.claude/phase` is missing, treat the phase as `build`.

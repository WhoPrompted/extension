---
description: Gate G4. Approves the release; devops-release bumps the version, writes the changelog and opens the dev -> main PR.
argument-hint: [patch|minor|major]
disable-model-invocation: true
---

The human approved a release by running this command (gate G4). Requested bump: `$ARGUMENTS` (empty = let devops-release decide and justify).

1. Preconditions, checked by you before delegating: `.claude/phase` is `harden` (or `release`); the hardening report shows no unresolved
   `critical`/`high` security issues (`gh issue list --label type:security --state open`). If not, stop and list what blocks the release.
2. Write `release` to `.claude/phase`.
3. Delegate to the **devops-release** agent: "Prepare the release following the `release-procedure` skill. Bump: $ARGUMENTS."
4. Relay its report: version and why, PRs opened, verification, recovery path. Remind the human that **they** merge the PRs.
5. After the human confirms `main` is published/deployed, `node .claude/hooks/set-stage.mjs <n> released` for each shipped issue,
   and offer to set the phase back to `build` for the next cycle.

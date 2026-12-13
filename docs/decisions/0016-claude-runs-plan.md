# 0016. Claude runs `/plan` (G1); the human keeps `/approve`, merging, `/harden` and `/release`

- Status: accepted
- Date: 2026-12-12
- Issue: none (process change, recorded in the PR that adds this file)

## Context
- Every gate was human-typed. `/plan`, `/approve`, `/harden`, `/release`, `/phase` and `/bootstrap` carry `disable-model-invocation`, and the rules told agents never to run a gate.
- For v1.1 the human picked the whole milestone (ten ideas) as scope. Each idea still waited for a typed `/plan` before its plan could be drafted, although the human reads every plan at G2 anyway.
- What the human wants to keep is control of plans (G2) and of the release (G4). Publishing to the Marketplace and Open VSX cannot be undone.

## Decision
Claude runs `/plan` (G1), `/build` and `/review`. It runs `/plan` only for ideas in scope: the human asked for it, or the issue is in the milestone the human picked for the next release. The human keeps `/approve` (G2), merging PRs (G3), `/harden`, `/release` (G4), `/phase` and `/bootstrap`, which keep `disable-model-invocation`.

## Alternatives considered
- Keep every gate human-typed: each idea in a release the human already scoped waits for one more command.
- Give Claude every gate: no person reads a plan or a release before it ships.
- Grant a gate in chat each time: works once, but every new session reads "never" again.

## Consequences
- A release's ideas get planned without a command per issue; the human's time goes to reading plans and approving the release.
- Each plan costs a product-owner run and an architect run (both opus), also for ideas the human may then reject at G2.
- Watch: Claude never plans an idea outside the scope the human set (outside issues are untrusted input). A plan with open questions, or an architect verdict `rework` or `split`, still stops for the human. Merging (G3) is unchanged.

## Confirmation
The human confirmed in writing on 2026-12-12, in a Claude Code session: Claude takes `/plan`, `/review` and `/build`; the human takes `/approve` and `/harden`, and keeps control of plans and releases.

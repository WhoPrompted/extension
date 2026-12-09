# Workflow

A lightweight, human-gated SAFe flow run by Claude Code agents. Defaults below; change them here and record why in an ADR.

## Stages

`Idea > Planned > Approved > Building > Review > Hardening > Released`

Each is a GitHub label `stage:<name>` (the source of truth) mirrored to the Project's **Stage** field. Other labels: `type:feature`,
`type:enhancement`, `type:bug`, `type:enabler`, `type:security`, `blocked`, severity `sev:critical|high|medium|low`.

## Gates (human-typed; agents never run them)

| Gate | You do | Agents then |
|---|---|---|
| **G1** idea approved | `/plan <#>` | product-owner drafts, architect reviews |
| **G2** plan accepted | `/approve <#>` | release-train-engineer queues it |
| **G3** feature accepted | merge the PR into `dev` | (none; `/review` ran before) |
| **G4** release approved | `/release` | devops-release prepares `dev` -> `main` |

## Settings

- **WIP limit:** 2 issues in `stage:building` at once.
- **Cadence:** none. Work is a continuous, WIP-limited queue ordered by value/size and dependencies. To use iterations, state the length here
  and ask the release-train-engineer to group the queue by iteration.
- **Branches:** `feat/<n>-slug`, `fix/<n>-slug`, `chore/slug` into `dev`; squash merge; `dev` -> `main` only for releases.
- **Definition of ready:** the issue has a plan, an architect review with verdict approve, and numbered acceptance criteria.
- **Definition of done:** see `AGENTS.md`.

## Phases (what is worth spending effort on)

- `build`: features only. Checks: compile/run, typecheck, secret scan.
- `harden`: tests, lint, format, coverage, threat model, docs polish, accessibility/performance.
- `release`: version, changelog, publish.

Switch with `/phase <name>`. Bugs and security findings found while hardening are fixed through `/build <#>` without a new plan.

## When something does not fit

A change that is too small for a plan (typo, dependency bump, doc fix) still needs an issue and a PR, but may use a one-line plan
("Fix X; AC: Y"). If you find yourself skipping the flow often, the flow is wrong: change this file.

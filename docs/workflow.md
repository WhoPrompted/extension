# Workflow

A lightweight, human-gated SAFe flow run by Claude Code agents. Defaults below; change them here and record why in an ADR.

## Stages

`Idea > Planned > Approved > Building > Review > Hardening > Released`

Each is a GitHub label `stage:<name>` (the source of truth) mirrored to the Project's **Stage** field. Other labels: `type:feature`,
`type:enhancement`, `type:bug`, `type:enabler`, `type:security`, `blocked`, severity `sev:critical|high|medium|low`.

## Gates (ADR 0016: Claude runs G1 for ideas in scope; G2 to G4 are the human's)

| Gate | You do | Agents then |
|---|---|---|
| **G1** idea in scope | Ask for a plan, or put the issue in the next release's milestone; Claude then runs `/plan <#>` (you may run it too) | product-owner drafts, architect reviews |
| **G2** plan accepted | `/approve <#>` | release-train-engineer queues it |
| **G3** feature accepted | merge the PR into `dev` | (none; `/review` ran before) |
| **G4** release approved | `/release` | devops-release prepares `dev` -> `main` |

`/harden`, `/phase` and `/bootstrap` are the human's too. Agents never run them, nor `/approve`, `/release` or a merge.

## Settings

- **WIP limit:** 3 issues in `stage:building` at once (raised from 2 for v1.1 on 2026-12-12, because spikes wait on runners or on the human). It returns to 2 once 1.1.0 is released (owner, 2026-12-13); the post-release status change sets it.
- **Cadence:** none. Work is a continuous, WIP-limited queue ordered by value/size and dependencies. To use iterations, state the length here
  and ask the release-train-engineer to group the queue by iteration.
- **Branches:** `feat/<n>-slug`, `fix/<n>-slug`, `chore/slug` into `dev`; squash merge; `dev` -> `main` only for releases.
- **Definition of ready:** the issue has a plan, an architect review with verdict approve, and numbered acceptance criteria.
- **Definition of done:** see `AGENTS.md`.

## Branch protection on `main` (ADR 0014)

PRs into `main` run the full `release` suite (job `checks`) and a Node 18 run of `dist/hook.js` (job `hook-node18`), whatever the phase. `main` requires both, with no admin bypass. PRs into `dev` run only the phase's checks.

This is a repository setting, not a file, so an admin sets it **once, after the PR that adds these jobs is merged and both jobs have reported on a PR into `main`** (GitHub only offers a check as required after it has run). The required names are the job names: do not rename them in `ci.yml`.

```sh
gh api -X PUT repos/WhoPrompted/extension/branches/main/protection --input - <<'EOF'
{
  "required_status_checks": { "strict": false, "checks": [{ "context": "checks" }, { "context": "hook-node18" }] },
  "enforce_admins": true,
  "required_pull_request_reviews": { "required_approving_review_count": 0 },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
EOF
```

`strict` stays `false`: `dev` -> `main` is a merge commit, so `dev` is always behind `main` and `strict: true` would block every release.

Verify with a test PR into `main` that fails a check on purpose: the merge is blocked and offers no admin bypass. Close it unmerged.

**Recovery (no break-glass otherwise).** If a gate is broken (a new `npm audit` advisory, a flaky network) and a fix is urgent, an admin turns enforcement off, merges, and turns it back on; both are audited actions:

```sh
gh api -X DELETE repos/WhoPrompted/extension/branches/main/protection/enforce_admins   # off
gh api -X POST   repos/WhoPrompted/extension/branches/main/protection/enforce_admins   # on again
```

`scripts/bootstrap.sh` sets `required_status_checks: null` on `main`; re-running it on this repo undoes this protection.

## Phases (what is worth spending effort on)

- `build`: features only. Checks: compile/run, typecheck, secret scan.
- `harden`: tests, lint, format, coverage, threat model, docs polish, accessibility/performance.
- `release`: version, changelog, publish.

Switch with `/phase <name>`. Bugs and security findings found while hardening are fixed through `/build <#>` without a new plan.

## When something does not fit

A change that is too small for a plan (typo, dependency bump, doc fix) still needs an issue and a PR, but may use a one-line plan
("Fix X; AC: Y"). If you find yourself skipping the flow often, the flow is wrong: change this file.

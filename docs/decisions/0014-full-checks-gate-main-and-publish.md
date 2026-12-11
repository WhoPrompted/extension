# 0014. The full `release` checks gate every PR into `main` and every publish, whatever the phase

- Status: accepted
- Date: 2026-12-11
- Issue: #52 (also closes #35)

## Context
- CI runs the checks of the phase in `.claude/phase`. In `build` that is compile, typecheck and secret scan only, so a PR into `main` could merge untested.
- `publish.yml` packaged and published without running any check. `main` required no status check and `enforce_admins` was off.
- `dist/hook.js` targets Node 18 (ADR 0002) but CI ran Node 22 only.
- Actions were referenced by movable tags in the jobs that hold the store tokens (#35).

## Decision
- `ci.yml` passes the phase `release` to `run-checks.mjs` when the event is a `pull_request` whose base is `main`; every other run keeps the phase file. PRs and pushes to `dev` are unchanged.
- A second CI job, on PRs into `main` only, builds on Node 22 and runs the built `dist/hook.js` under Node 18 against a fixed hook input.
- `publish.yml` runs `run-checks.mjs release` in the `package` job (which holds no secrets) before `npm run package`; both store jobs need `package`.
- Every `uses:` is pinned to a full commit SHA with the version in a comment, resolved live.
- `main` branch protection requires both CI jobs, with `strict: false` and `enforce_admins: true`. No macOS job.

## Alternatives considered
- Full suite on every PR, `dev` included: rejected by the maintainer on 2026-12-11; `build` stays fast.
- Run checks inside the store jobs: they hold the tokens; checks belong in the token-free `package` job.
- macOS job: no macOS-specific code path in the hook; the maintainer works on macOS.
- `strict: true` (branch up to date): `dev` -> `main` is a merge commit, so `dev` is always behind `main` and every release PR would need a back-merge first.

## Consequences
- Easier: nothing reaches `main` or a store without the full suite; a check failure stops both stores.
- Harder: no admin bypass. A broken gate (for example a new `npm audit` advisory) blocks releases until fixed, or until an admin turns `enforce_admins` off, which is logged.
- Watch: required check names are the job names; renaming a job silently un-requires it and leaves PRs waiting. Pinned SHAs need re-resolving on upgrade. `scripts/bootstrap.sh` sets `required_status_checks: null`; re-running it on this repo would undo the protection.

## Confirmation
Maintainer comments on #52 (2026-12-11) set the scope and answered the open questions. Accepted at G2 (`/approve 52`) on 2026-12-11.

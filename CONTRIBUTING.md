# Contributing to WhoPrompted

Thanks for helping. This project is MIT-licensed with **no CLA**: by contributing you agree your work is released under the same licence.

## Before you write code
1. **Open an issue first** (idea, enhancement or bug form). Unplanned pull requests are welcome for small fixes; for anything larger,
   wait for the maintainer to approve a plan so your effort is not wasted.
2. Check `docs/product.md` for non-goals. A change that contradicts them needs a discussion first.

## Pull requests
- Branch from `dev` (`feat/<issue>-slug`, `fix/<issue>-slug`, `chore/slug`) and open the PR **into `dev`**, never `main`.
- Link the issue, describe what changed and what you ran, and update the docs the change touches **in the same PR**.
- Keep the PR to one reviewable change. No unrelated refactors or formatting churn.
- Maintainers may be using an AI-assisted workflow described in `AGENTS.md`; the same expectations apply to everyone.
- Never commit secrets. A local `secret-scan` hook runs for contributors using Claude Code; CI also checks.

## Running the checks
Needs Node 22 or newer and `git` on your `PATH`. `npm ci` first. CI runs `node .claude/hooks/run-checks.mjs`, which runs the commands for the current phase from `.claude/checks.json`. A pull request into `main` always runs the full `release` suite (build, typecheck, lint, format, tests, audit) plus a Node 18 run of the built hook, whatever the phase ([ADR 0014](docs/decisions/0014-full-checks-gate-main-and-publish.md)); run `node .claude/hooks/run-checks.mjs release` locally to see what it will do.

| Command | What it does |
|---|---|
| `npm run build` / `npm run typecheck` | Bundle `dist/` / type-check `src` and `test` |
| `npm test` | Build, then run all tests (`node:test`; see [ADR 0012](docs/decisions/0012-test-and-lint-tooling.md)) |
| `npm run coverage` | Same, with Node's coverage report for `src/` |
| `npm run lint` | ESLint |
| `npm run format` / `npm run format:check` | Prettier, write / check |
| `node scripts/smoke-hook.mjs` | After `npm run build`: run `dist/hook.js` capture and share once in a temp repo and HOME. CI runs it on Node 18 |

Tests are hermetic: `test/setup.ts` points `HOME` and git's config at a temp folder before anything loads, and the end-to-end tests run the built `dist/hook.js` and `dist/uninstall.js` against temp repositories. Never point a test at your real home folder. The hover and onboarding screens are checked by hand in an Extension Development Host (checklist in `docs/status.md`).

## Reviewing pull requests (maintainers)
Trace packs (`.agent-trace/*.jsonl`) are the only files in a pull request that the extension reads as untrusted input. In repositories that use WhoPrompted they are marked `-diff linguist-generated`, so GitHub collapses them. Open the `.agent-trace/` folder in an outside PR on purpose. A crafted pack can stall the extension (#32). The threat model is in [docs/security.md](docs/security.md).

## Reporting security issues
Do **not** open a public issue. See [SECURITY.md](SECURITY.md); for what the extension trusts and what it does not, see [docs/security.md](docs/security.md).

## Conduct
See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

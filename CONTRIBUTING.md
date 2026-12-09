# Contributing to WhoPrompted

Thanks for helping. This project is MIT-licensed with **no CLA**: by contributing you agree your work is released under the same licence.

## Before you write code
1. **Open an issue first** (idea, enhancement or bug form). Unplanned pull requests are welcome for small fixes; for anything larger,
   wait for the maintainer to approve a plan so your effort is not wasted.
2. Check `docs/product.md` for non-goals. A change that contradicts them needs a discussion first.

## Pull requests
- Branch from `dev` (`feat/<issue>-slug`, `fix/<issue>-slug`) and open the PR **into `dev`**, never `main`.
- Link the issue, describe what changed and what you ran, and update the docs the change touches **in the same PR**.
- Keep the PR to one reviewable change. No unrelated refactors or formatting churn.
- Maintainers may be using an AI-assisted workflow described in `AGENTS.md`; the same expectations apply to everyone.
- Never commit secrets. A local `secret-scan` hook runs for contributors using Claude Code; CI also checks.

## Reporting security issues
Do **not** open a public issue. See [SECURITY.md](SECURITY.md).

## Conduct
See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

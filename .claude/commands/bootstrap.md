---
description: Day-zero setup for a repo created from this template: identity, licence, GitHub plumbing, then stack (apps) or scaffold refresh (sites).
argument-hint: [project name]
disable-model-invocation: true
---

Bootstrap this repository. Preferred name: $ARGUMENTS

Load the `project-setup` skill and follow it end to end. In short:

1. Ask **one batch** of questions (name, one-line vision, who it is for, licence confirmation, linked repo for the product or site).
2. Fill the `{{NAME}}`-style placeholders across the repo, `docs/product.md`, the first ADR and `docs/status.md`.
3. Run `bash scripts/bootstrap.sh` (GitHub plumbing: branches, protection where available, labels, Project). Relay its warnings.
4. Stack: follow Step 4 of the skill. It differs per template; wherever a stack is proposed, wait for the human's confirmation.
5. Touch `.claude/.bootstrapped`, commit on a `chore/bootstrap` branch, open a PR into `dev`. The human merges it.

Do not start feature work in this command.

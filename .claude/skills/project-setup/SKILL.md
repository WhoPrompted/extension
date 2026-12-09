---
name: project-setup
description: Day-zero setup of a repo created from this template: identity, licence, GitHub plumbing, stack or scaffold. Use from /bootstrap, or when .claude/.bootstrapped is missing, docs/product.md still holds prompts, or `{{NAME}}`-style placeholders remain.
---

# Bootstrap (template-oss-tool)

Turn a fresh template copy into a named, wired, gated project. No product code is written here. If `.claude/.bootstrapped` exists, stop:
the repo is already bootstrapped.

## Step 1: Identity (ask once, in one batch)
- **Name** (repo slug and display title). Do not invent one.
- **One-line vision**, **who it is for**, **the problem**, **non-goals**, **what success looks like**.
- **Copyright holder** and licence confirmation: **MIT, no CLA** is the default. Confirm the copyright holder's name for the `LICENSE`.
- **Linked repo**: the website repo for this product, if one exists or is planned (owner/name), so the site can follow your releases.

## Step 2: Fill the repo
Replace every `{{NAME}}`-style placeholder (find them with `grep -rnE "\{\{[A-Z_]+\}\}" --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.claude .`; the `.claude/` files only mention them as documentation):
`{{NAME}}`, `{{TITLE}}`, `{{VISION}}`, `{{OWNER}}` (GitHub login), `{{COPYRIGHT_HOLDER}}`, `{{YEAR}}`, `{{LINKED_REPO}}`.
Write `docs/product.md` (what · who · problem · non-goals · success), `docs/decisions/0001-name-and-vision.md` (accepted), `docs/status.md`
(phase `build`, stack `not started`). Do not leave a placeholder behind; if a value is unknown, ask.

## Step 3: GitHub plumbing
Run `bash scripts/bootstrap.sh`. It preflights and degrades gracefully; relay every warning to the human verbatim. It handles:
the `main` branch (template copies only carry `dev`), default branch, branch protection where the plan allows, secret scanning where
available, merge settings, labels, Dependabot alerts, and the GitHub Project with its *Stage* field (ids saved to `.claude/project.json`).
If it stops on a missing token scope, give the human the exact `gh auth refresh` command it printed and wait.

## Step 4: Stack
Delegate to the **architect** agent with the answers from Step 1. It follows these steps; you relay and wait at the confirmation point.

1. **Brief.** Ask only what changes the design: what it does in one sentence and who runs it; **how users get it** (registry, release
   binaries, container, script, app store, SaaS); platforms and any single-binary requirement; network, credentials, daemon or one-shot;
   library vs CLI vs service vs GUI; fixed constraints (language, dependencies you refuse, ecosystem to fit). Write answers into
   `docs/product.md` **before** choosing anything.
2. **Choose the smallest stack that fits.** Read `references/stack-notes.md`. Prefer boring, maintained tooling and few dependencies.
   If two options are close, say so and let the human pick. When the choice is load-bearing, check current practice with a web search.
3. **Resolve versions live** (mandatory): npm `npm view <pkg> version` (and `dist-tags` if latest is a prerelease); Rust `cargo search`;
   Python `uv add`; Go `go list -m -versions <module>@latest`; others via the ecosystem's `add` command or registry API.
   Prefer the previous stable over an RC unless asked.
4. **Propose, then wait.** One short message: shape · stack + versions · distribution · why · rejected · cost/risk. No scaffolding yet.
5. **Scaffold** after confirmation: structure from the proposal, dependencies installed, simplest command running end to end.
   Do **not** add tests, lint or formatters yet (`build` phase); they arrive in `harden`.
6. **Record**: ADR `0002-stack.md` (accepted, with resolved versions and date), `docs/architecture.md`, and `.claude/checks.json`
   -> `build.compile` and `build.typecheck` (only commands that were actually run; leave `harden.*` for the qa agent), plus a first
   draft of the `release-procedure` skill's procedure.
7. **Verify**: run `node .claude/hooks/run-checks.mjs` and the simplest command yourself and report the observed result.
   Add a minimal CI workflow that runs `node .claude/hooks/run-checks.mjs` (resolve action versions live).

## Step 5: Close out
1. `touch .claude/.bootstrapped`.
2. Branch `chore/bootstrap`, commit, push, open a PR **into `dev`** (the human merges it; this is the only PR allowed to contain no linked issue).
3. Tell the human what to run next: `/idea <first thing to build>`.

## Anti-patterns
- Choosing a stack before the product brief is written.
- Writing a version you did not resolve live in this session.
- Scaffolding before the human confirmed the choice.
- Leaving a `{{NAME}}`-style placeholder or a `pending` ADR after bootstrap.
- Documenting a command you did not run.

# 0012. Test with node:test on an esbuild bundle, lint with ESLint and typescript-eslint, format with Prettier

- Status: accepted
- Date: 2026-12-10
- Issue: none (harden phase, v1)

## Context
- The harden phase needs tests, coverage, lint and format ([ADR 0002](0002-stack.md) left them for harden and pinned TypeScript 6.0.3 for the typescript-eslint peer range).
- The code has no runtime dependencies. A new test dependency (Jest, Vitest, c8) would be the first tool that can break on a Node upgrade, and the source is only about 1,700 lines.
- Two parts are hard to test the usual way: the extension imports `vscode`, which exists only inside the editor, and the capture hook and the uninstall script write to `~/.claude/settings.json`, editor settings, `.git/config`, `.git/hooks/pre-commit` and `~/.whoprompted`.
- CI runs Node 22 on `ubuntu-latest` (an older git than the 2.54 the config hook needs); development runs newer Node and git.

## Decision
The human chose these on 2026-12-10.

1. **Tests and coverage:** Node's built-in `node:test` and `node:assert`, and Node's built-in coverage (`--experimental-test-coverage`). No new test dependency.
   `scripts/test.mjs` bundles every `test/*.test.ts` into one file with the esbuild that is already installed, aliases `vscode` to a small stub (`test/vscode-stub.ts`), and runs it in one process.
   One bundle, not one per file: Node merges the coverage of the same source file from several bundles badly (lines covered in one bundle show as uncovered).
   `npm test` builds first, because the end-to-end tests run `dist/hook.js` and `dist/uninstall.js`.
2. **Lint and format:** ESLint with `typescript-eslint` (its peer range accepts TypeScript below 6.1.0) and `@eslint/js`, plus `prettier --check`. Prettier is configured to the existing style (single quotes, trailing commas, print width 200) so the one-time reformat was small; it is its own `style:` commit.
   `no-explicit-any` is off (hook events, records and settings are untrusted JSON read as `any` and checked by hand); `cond && call()` statements and empty `catch` blocks are allowed (the code swallows errors on purpose, so nothing reaches the agent or the user).
3. **Scope of end to end:** the real-thing tests run the built `dist/hook.js` and `dist/uninstall.js` against a temp git repository and a temp HOME. Extension logic is unit-tested against the `vscode` stub. `@vscode/test-electron` is not used; hover and UI flows stay a manual Extension Development Host checklist (kept in `docs/status.md`).
4. **Hermetic by construction:** `test/setup.ts` is imported first by every test file. It points `HOME`, `USERPROFILE`, `XDG_CONFIG_HOME` and `GIT_CONFIG_GLOBAL` at a throwaway folder, sets `GIT_CONFIG_NOSYSTEM` and a git identity, and asserts `os.homedir()` is the sandbox before any `src/` module loads (`install.ts` reads the home folder at import time). Tests never touch the real home or this repository's own `.git`.
5. **Git version:** tests that depend on the commit-hook form do not assume it. A `git` shim on `PATH` that reports version 2.43.0 (`withOldGit`) runs the pre-2.54 path, so CI (older git) and a developer machine (newer git) both exercise both paths.

Versions resolved live on 2026-12-10 (exact pins in `package.json`):

| Tool | Version | Note |
|---|---|---|
| eslint | 10.16.0 | needs Node `^20.19 \|\| ^22.13 \|\| >=24` |
| typescript-eslint | 8.75.0 | peer `typescript >=4.8.4 <6.1.0`, matches 6.0.3 |
| @eslint/js | 10.0.1 | |
| prettier | 3.10.2 | |

## Alternatives considered
- Vitest or Jest: nicer mocking and watch mode, but a dependency tree for a 1,700-line code base, and the `vscode` module still needs an alias.
- c8 for coverage: correct merging across processes, but a dependency; the single bundle makes Node's own numbers usable.
- `@vscode/test-electron`: tests the real UI, but downloads an editor, needs a display on CI and is slow. Rejected for v1; the hover and onboarding flows stay manual.
- Node's native type stripping instead of esbuild: sources import without file extensions, and `vscode` would need a loader hook.
- Biome instead of ESLint and Prettier: one tool, but the human chose the two widely used ones.

## Consequences
- Dependencies stay at devDependencies only; nothing new ships in the `.vsix` (`.vscodeignore` already excludes everything except the three `dist` files).
- Node's coverage is experimental and its report has noise: the `import` lines of each file show as uncovered, so the line percentages read a few points low. Use them to find files with no tests, not as a gate; no coverage threshold is enforced.
- The `vscode` stub is a model of the API, not the API. It can drift from the editor; the manual checklist covers what it cannot.
- A known gap, not testable without a race: `behindSymlink` is checked, then the file is written (no `O_NOFOLLOW`).

## Confirmation
Accepted when the human gave these decisions at the start of the harden pass. Implemented in `scripts/test.mjs`, `test/`, `eslint.config.mjs`, `.prettierrc.json` and the `harden` commands in `.claude/checks.json`.

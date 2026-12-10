# Status

> Owned by the `release-train-engineer`. Updated as work lands. The GitHub `stage:` labels are the source of truth; this is the readable summary.

- **Phase:** release
- **Stack:** TypeScript VS Code extension + Node hook ([ADR 0002](decisions/0002-stack.md))
- **Bootstrapped:** yes (2026-12-09)

## Current focus
Release 1.0.0 (`major`, the first public release). The release PR `chore/release-1.0.0` into `dev` bumps `package.json` and `package-lock.json`, writes the `CHANGELOG.md` entry and fills `.claude/checks.json -> release`. The `dev` -> `main` promotion PR follows once it is merged. Shipped: #2 to #5, #8, #11, #13, and the hardening fixes #25, #28, #36 (all merged into `dev`, `stage:hardening` until the release is published).

#9 (product website, code in the private website repo) is done. The site deploys only on release day: the deploy refuses while the hover screenshot is a placeholder or either store listing is missing.

## Queue (ordered)
1. Merge the release PR into `dev` (human).
2. Promotion PR `dev` -> `main` (merge commit), declaring the 1.0.0 bump (human merges).
3. Create the GitHub release `v1.0.0` on `main`; that starts `.github/workflows/publish.yml`.

Not queued: v1.1 findings #26, #32, #33, #34, #35 (accepted risks, listed in the changelog and `docs/security.md`), and v1.1 ideas #6, #7, #15, #18, #23. v1.2: #17. v2: #30, #31. All `stage:idea`.

WIP: 0 in `stage:building`.

## Blocked
Nothing. Both release blockers (#36, #25) are fixed and merged. G4 (`/release major`) was run on 2026-12-10.

## Handoff
Next, in order (the human):
1. Merge the release PR (`chore/release-1.0.0` into `dev`; squash is fine).
2. Merge the promotion PR `dev` -> `main` with a **merge commit** (not squash, or `dev` and `main` diverge).
3. Create the GitHub release `v1.0.0` targeting `main` (`gh release create v1.0.0 --target main --title v1.0.0 --notes-file <the 1.0.0 changelog entry>`). Publishing it starts `publish.yml`: one job builds the `.vsix`, then `marketplace` and `openvsx` publish that file. Check both jobs are green; re-run only a failed one (`--skip-duplicate` makes that safe).
4. Verify from a clean install: uninstall any local `WhoPrompted.whoprompted` build first, install `PrakashSewani.whoprompted` from the Marketplace (and the Open VSX build in a fork), run "WhoPrompted: Manage agent hooks".
5. Release day for #9: the hover screenshot, the Cloudflare token and the website repo secrets, then deploy the website.
6. Then DevOps/Release moves shipped issues to `stage:released`, replaces the DRAFT in the `release-procedure` skill with what actually worked, and the phase goes back to `build`.

Manual checks with no automated test (ADR 0012); run them in an Extension Development Host before step 3 if not done:
- #3: a new edit shows within about 1 s in a repo whose `.git/whoprompted` did not exist yet, and in a worktree.
- #4: onboarding offer, Node-missing message, scope and sharing pickers, diff tabs, Apply, and a second run that reports nothing to change.
- #5: the `TESTING.md` checklist in `../playground`.
- #11: hover a Claude Code line with a local session and click Open session; a record with no transcript shows "not found on this machine"; with `claude` off PATH it shows "not installed".
- #13: Manage agent hooks (status, Remove and Restore diffs), then uninstall the extension and restart the editor to see the hooks go.

Prerequisites for #8 (P1 to P3 in `.claude/skills/release-procedure/SKILL.md`): the Open VSX namespace `PrakashSewani` exists and stays unverified until EclipseFdn/open-vsx.org#17039 is granted. The `VSCE_PAT` and `OVSX_PAT` repo secrets are set.

Release checks: `.claude/checks.json -> release` now runs build, typecheck, lint, format, test and `npm audit --omit=dev` plus the secret scan. The audit is the production-dependency audit on purpose: the two open Dependabot alerts (#34) are dev-only and unreachable, so a full audit would fail on them. `vsce package` points README images at `raw/HEAD`, which is `dev`.

## Last hardening report
QA (2026-12-10). Tooling: ADR 0012 (`node:test` on an esbuild bundle, ESLint + typescript-eslint, Prettier). `node .claude/hooks/run-checks.mjs harden` passes on Node 26 and on Node 22.24; also run with a `git` shim reporting 2.43 (CI-like, pre-2.54 hook form).
- **Tests:** 107 (104 pass, 1 skipped when a real `claude` is in a fixed search folder, 2 `todo` for open bugs). Unit tests against the `vscode` stub; end to end: `dist/hook.js` capture and share, onboarding into a temp HOME and repo, commit, clone, and `dist/uninstall.js` (last-editor, fail-safe, symlink cases). A mutation spot check on `src/` (10 deliberate breakages): 9 are caught by the suite, one is equivalent (a crash instead of an early return).
- **Coverage** (Node built-in; the `import` lines of every file show as uncovered, so read the numbers a few points low; it varies by about 3 points per run): all `src/` about 79% lines, 90% branches, 96% functions. Weakest files: `onboarding.ts` 56% (VS Code UI flow, manual checklist), `store.ts` 80%, `spool.ts` 78% (imports only), `install.ts` 85%, `capture.ts` 89%, `uninstall.ts` 94%.
- **Caps (#5):** 20,000 hashed lines make a 380 KB pack line (cap 1,000,000), so the line-hash cap is safe; above it the record keeps `content_hash` and loses `line_hashes` (about 450 bytes up to 100,000 lines, still loaded). The real limit is the number of separate ranges: about 146 bytes each, skipped from about 6,850 (#26). `annotate` per keystroke: 6 ms at 10,000 lines, 34 ms at 50,000 (the cap); above 50,000 it uses the whole-range check (about 0 ms).
- **Node 18:** `dist/hook.js` capture and `share` run correctly on Node 18.20.8 (record written, pack created, exit 0, no output).
- **Bugs filed:** #25 (medium, v1): backup copies of two same-named files in one millisecond collide, so uninstall and Remove skip clones; breaks #13 AC9 for two or more clones. #26 (low, v1.1): a record with more than about 6,850 separate ranges is dropped whole by the store.
- **Gaps:** hover, annotation and onboarding UI are manual (no `@vscode/test-electron`); the `vscode` stub can drift from the real API; `behindSymlink` check-to-write race (no `O_NOFOLLOW`) not testable; `.github/workflows/publish.yml` (#8) never run, needs the first release; Windows paths and the `vscode:uninstall` run by a real editor were not run; the git shim run was local. CI on PR #27 (GitHub Actions, Node 22) runs the harden checks and passes.

Security (2026-12-10). Threat model in `docs/security.md`. Recommendation: `block` until #36 is fixed or the Windows share step is withdrawn; then ship with known risks.
- **Findings:**
  - #36 (medium, v1): on Windows the share step runs git by bare name, so a `git.exe` committed at the repo root runs at commit time.
  - #32 (medium, v1.1): a crafted trace pack can stall the extension host (no cap on entries per file, quadratic weak-line matching).
  - #33 (low, v1.1): the `mayRun` containment check is case-sensitive on macOS.
  - #35 (low, v1.1): workflow actions are pinned by tag, not SHA.
  - #34 (low, v1.1): both minimatch Dependabot alerts. They are dev-only via `@vscode/vsce` and not reachable; the fix is one `overrides` entry.
- **Checked:**
  - Secrets: the tree scan and the full history are clean.
  - `npm audit --omit=dev` is clean.
  - The code paths behind the hook command quoting, the UUID gate and terminal launch, hover escaping and the enabled command, and the uninstall fail-safes.
  - Repository security settings: secret scanning, push protection and private vulnerability reporting are on.
- **Accepted:** the symlink check-to-write race. It needs a local writer already, and only the previewed content is written.
- **Not checked:** anything on Windows, a real VS Code host, a `publish.yml` run.

Docs (2026-12-10).
- #28 fixed: the README "Turn it off" text and the banner now match v1 (Claude Code only, no agent logo). The PNG was re-rendered from the SVG with resvg and the Inter and DejaVu fonts.
- README notes symlinked paths, ranges made only of weak lines, and Restore's symlink refusal.
- ADR 0008 states the same-line newest-wins trade-off, also noted on #15.
- `docs/security.md` is linked from README, CONTRIBUTING and SECURITY. CONTRIBUTING has a maintainer note on reviewing `.agent-trace/` packs in outside PRs.
- The release skill records the Open VSX namespace state: it exists, and stays unverified until EclipseFdn/open-vsx.org#17039 is granted.
- Every command in README, CONTRIBUTING and docs/ was run in a temp HOME and passed, except those that need a real editor, tokens or a publish.

# 0007. Install hooks from one stable per-user folder, and mark every line onboarding adds

- Status: accepted; the uninstall consequence is amended by [ADR 0011](0011-uninstall-removes-recorded-hooks.md); decision 2 is amended for Claude Code on Windows by [ADR 0032](0032-windows-claude-code-hook-and-no-capture-budget.md); the preview of the git config in decision 5 is amended by [ADR 0036](0036-git-config-preview-from-git.md)
- Date: 2026-12-10
- Issue: #4

## Context
- The extension's own folder changes with every version (`~/.vscode/extensions/whoprompted.whoprompted-<version>/`), and differs per editor (VS Code, Insiders, Cursor, VSCodium).
  A hook config that points into it breaks on the next update (#4, AC12).
- ADR 0002 already says onboarding copies `hook.js` to a stable per-user path and re-copies it on activation. It does not name the path.
- Onboarding must be idempotent (#4, AC11), and Remove must delete only what WhoPrompted added (#13). Both need a way to find our lines.
- Repositories already use husky, lefthook, the pre-commit framework or `core.hooksPath`. Some of those files are committed; generated ones get overwritten.
- Git 2.54 added config-defined hooks (`hook.<name>.command` / `hook.<name>.event`). They run through the shell, before the hooks-directory hook, also when `core.hooksPath` is set, and `--no-verify` skips them.
  Checked locally with git 2.56 on 2026-12-10 (husky-style `core.hooksPath`: both hooks ran, config hook first).
- The hook needs Node.js: `dist/hook.js` is built for esbuild target `node18` and uses only `node:` built-ins. The human made Node.js 18+ an explicit requirement on 2026-12-10 (#4, AC2) instead of ADR 0002's fallback to VS Code's own executable.
- `.claude/settings.local.json` is not committed only if git ignores it. Claude Code ignores it when it creates the file; WhoPrompted may be the one creating it.

## Decision
1. **Stable runtime.** On every activation the extension copies its bundled `hook.js` to `~/.whoprompted/hook.js` (temp file, then rename), with its version in `~/.whoprompted/version`.
   It copies only when the content differs and the bundled version is not older, so two editors with different extension versions do not downgrade each other.
2. **One guarded command line**, used by every agent hook and the git hook. `<node>` is the absolute Node path found at install time:
   `[ -f "$HOME/.whoprompted/hook.js" ] && [ -x "<node>" ] && "<node>" "$HOME/.whoprompted/hook.js" [share] || true`.
   A missing Node or hook means no capture, never an error shown to the agent or a blocked commit.
3. **Markers.** Our agent hook entries are the ones whose command contains `.whoprompted/`; the git config hook is named `whoprompted`;
   a hook script block sits between `# >>> whoprompted` and `# <<< whoprompted`; ignore and attribute lines are matched exactly.
   Install skips what is already there; Remove deletes only these.
4. **Claude Code scope.** All projects: `~/.claude/settings.json`. This repository only: `<repo>/.claude/settings.local.json`.
   If that file is tracked, onboarding refuses and shows manual steps; if git does not ignore it, the same change adds it to `<git-dir>/info/exclude` (never to `.gitignore`).
5. **Git sharing hook, per clone.** Git 2.54 or newer: `git config --local hook.whoprompted.command <line>` and `hook.whoprompted.event pre-commit`.
   Older git: create `<git-path hooks>/pre-commit` (mode 755) only when `core.hooksPath` is unset and no pre-commit hook exists. Anything else: manual steps, no write.
6. **Backups.** Before changing an existing file, copy it to `~/.whoprompted/backups/<utc-time>-<random>-<file name>`, and append `{original path, backup path, time, created}` to `~/.whoprompted/backups/index.json`.
   A file onboarding creates is logged with `created: true` and no copy, so Restore deletes it.
7. **Writes** are temp file then rename. Onboarding re-reads each file just before writing and stops for that file if it changed since the preview.
   **Preview and approval:** each change opens as a read-only diff tab, then one non-modal notification asks "Apply" or "Cancel". It is not modal because a modal would cover the diff tabs the user must read (human-approved, #4, 2026-12-10).
   Cancel, closing the notification, or never answering writes nothing. If the toast hides, the notification waits in the notification centre (bell in the status bar, or "Notifications: Show Notifications"); it stays until answered or closed.
8. **Node.js 18 or newer is required** (the floor is the hook's build target, `node18`). The extension looks on `PATH`, then in the usual install folders (Homebrew, `/usr/local/bin`, nvm, fnm, Volta), and reads the version by running `<node> --version` once, without a shell, with a short timeout, off the activation path.
   Without a suitable Node, onboarding writes no hook. ADR 0002's fallback to VS Code's executable with `ELECTRON_RUN_AS_NODE=1` is not built; it waits on #7. Windows gets manual steps until #7 lands. Raising the floor needs a new build target and this line changed together.

## Alternatives considered
- `context.globalStorageUri`: a different folder per editor, and a path with spaces on macOS. Two editors would fight over which path the agent config holds.
- Pointing hooks into the extension's install folder: breaks on every update.
- Appending to an existing pre-commit script, husky or lefthook file: an earlier `exit` or `exec` skips our line, generated files are overwritten, and husky/lefthook files are committed. Config hooks avoid all three on current git.
- `git config --global` hook for "all repositories": sharing also needs per-repository ignore lines, and the human chose a per-repository offer.
- Running the hook through VS Code's executable (`ELECTRON_RUN_AS_NODE=1`) when Node is missing (ADR 0002): not measured yet, may be blocked in forks, and the path changes per editor. Deferred to #7.
- `node` from `PATH` instead of an absolute path: ADR 0002 chose the absolute path; agents started from a GUI often have a short `PATH`.

## Consequences
- Updates keep working: the agent config never changes, only the file it points to.
- If the hook later becomes a compiled binary (#7), it lives in `~/.whoprompted/` too, so the markers still find it and re-running onboarding rewrites the line.
- Uninstalling the extension leaves `~/.whoprompted/` and the hook entries. They keep capturing; "Manage agent hooks" Remove is the way out. (Amended by ADR 0011: the last editor's uninstall removes the recorded hooks.)
- Watch: an absolute Node path from a version manager (nvm, fnm) disappears when that version is removed; capture then stops silently. The status view in #13 should show it.
- Watch: a commit made with an older git than the one checked at install (some GUIs bundle their own) ignores the config hook; records wait in the spool.
- No Node.js 18+ means no capture, and Windows setup is manual, until #7 decides the Windows runtime and any no-Node fallback.
- This amends ADR 0002: Node is required, and its no-Node fallback is deferred to #7.

## Confirmation
Accepted with the plan of #4 at G2 on 2026-12-10. The Node.js requirement (decision 8) was decided by the human in #4 the same day. Built in #4.

## Note, 2026-12-12 (from #7)
The spike this ADR waited on is done ([finding](https://github.com/WhoPrompted/extension/issues/7#issuecomment-7650553687); [ADR 0002](0002-stack.md), section dated 2026-12-12). The editor-executable fallback (`ELECTRON_RUN_AS_NODE=1`) runs the hook but misses the 50 ms budget everywhere it was timed, and its path was confirmed stable only for VS Code and VSCodium on Windows: it is now #98. Windows automatic setup is #96, and what it writes depends on the runtime decision in #95; a compiled hook, if #95 chooses one, still lives in `~/.whoprompted/`. Where this ADR says "until #7" or "deferred to #7", read #96 (Windows setup), #95 (runtime) and #98 (no-Node). Decisions above are unchanged.

## Note, 2026-12-14 (from #96)
[ADR 0032](0032-windows-claude-code-hook-and-no-capture-budget.md) amends decision 2 for Claude Code on Windows: with Claude Code 2.1.139 or newer, the entry runs `node.exe` with `~/.whoprompted/hook.js` as its argument and no shell (exec form), so a missing Node or `hook.js` shows a non-blocking hook error instead of doing nothing; older or undetected Claude Code keeps the guarded line. On every OS, a missing Node.js 18+ is now an error on every window load, with no "Don't show again" (decision 8). Windows setup is automatic for Claude Code; where this ADR or its 2026-12-12 note says Windows setup is manual or waits on #96, read ADR 0032. Other decisions are unchanged.

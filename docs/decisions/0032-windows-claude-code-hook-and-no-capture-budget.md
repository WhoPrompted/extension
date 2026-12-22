# 0032. On Windows, Claude Code runs the hook with no shell; capture has no time budget (amends 0002, 0007)

- Status: accepted (approved at G2, 2026-12-14)
- Date: 2026-12-14
- Issue: #96

## Context
- ADR 0002 promised the hook stays under 50 ms and said a failed Windows spike moves the hook to a compiled binary. The #7 spike failed the budget on Windows in every form ([ADR 0002](0002-stack.md), section dated 2026-12-12), and a binary does not remove a shell's start cost. The runtime question (#95) is parked.
- Windows setup for Claude Code is manual today. Its line points into the extension's versioned folder, so capture stops at the next extension update.
- Claude Code hooks accept `args` (exec form): with `args` set, `command` is spawned directly, with no shell. On Windows `command` must resolve to a real executable; an absolute `node.exe` path does. Shell-form hooks run in Git Bash on Windows, or in PowerShell when Git Bash is missing. Source: https://code.claude.com/docs/en/hooks, read 2026-12-14.
- `args` arrived in Claude Code **2.1.139** (Claude Code `CHANGELOG.md`, 2.1.139: "Added hook `args: string[]` field (exec form)"), read 2026-12-14. An older Claude Code given `args` would run `node.exe` with the event on stdin, or reject the settings.
- ADR 0007 decision 2's guard (`[ -f … ] && [ -x … ] && … || true`) needs a shell. Exec form has none.
- Node.js 18+ is a stated requirement (ADR 0007 decision 8).

## Decision
1. **No capture time budget.** The 50 ms budget and ADR 0002's "move to a compiled binary if it fails" rule are withdrawn. Capture runs only in the agent's own hook call after the edit, never in the background or detached. No timing work (spikes, measurements, timing criteria) until users report a problem. ADR 0002's stack decision stands.
2. **Windows Claude Code entry, exec form.** `{ "type": "command", "command": "C:/…/node.exe", "args": ["C:/Users/<u>/.whoprompted/hook.js"] }`: the absolute Node path from setup and the stable hook copy (ADR 0007 decision 1), both with forward slashes so the `.whoprompted/` marker matches and `safeNode` accepts the path.
3. **Git Bash line as the fallback.** Setup writes ADR 0007's guarded line instead when the installed Claude Code is older than 2.1.139 or its version cannot be determined. The version is read from files only, never by running `claude` (ADR 0017): the newest folder in `~/.local/share/claude/versions/`, `%APPDATA%/npm/node_modules/@anthropic-ai/claude-code/package.json`, and `anthropic.claude-code-<ver>` editor extension folders. Exec form needs at least one install found and every install's newest version at 2.1.139 or newer. A working Git Bash entry is left alone after Claude Code upgrades. Setup never updates Claude Code.
4. **Amends ADR 0007 decision 2 for the exec form only.** A missing Node or `hook.js` makes Claude Code show a non-blocking hook error on each edit until setup or Remove fixes it. The owner accepts this because Node.js is a stated requirement. Every other hook line keeps the guard.
5. **Missing Node is an error, every OS.** When Node.js 18+ is not found, the extension shows an error message (not a warning) on every window load, in VS Code and Open VSX editors, with no "Don't show again".
6. **Old hand-added entries.** One predicate, `ours(hook)`, marks WhoPrompted's Claude Code entries: `command` or any `args` item contains `.whoprompted/`, or matches the old manual Windows path `/\.whoprompted-\d[^\\/"]*[\\/]dist[\\/]hook\.js/i` (the versioned extension folder, as in `holdsWhoPrompted` in `uninstall.ts`). Status, Remove, uninstall and setup all use it; setup replaces such an entry like a stale one, so two never run side by side.
7. **No git process on Windows.** Repository scope finds `info/exclude` from the git dir (`commondir` for a linked worktree) and decides "git tracks this file" by a byte search for `.claude/settings.local.json` in `<gitdir>/index`, only for index versions 2 and 3 (read from the header; version 4 stores paths without their shared prefix, so the full path is not in the file). A version 4 index, one that cannot be read (anything but a missing file), one without the `DIRC` signature or with any other version refuses with a "could not check" manual step, whether or not the file is tracked (#147); a missing index means nothing is tracked. A false positive refuses and shows the manual step.

## Alternatives considered
- Git Bash line whenever Git Bash is found, exec form only without it: keeps the guard, but adds Git Bash detection and a slower shell start on the common path. The owner chose exec form (2026-12-14).
- Compiled hook binary (ADR 0002's old rule): a second language and build matrix, and it does not remove a shell's cost. Withdrawn with the budget.
- Background (`async`) capture: rejected; capture stays in the agent's hook call.
- Running `claude --version`: runs a third-party binary from setup (ADR 0017 reads files only).

## Consequences
- Windows Claude Code setup gets the macOS/Linux flow (preview, backup, markers, status, Remove, Restore, uninstall), and capture survives extension updates.
- A leftover exec-form entry is not inert: deleting `hook.js` (uninstall, ADR 0011; Remove all data, ADR 0031) no longer silences it. Both remove the entry first; status flags an entry whose Node or `hook.js` is gone, and startup restores `hook.js`.
- Known limit: if version detection misses a newer Claude Code and Git Bash is absent, the Git Bash line runs in PowerShell and fails. The owner's hands-on Windows check (#127) covers it.
- Known limit: the index byte search still misses split-index and sparse checkouts (version 4, an unreadable or an unknown-version index refuse instead, #147); the result is a missed refusal, and the preview still shows the file.
- Re-plan if Windows shows exec form rejected or `args` ignored, if Windows setup needs a git process, or if Claude Code's settings schema changes what `strip` can round-trip.
- Users see no capture-time promise in the docs; a slow-hook report reopens #95.

## Confirmation
The owner accepted exec form and its visible hook error, and added the every-load Node.js error, in [#96](https://github.com/WhoPrompted/extension/issues/96#issuecomment-7703494644) on 2026-12-14; the budget withdrawal and version rule are the owner's answers on #96 the same day. Plan approved at G2 on 2026-12-14.

# 0031. Remove all data deletes what WhoPrompted recorded or can see, never committed files (amends 0011)

- Status: accepted (approved at G2, 2026-12-13)
- Date: 2026-12-13
- Issue: #115

## Context
- `vscode:uninstall` has no UI and 5 s (ADR 0011), so a "delete my data too" choice can only live in **Manage agent hooks**, before uninstalling.
- WhoPrompted's local data: `~/.whoprompted/` (hook copies, `backups/` and its index, `editors.json`, `offered/`), each clone's spool `<absolute git dir>/whoprompted/` (per worktree: `<common dir>/worktrees/<name>/whoprompted/`), and the extension's `globalState` in each editor.
- The backup index (`original` paths) is the only list of clones WhoPrompted set up. Capture writes a spool in **any** repository an agent edits once a user-level hook exists, so clones with a spool are a superset of the clones in the index.
- The uninstall script already holds the "remove every recorded hook" rule: each distinct `original`, typed by `kindOf`, symlinks skipped, `removeChange`, `applyChanges`. `kindOf` already refuses the committed Copilot file and the `.gitignore`/`.gitattributes` entries.

## Decision
1. **Hooks:** the same rule as the uninstall script, moved into one exported function in `install.ts` that both call. Not the Remove flow (`planRemove`), whose scope is the open repository and which includes the committed Copilot file.
2. **Spools:** `<dir>/whoprompted` and `<dir>/worktrees/*/whoprompted` for each git dir derived from index paths (a `config` file's folder; `hooks/pre-commit`'s grandparent; `<root>/.git` for a `.gitignore`/`.gitattributes` entry when it is a folder), plus the open workspace's repository. A git dir counts only if it holds `HEAD`. No git process, no disk scan.
3. **Order:** hooks, then spools, then `~/.whoprompted/` last (a hook left behind is already inert through the ADR 0007 guard), then this editor's `globalState` keys. Anything that is or sits under a symlink, including `~/.whoprompted` itself, is skipped and named.
4. **Kept:** committed `.agent-trace/`, the committed Copilot hook file, `.gitignore`/`.gitattributes` lines, spools in clones not in the index and not open, other editors' `globalState`.

## Alternatives considered
- Reuse `planRemove`/`execute` as is: wrong scope (one repository), touches a committed file, and its confirmation promises backups this action deletes.
- Find clones by scanning the disk: slow, unbounded, and reads folders WhoPrompted never touched.
- Ask git for each clone's git dir: spawns git in repository cwd, which ADR 0011 avoided.

## Consequences
- One shared function for "every recorded hook"; the uninstall script's behaviour is unchanged.
- Not every spool is found; the confirmation and README say which stay.
- Any editor start (this one after a reload, or another editor) recreates `~/.whoprompted/` until the extension is uninstalled.

## Confirmation
The human approved the plan for #115 at G2 on 2026-12-13. Built in #115; the rule is `planRemoveRecorded` and `findSpools` in `install.ts`.

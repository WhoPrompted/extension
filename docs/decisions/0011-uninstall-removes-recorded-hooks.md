# 0011. On uninstall, the last editor with WhoPrompted removes the hooks recorded in the backup index (amends 0007)

- Status: accepted
- Date: 2026-12-10
- Issue: #13

## Context
- ADR 0007 left hooks in place on uninstall ("Remove is the way out"). #13 AC9 asks for the opposite: uninstalling is the first undo a Marketplace user tries.
- VS Code's only uninstall hook is `scripts["vscode:uninstall"]` in `package.json` (checked 2026-12-10 against the manifest docs and `microsoft/vscode` `main`, `src/vs/platform/extensionManagement/node/extensionLifecycle.ts` and `extensionManagementService.ts`):
  - It must be `node <path>` inside the extension folder. VS Code `fork()`s it (Electron's Node, no `vscode` API, no UI, output only in the log).
  - It runs when the editor next **starts** after the uninstall, during clean-up of extensions marked as removed, and only when no version of the extension is left installed in that editor. An update does not trigger it.
  - It is **killed after 5 seconds**.
- `~/.whoprompted/` is shared by every editor on the machine (VS Code, Insiders, Cursor, VSCodium; ADR 0007 decision 1). Each editor has its own extensions folder and runs its own uninstall script.
- Every file onboarding changed is already in `~/.whoprompted/backups/index.json` (`original` path, ADR 0007 decision 6), including each clone's git config or `pre-commit`. No new store is needed to find them.
- Windows writes nothing automatically (until #7), so the index holds nothing to remove there.

## Decision
1. A third build entry, `dist/uninstall.js` (no `vscode` import), registered as `"vscode:uninstall": "node ./dist/uninstall.js"`. It reuses the Remove rules from `install.ts` (#13 AC5, AC6), with no prompt.
2. **Last editor out.** On every activation (non-Windows), the extension adds the parent of its own folder (the editor's extensions folder) to `~/.whoprompted/editors.json`.
   The uninstall script drops its own extensions folder from that list, then keeps only folders that still hold a `*.whoprompted-*` extension. If any remain, it removes nothing and exits. A missing or corrupt list also removes nothing (fail safe), and folders are compared by real path. When that other editor is uninstalled in turn, its script does the clean-up.
3. **What it removes.** For each distinct `original` in the index that still exists: our entries in a Claude Code settings file, the `whoprompted` config hook (`git config --file <config> --remove-section hook.whoprompted`, no shell, no repository cwd), and the marked block in a `pre-commit` script. `.gitignore`, `.gitattributes` and `info/exclude` entries are skipped (#13 AC10).
   A file that is, or sits under, a symlink (any folder above it) is skipped. A file without our marker, or that does not parse, is skipped. Each changed file is backed up first, as Remove does.
4. Then it deletes `~/.whoprompted/hook.js` and `~/.whoprompted/version` (human decision, #13, 2026-12-10), so any entry it did not record (hand-added from manual steps) becomes inert through the guard in ADR 0007 decision 2. Backups, the index and trace records stay.
5. Budget: everything runs in parallel and the script exits well under 5 seconds; a file not reached is left as it was (the guarded hook line never fails a commit).

## Alternatives considered
- Keep ADR 0007 (leave hooks, Remove is the way out): hooks keep capturing after the user said no. Rejected by #13.
- Remove everywhere on any uninstall, without the editor list: a second editor that still has WhoPrompted silently stops capturing.
- Only delete `~/.whoprompted/hook.js` (entries stay, inert): one call, covers unrecorded entries, but leaves our lines in the user's files; and the other editor re-copies it on its next start anyway.
- Clean up from `deactivate()`: it also runs on every window close and update, and cannot tell an uninstall apart.

## Consequences
- Uninstall is a real undo on macOS and Linux, but only from the editor's next start; until then hooks still run. The status view and docs must say so.
- Nothing tells the user what was removed (no UI exists then). The log of the shared process holds the script's output.
- One more file in `~/.whoprompted/` and one more build entry. The 5-second kill bounds how many clones can be cleaned; watch it.
- Hooks added by hand from manual steps are made inert, not removed.
- Windows manual hook lines (`windowsPlan`) point into the versioned extension folder with no guard; they already break on update and are untouched by this. Left to #7.
- Amends ADR 0007's consequence "Uninstalling leaves `~/.whoprompted/` and the hook entries".

## Confirmation
Accepted when the human approved the plan of #13 (G2, 2026-12-10), with the answers recorded on the issue. Implemented in #13 (`src/extension/uninstall.ts`). Not yet run in a real editor uninstall (see `docs/status.md`).

## Note, 2026-12-12 (from #7)
#7 is done ([finding](https://github.com/WhoPrompted/extension/issues/7#issuecomment-7650553687)). The Windows work left to it now belongs to #96: automatic setup, cleanup on uninstall for Windows, and the manual hook lines that point into the versioned extension folder and break on update. Where this ADR says "until #7" or "Left to #7", read #96. Decisions above are unchanged.

## Note, 2026-12-13 (from #115)
The rule in decision 3 now lives in one function, `planRemoveRecorded` in `install.ts`, which the uninstall script and **Remove all data** both call (ADR 0031). Decisions above are unchanged.

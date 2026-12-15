# 0010. Open a Claude Code session by starting the CLI directly with a checked UUID, in a VS Code terminal

- Status: accepted (decisions 1 to 4 and the Windows position amended by [0035](0035-open-session-for-every-agent.md): every agent, Windows, a transient terminal)
- Date: 2026-12-10
- Issue: #11

## Context
- #11 turns the hover's action into "Open session" for Claude Code lines. The session ID comes from a record that may be committed by a teammate or an attacker (ADR 0003, 0006), so it is untrusted input that now reaches a process launch.
- Checked on 2026-12-10 against Claude Code 2.1.332 (`claude --help`) and the official docs (code.claude.com: *Manage sessions*, *VS Code extension settings*, *Launch sessions from links*):
  - `claude --resume <session-id>` works from any directory. It looks in the current project and its git worktrees first, then in every other project on the machine, and resolves there only if exactly one other project holds that ID. Otherwise it prints `No conversation found with session ID: <id>` and exits without starting a session (observed: exit 0, no session).
  - `--resume <value>` also accepts a session name, a transcript path, or a search term for the picker. Only a UUID is unambiguous.
  - Transcripts live at `<config>/projects/<project>/<session-id>.jsonl`, `<config>` = `$CLAUDE_CONFIG_DIR` or `~/.claude`. Claude Code deletes them after 30 days by default.
  - `vscode://anthropic.claude-code/open?session=<id>` is documented, but it resumes only "from the folder open in VS Code", needs the Claude Code extension, and "if the session isn't found, a fresh conversation starts".
  - `claude-cli://open` deep links have no session parameter and open an external terminal.

## Decision
1. **Validation.** "Open session" is offered only for `claude-code` records whose session ID is a UUID (`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`, case-insensitive). The command handler checks it again. Any other ID keeps today's "Copy session ID" link (ADR 0006).
2. **Local check first.** The handler looks for `<config>/projects/*/<id>.jsonl`. It reads directory names and checks whether the file exists. It never reads the transcript and never uses a path from a record. If no file is found, it shows a single message ("not on this machine") with a "Copy session ID" button, and nothing opens.
3. **Launch without a shell.** `claude` is found with the existing `find()` in `node.ts` (PATH plus the usual install folders). The extension calls `vscode.window.createTerminal({ name, shellPath: <absolute claude>, shellArgs: ['--resume', id], cwd: <repo root of the document> })`. It never uses `sendText`, and no shell parses the ID. If `claude` is not found, it shows a single message with a "Copy session ID" button.
4. **Hover rule (amends 0006).** Each hover still has exactly one command link, and exactly one command is enabled in it: either `whoprompted.openSession` or `whoprompted.copySessionId`.

## Alternatives considered
- **`vscode://anthropic.claude-code/open?session=`**: it silently starts a fresh conversation when the ID is missing (this breaks #11 AC5). It only searches the open folder, so sessions from other worktrees or subfolders fail. It needs the Claude Code extension (this breaks AC3). Revisit it as an opt-in setting later.
- **Terminal `sendText("claude --resume <id>")`**: the ID reaches a shell. It also races with the shell's startup and depends on the shell's rc files. Even with a validated ID, this is the wrong shape.
- **Use the spool record's `transcript_path`**: it exists only for local spool records, not for committed ones. The directory scan covers both with one rule.
- **No local check, let the CLI report**: the CLI message shows in a terminal, which is not the single explained message that AC4 asks for.

## Consequences
- No shell injection path exists. The check and the launched CLI share the extension host's environment, so they agree on `CLAUDE_CONFIG_DIR`.
- New: the extension starts an agent process (`claude`), only when the user clicks. `docs/architecture.md` (Contracts, Invariants) must say so.
- Users who have only the Claude Code VS Code extension, with no CLI on disk, get the "not installed" message. A panel path is left for later.
- Known gap: if the ID exists in two or more other projects and none of them is the current one, the check passes but the CLI reports not found in the terminal. No session starts.
- The "not on this machine" message cannot tell a teammate's session from one Claude Code cleaned up after 30 days. The wording must cover both.
- Windows: `find()` may return `claude.cmd`, and `shellPath` cannot run a `.cmd` directly. Windows waits for #7, as onboarding does.

## Confirmation
Confirmed by the human at G2 (2026-12-10). Spike during the build (Claude Code 2.1.332, `claude -p --resume <id>`): a session created in one folder and resumed from an unrelated folder, and from a git worktree of the same repository, resolved the same ID and ran in the folder it was launched from, not the original one. The extension therefore launches in the repository root of the active document. Resuming from another project also writes the transcript into that project's folder.

## Note, 2026-12-12 (from #7)
Open session on Windows never depended on #7's measurement. It is now #97 (the `.cmd` launch problem above). Where this ADR says "Windows waits for #7", read #97. Decisions above are unchanged.

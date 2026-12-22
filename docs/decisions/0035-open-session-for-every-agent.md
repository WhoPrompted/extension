# 0035. Open a session with each agent's own resume command, started directly, after a local check that the session exists

- Status: accepted (amends 0010 decisions 1 to 4 and its Windows position, and 0017 decision 5)
- Date: 2026-12-15
- Issue: #97 (absorbs #87)

## Context
- #97 extends Open session from Claude Code on macOS and Linux to all five agents on three systems. The session ID and the agent's name come from a record, so both are untrusted (ADR 0010, `docs/security.md`).
- Resume commands: `claude --resume <id>`, `codex resume <id>`, `copilot --resume=<id>`, `opencode --session <id>`, `pi --session <id>`. opencode's own help says it creates the session if the ID does not exist.
- On Windows an npm install puts a `.cmd` shim on PATH. A `.cmd` runs through `cmd.exe`, which parses the arguments by its own rules. Read from the packages on 2026-12-15, the shim stands for the package's `bin`: an `.exe` in `@anthropic-ai/claude-code` 2.1.347 and `@opencode/cli` 2.5.1; a Node script in `@openai/codex` 0.177.4, `@github/copilot` 1.0.127 and `@earendil-works/pi-coding-agent` 1.10.0 (Node.js 22.19 or newer).
- Observed on macOS, 2026-12-15: with opencode 2.5.1, `opencode api GET /api/session/<id>` exits 0 for a known ID, and prints `HTTP 404` and exits 1 for an unknown one, creating nothing. With Copilot CLI 1.0.125, most folders in `session-state/` held no `events.jsonl`, so a folder alone does not show there is a conversation.
- VS Code's source (1.108.0): a terminal that is not transient is started again, with the same program and arguments, when the editor restores it after a restart.

## Decision
1. **One optional `resume` in an agent's editor part** replaces `openCommand`: the ID format, the arguments, the npm package behind a Windows shim, and the existence check. `session.ts` stays the only place that starts a terminal. The one command `whoprompted.openSession` takes the session ID and the agent's slug (none means Claude Code). Both are checked again on the click; the slug only selects an entry in the fixed agent list.
2. **ID formats.** A UUID for Claude Code, Codex CLI, Copilot and pi, lower-cased as today. `ses_` followed by letters and digits only (64 at most) for opencode, never changed, because its case matters. Any other valid ID keeps Copy session ID.
3. **Check first, and fail closed.** A terminal opens only after the session is found. Claude Code, Codex and pi: a file name holding the ID in the agent's own session folder. Copilot: `session-state/<id>/events.jsonl`. Names and existence only; no conversation is read and no path comes from a record or a repository file. opencode: `opencode api GET /api/session/<id>`, run without a shell, from the home folder, with a time limit, and only for version 2 or newer; its output is discarded. Found, not found and could not check are three answers, and only the first opens a terminal.
4. **No shell, on any system.** A program or an `.exe` is started directly with an argument array. A `.cmd` is never started: its program is read from `<shim folder>/node_modules/<the agent's fixed package name>/package.json` (`bin`), must be inside that package, and runs directly if it is an `.exe`, or with a `node.exe` that meets the package's `engines` if it is a script. A shim that does not resolve this way gets the "cannot be started" message.
5. **The terminal is transient**, so only a click starts an agent.

## Alternatives considered
- **Type the command into a normal terminal (`sendText`), or start the `.cmd`**: a shell parses text that came from a record.
- **Parse the `.cmd` text for its target**: its format belongs to npm; the package's `bin` is the documented source.
- **Read opencode's database**: a private schema, and it needs an SQLite reader.
- **`opencode session export`**: prints the whole conversation to answer yes or no.
- **No check, and rely on each agent's own message**: opencode creates a session, and older Copilot versions may.
- **Keep the terminal across reloads, as today**: an editor restart would start an agent with no click and no check.

## Consequences
- A new agent adds one `resume` object. The hover keeps exactly one action and one enabled command.
- Reloading the window closes the agent's terminal, for Claude Code too. A click opens the session again.
- For opencode, a click runs `opencode` briefly before any terminal opens, and that may start opencode's own background server, as opening it would.
- A session folder moved in a way the editor cannot see (a pi `sessionDir` setting, a variable set only in a shell) gives "not found". The message names the agent's session folder and does not claim the session is gone.
- pnpm, Volta and other shims with a different layout get the "cannot be started" message on Windows.
- Unconfirmed until the owner's checks in #127: every launch on Windows, and whether a VS Code agent-mode session resumes in the Copilot CLI.

## Confirmation
Approved by the human at G2 on 2026-12-15, with the change to AC10 (a terminal opened by Open session is not restored after a reload or restart). Built in #97; the owner's checks on the built 1.2 are in #127.

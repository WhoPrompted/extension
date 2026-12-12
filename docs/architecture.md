# Architecture

> Owned by the architect. Updated in the same PR as any change that alters it.

## Shape
Data flows one way: **agent hook → spool → git commit → trace packs → extension**.

1. **Capture hooks** (`src/hooks/`). `cli.ts` is one command for every agent: `hook.js <agent>` reads that agent's edit event, `hook.js share` is the commit step, and no argument means Claude Code (hooks installed by 1.0.x; [ADR 0017](decisions/0017-agent-adapters.md)).
   An unknown argument reads stdin, writes nothing and exits 0; the event's shape is never used to guess the agent. Each agent is a **hook part**, `src/hooks/agents/<slug>.ts`, registered in `agents/index.ts`:
   `read(event)` returns a draft (the edited file, line spans with the agent's own lines, session ID, spool key, its own local-only fields) or nothing, and an optional `model(record)` returns `{ model_id: '<provider>/<model>', version }` or `{}`.
   `capture.ts` is the shared writer (repository, hashes, atomic spool write, file name from the part's key); it writes `tool: { name: "<slug>" }` for every agent except Claude Code, so no part can leave it out.
   Agents with in-process plugin APIs (opencode, pi, Amp, Cline) need a delivery path not built yet (`docs/agents.md`). Capture hooks only read the event, write one record to the spool, and exit.
   Today two agents are built: `agents/claude-code.ts` (PostToolUse `Edit|Write`, its model lookup via `transcript.ts`) and `agents/codex.ts` ([ADR 0027](decisions/0027-codex-hooks-json-and-user-trust.md); PostToolUse `apply_patch`; it parses the patch, locates each hunk in the file after the edit, and keeps the event's `model` as a local-only field that its `model()` returns as `openai/<model>`, with the version unknown). Shared: `capture.ts`, `share.ts` and `spool.ts`.
   `read()` may return several drafts when one event edits several files (a Codex patch); `capture.ts` writes one spool record per draft, with the draft's index added to the spool file name (`<key>-<n>.json`).
   **Adding an agent** (what a part must provide, the shared pieces still missing, what listing it as supported touches, and a check against Codex CLI, opencode, pi and Copilot): [`docs/agents.md`](agents.md).
2. **Trace store** ([ADR 0003](decisions/0003-trace-store-in-repository.md), [ADR 0004](decisions/0004-claude-code-model-from-transcript.md)).
   One [Agent Trace](https://agent-trace.dev) record per edit, in two stages:
   - **Capture** writes one file per edit to the local spool, `<git-dir>/whoprompted/pending/<tool_use_id>.json` (temp file, then rename).
     The `+` lines of the event's `structuredPatch` (all lines of the response `content` for a Write create) give the line numbers and the agent's own text. It reads the edited file once; `content_hash` is the exact hash of the file's lines at those positions (the patch turns tabs into spaces, [ADR 0005](decisions/0005-capture-hashes-the-edited-file.md)), written only when those lines still equal the agent's lines ignoring whitespace ([ADR 0013](decisions/0013-capture-hashes-the-agents-lines.md)). If the file can't be read or a parallel formatter or editor shifted the lines first, the range is kept without `content_hash`. It starts no process.
     It also hashes each of the agent's lines, not the file's ([ADR 0008](decisions/0008-match-lines-by-content.md), [ADR 0013](decisions/0013-capture-hashes-the-agents-lines.md)): the first 16 hex characters of SHA-256 over the line with all whitespace removed, stored as `line_hashes` (one array per range, in order). A line the agent wrote that was moved or re-indented before capture still matches; a line rewritten beyond whitespace matches nothing. A record covering more than 20,000 lines (`MAX_HASHED_LINES`) is written without `line_hashes`, so the pack line stays far below the store's 1,000,000-byte cap; it falls back to the whole-range check below.
     Share copies `line_hashes` to the pack record's `metadata["io.github.whoprompted"].line_hashes`, the only place Agent Trace allows vendor data. `content_hash` is unchanged.
   - **Share** (`hook.js share`, from the clone's git `pre-commit` hook) takes the spool records whose file is staged, looks up each edit's
     model with the record's own agent's hook part (Claude Code: the session transcript by `tool_use_id`), writes one new gitignored `.agent-trace/<utc-time>-<random>.jsonl` pack and stages it with `git add -f`.
     Records move to `whoprompted/inflight/<pack>/` and are deleted only once a commit holds the pack; if the pack is unstaged or gone
     (aborted commit, reset, clean) they return to `pending/`. `git commit <path>` runs the hook against a temporary index, so the pack reaches
     that commit but not the real index; a later share run (a plain commit) stages it there too before the records are dropped (#46). Duplicates are allowed; readers drop duplicate record ids.

   **Local record agent field** ([ADR 0015](decisions/0015-local-record-names-its-agent.md)). A spool record may carry `tool: { "name": "<agent>" }`, the same path as a committed record's `tool.name`.
   Values: `claude-code`, `codex` (Codex CLI), `opencode`, `pi`, `copilot` (agent mode and CLI); a valid value matches `^[a-z0-9][a-z0-9-]{0,31}$`, and later agents add their slug here.
   The field is optional and absent means `claude-code` (the Claude Code hook does not write it; every other adapter must). Readers show any valid value, with no allow-list;
   a `tool` that is not an object, or a `tool.name` that is missing or not of that shape, reads as `unknown`, never `claude-code`.
   Only that agent's own part finds its model and version, in share and the hover ([ADR 0017](decisions/0017-agent-adapters.md)): a record naming an agent with no part is committed under that name with no `model_id` and `tool.version` `unknown`, and the hover shows "model unknown" and Copy session ID.
   Share copies the agent to the pack's `tool.name` (`agentOf` in `src/hooks/agents/index.ts`, also used by the store); a malformed field is committed as `unknown`, never as Claude Code. Open session is Claude Code's alone.

   The spool is internal. Readers use the committed packs plus `pending/` and `inflight/`.
3. **Extension** (`src/extension/`). Today: the read model, the hover, the end-of-line annotation ([ADR 0006](decisions/0006-show-only-hash-verified-ranges.md)) and opening a Claude Code session from the hover (`session.ts`, [ADR 0010](decisions/0010-open-claude-code-session-in-terminal.md)).
   Onboarding ([ADR 0007](decisions/0007-onboarding-install-locations.md)) is built for Claude Code and, on macOS and Linux, Codex CLI (`hooks.json` only, never trusted for the user; status rows always ask the user to trust the hook with `/hooks`). Line following by content is built ([ADR 0008](decisions/0008-match-lines-by-content.md)). Hook status, remove, restore and uninstall clean-up are built ([ADR 0011](decisions/0011-uninstall-removes-recorded-hooks.md)). Still to come: crediting human rewrites (#15).
   - `agents/` (`index.ts` and `<slug>.ts`, no `vscode` import, so `dist/uninstall.js` can use it): each agent's **editor part**, with `index.ts` the ordered list onboarding shows. A part has a display name, detection hints (command, config folder, VS Code extension), the hover's session action,
     and, when complete, `setup` (its settings files, hook check, scope choices, plan, Windows manual step, status rows, Remove targets, file kind and strip). Claude Code's and Codex CLI's are the complete ones (Codex has no `setup` on Windows, so it is a detected, not selectable row there); the other P0 agents are detection-only rows with no slug, so the hover shows their bare name and Copy session ID. `setup.ts` holds the shared building blocks parts import (plan types, file and git helpers, `hookLine`, status checks); parts never import `install.ts`.
   - `store.ts`: one in-memory index per repository (`Map<repo-relative path, entries>`), found by walking up from the document to `.git`
     (no git process). Sources: `<root>/.agent-trace/*.jsonl` (committed, untrusted: fields are type-checked and capped) and
     `<git-dir>/whoprompted/pending/*.json` plus `inflight/*/*.json`. `line_hashes` is type-checked (16 hex characters each) and capped to the range's line count. A pack is read only if it is a regular file of at most 16 MB (`MAX_PACK_BYTES`); after load each file keeps its newest 50,000 ranges and 500,000 line hashes, oldest dropped first ([ADR 0021](decisions/0021-bound-matching-work-per-event.md)). Deduplicated by record `id`, the committed copy wins.
     File watchers over those folders rebuild the index after a ~200 ms debounce (a new edit shows within about 1 s).
   - `attribution.ts`: matches by content, nothing about positions is stored ([ADR 0008](decisions/0008-match-lines-by-content.md)). Per document version
     (cached) it hashes every buffer line the same way and looks it up among the file's record line hashes, in a per-index-load precomputed index of the newest entry per line hash and per weak-line chain, so the work does not grow with the number of matching entries ([ADR 0021](decisions/0021-bound-matching-work-per-event.md)). A strong line (a letter or digit) matches anywhere in the file;
     a weak line (blank, `}`) matches only as the next or previous line of a matched line of the same range, in order. Records without `line_hashes` keep the
     whole-range check: the range's `sha256:` `content_hash` must equal the hash of the same lines in the open buffer at the recorded position ([ADR 0006](decisions/0006-show-only-hash-verified-ranges.md)).
     Whole-range checks run newest first, only for records newer than the line-hash answer, and hash at most 100,000 lines and 8,000,000 characters per event (`MAX_RANGE_LINES_PER_EVENT`, `MAX_RANGE_CHARS_PER_EVENT`), and the hash of a range is cached per document version; past either the line shows nothing. The newest matching record wins and is shown only for `ai` contributors. Measured cost of matching a whole file (Node 26, per document version, 2026-12-10): about 6 ms at 10,000 lines and 34 ms at 50,000, the cap; it grows linearly, so about 70 ms at 100,000 if it were not capped. Files over 50,000 lines (`MAX_MATCH_LINES`) skip per-line matching and use the whole-range check for every record. The hover shows agent, model, short session ID and relative time;
     a spool record's model comes from its agent's hook part at hover time (Claude Code: the session transcript, `src/hooks/transcript.ts`, shared with share), else "model unknown". The agent's display name and session action come from its editor part.
     The annotation shows the same without the model, on the cursor line only.
   - `node.ts`: finds Node.js 18+ (PATH, Homebrew, `/usr/local/bin`, nvm, fnm, Volta) by running `node --version` once. Silent at every start.
   - `install.ts` (no `vscode` import): the stable hook copy, the git sharing plan, atomic writes and backups, plus the shared entry points for status, Remove, Restore, `kindOf` and `windowsPlan`, which ask each complete editor part for its rows, items, kinds and manual steps. It re-exports what Claude Code's part moved out (`claudeDir`, `claudeFiles`, `claudeHasHook`, `planClaude`, `stripClaude`).
   - `uninstall.ts` (own build entry `dist/uninstall.js`, no `vscode` import): the `vscode:uninstall` script, see Contracts.
   - `onboarding.ts`: start-up flow, agent detection (PATH, config folders, VS Code extensions; no agent process), pickers, diff preview, Apply.
     State is in `globalState`: onboarding offered, Node message hidden, Node was missing, repositories already offered sharing (by git common dir).
     Start-up: copy the hook, find Node; no Node means the message at every start until "Don't show again" and no hooks; first activation, or Node returning (unless a WhoPrompted hook entry exists), offers onboarding once;
     a repository without sharing setup is offered it once. Windows: manual steps, nothing written, until #96.

Heavy work (line mapping, git, transcript lookups) lives in the extension or the share step, never in capture. Capture may read the edited file once to hash the lines it wrote.

## Stack
See [ADR 0002](decisions/0002-stack.md). TypeScript 6.0.3, esbuild 0.28.2, `engines.vscode ^1.108.0`, zero runtime dependencies.

| Command | What it does |
|---|---|
| `npm run build` | Bundles `dist/extension.js` (node22), `dist/uninstall.js` (node22) and `dist/hook.js` (node18) |
| `npm run typecheck` | `tsc --noEmit` (covers `src` and `test`) |
| `npm test` | Builds, then bundles `test/*.test.ts` and runs them with `node:test` (needs `git`); `vscode` is replaced by `test/vscode-stub.ts` |
| `npm run coverage` | Same, with Node's built-in coverage report for `src/` |
| `npm run lint` | ESLint (typescript-eslint) over `src`, `test`, `scripts` |
| `npm run format:check` / `npm run format` | Prettier check / write |
| `node scripts/smoke-hook.mjs` | Runs the built `dist/hook.js` (capture, then share) once in a temp repo and HOME; CI runs it on Node 18 |
| `npm run package` | `vsce package --no-dependencies --githubBranch main` → one universal `.vsix`; README links resolve against `main` |

Release: `.github/workflows/publish.yml` runs on a published GitHub release `v<version>` whose commit is on `main`. The `package` job first runs the full `release` checks (`node .claude/hooks/run-checks.mjs release`; it holds no secrets), then packages one `.vsix`; a failing check stops both store jobs, which need `package`. Two independent jobs then publish that same file to the VS Code Marketplace (`VSCE_PAT`) and Open VSX (`OVSX_PAT`), both with `--skip-duplicate`. Identity `PrakashSewani.whoprompted`: [ADR 0009](decisions/0009-publish-identity-and-release-workflow.md). CI on a PR into `main` runs the same `release` suite and a Node 18 run of `dist/hook.js`; `main` requires both: [ADR 0014](decisions/0014-full-checks-gate-main-and-publish.md).

## Contracts
- Capture: `node dist/hook.js [<agent>]`, JSON event on stdin; prints nothing to stdout or stderr; always exits 0; adds under 50 ms to at least 95 in 100 edits, timed as the agent starts the hook (a new process per edit, including any shell the agent wraps it in). Measured in #7: see ADR 0002.
- Share: `node dist/hook.js share`; prints nothing; always exits 0; never blocks a commit; no network or model calls.
- Command `whoprompted.manageHooks` ("WhoPrompted: Manage agent hooks"): opens a status view (per scope: installed, not installed, broken with the reason, or "check by hand") with actions: set up or repair (onboarding), Remove, Restore.
  Remove (only what the markers identify; `hook.whoprompted` is taken out with `git config --file <config> --remove-section`; a file onboarding created, per its oldest backup record, is deleted if left empty) and Restore (the whole backed-up file; a created file is deleted) both show a diff first. Restore lists full original paths and warns that restoring a clone's git config also reverts later remotes and upstreams. Restore refuses a target that is, or sits under, a symlink (checked again at apply), and says so; a deleted backup file gives a message, not an error.
  Status reads the hook command: the Node it names must exist and be 18+ (the version check runs that Node only in a trusted workspace, for an absolute path outside every workspace folder and repository, with folders compared by identity so another spelling of a folder counts as that folder (ADR 0018); otherwise nothing is executed and only existence is checked), and `~/.whoprompted/hook.js` must exist. On Windows status reads only the Claude Code settings files, the git hook is "check by hand", and Remove shows manual steps (also when no hook is found) and writes nothing.
  Nothing is written before the user clicks Apply on a non-modal notification shown next to the diff tabs (Cancel or dismissing it writes nothing; if the toast hides it waits in the notification centre).
- `~/.whoprompted/`: `hook.js` (copied from the extension on every start, never downgraded), `package.json` (`{"type":"commonjs"}`, written with it, so a parent folder's `"type": "module"` cannot make Node load the bundle as ESM; the bundle keeps its name because its path is in users' settings and git hooks), `version`, `backups/<utc-time>-<random>-<file name>` and `backups/index.json`
  (a list of `{ original, backup?, time, created }`; `created: true` has no `backup`). Directory mode 700, backups 600.
  `editors.json`: the extensions folders of the editors that have run WhoPrompted, added at each start (re-read and merged until present, so two editors starting together do not lose an entry).
- `vscode:uninstall` (`node ./dist/uninstall.js`, [ADR 0011](decisions/0011-uninstall-removes-recorded-hooks.md)): VS Code runs it at the editor's next start after the uninstall, with a 5 s kill, no UI and no `vscode` API. It compares folders by real path. A missing or corrupt `editors.json` makes it remove nothing. It drops its own editor from `editors.json` and does nothing if another recorded editor still holds a `*.whoprompted-*` extension (last editor out).
  Otherwise it deletes `~/.whoprompted/hook.js`, `version` and `package.json` first (every entry left behind goes inert through the guard), then removes our part, with a backup, from each distinct `original` in the backup index that is a Claude Code settings file, git config or `pre-commit` (the Remove rules). It skips a missing file, no marker, no parse, and any file with a symlink in its path. `.gitignore`, `.gitattributes` and `info/exclude` lines stay. No shell: `git` runs through `execFile`. Nothing on Windows. Until that restart, hooks keep running.
- Hook command line, for every agent hook and the git hook: `[ -f "$HOME/.whoprompted/hook.js" ] && [ -x "<node>" ] && "<node>" "$HOME/.whoprompted/hook.js" [<agent>|share] || true`. Claude Code's has no agent argument (that is its form, permanently); every other agent's names itself ([ADR 0017](decisions/0017-agent-adapters.md)).
  Setting up again replaces our entry (Claude Code settings, git config hook, or script block) only when the Node its `[ -x "<node>" ]` guard names is no longer executable; other users' hooks, even in the same entry, stay. A working entry is left alone.
  Ours = a hook command containing `.whoprompted/`, the git config hook `whoprompted`, a script block between `# >>> whoprompted` and `# <<< whoprompted`, exact ignore/attribute lines.
- Files onboarding may write: `<config folder>/settings.json` (`<config folder>` is `claudeDir()` in `src/extension/agents/claude-code.ts`: `$CLAUDE_CONFIG_DIR` when absolute, else `~/.claude`; setup, status, Remove and Open session all use it), `<repo>/.claude/settings.local.json` (never if git tracks it; otherwise listed in `<git-dir>/info/exclude`),
  the clone's git config (`hook.whoprompted.*`, git 2.54+) or `.git/hooks/pre-commit` (older git, only when none exists and `core.hooksPath` is unset), `.gitignore`, `.gitattributes`.
- Command `whoprompted.copySessionId`: registered in code only, not in the Command Palette. Its only effect is writing a session ID matching
  `^[A-Za-z0-9._:-]{1,128}$` to the clipboard. It is enabled (`isTrusted.enabledCommands`) on the hover's Markdown string alone; record text is escaped and never builds a link.
- Command `whoprompted.openSession`: registered in code only. Argument: a session ID; it must be a UUID (checked again in the handler). Steps, in order: Windows shows a fallback message (until #97);
  `<claudeDir()>/projects/*/<id>.jsonl` must exist (names and existence only, the transcript is never read), else "not found on this machine"; `claude` must be found by `find()` in `node.ts`, else "not installed";
  then `createTerminal({ shellPath: <absolute claude>, shellArgs: ['--resume', id], cwd: <repo root of the active document> })`. Never `sendText`; no shell parses the ID. Both messages offer "Copy session ID".
  Known gap: an ID held by two or more other projects (none the current one) passes the check, and the CLI prints "No conversation found" in the terminal; no session starts.
- Hover: exactly one command link, exactly one enabled command. A `claude-code` record with a UUID session shows `Open session` (enables `whoprompted.openSession`, full ID in the text); any other valid ID shows `Copy session ID`; anything else shows no link ([ADR 0010](decisions/0010-open-claude-code-session-in-terminal.md), amends 0006).
- Setting `whoprompted.annotation.enabled` (boolean, default `true`): the end-of-line annotation. Hover is not affected. Takes effect without reload.
- Read sources of the extension: `.agent-trace/*.jsonl` (versions `0.1` and `0.1.0`), `<git-dir>/whoprompted/pending/*.json`, `<git-dir>/whoprompted/inflight/*/*.json`. It never writes to them.

## Invariants
- No data leaves the machine; no network calls anywhere.
- Hooks never add tokens to an agent's context and never block an edit.
- No config file is changed without the user's approval, a preview and a backup.
- The extension starts `claude` only on a user click on "Open session", through a terminal with the session ID as an argument and no shell. WhoPrompted itself sends nothing; the resumed conversation is Claude Code's own traffic.
- Onboarding makes no network calls. Its only processes are `node --version` and `git` (never `git` on Windows, which could resolve a repo-shipped `git.exe`; the share step in the hook also runs `git` there only by an absolute path found in absolute `PATH` entries, and does nothing if none is found); no agent process is started. Repository files (`.gitignore`, `.gitattributes`, `.claude/settings.local.json`) are never written if they or a parent folder are symlinks or resolve outside the repo; manual steps are shown instead. User-scope symlinks (dotfile managers) are followed and the preview names the target. The extension declares no support for untrusted workspaces (off in Restricted Mode).

## Decisions
See [`docs/decisions/`](decisions/README.md).

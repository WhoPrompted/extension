# Architecture

> Owned by the architect. Updated in the same PR as any change that alters it.

## Shape
Data flows one way: **agent hook → spool → git commit → trace packs → extension**.

1. **Capture hooks** (`src/hooks/`). `cli.ts` is one command hook for every agent with command hooks (Claude Code, Codex, Copilot,
   Gemini, Cursor, Auggie, Factory, Devin, Kiro), selected per agent with a field map. Agents with in-process plugin APIs
   (opencode, pi, Amp, Cline) get small plugins under `src/hooks/plugins/` (not built yet). Capture hooks only read the event, write one record to the spool, and exit.
   Today only Claude Code is built: `capture.ts` (PostToolUse `Edit|Write`), `share.ts` and `spool.ts`.
2. **Trace store** ([ADR 0003](decisions/0003-trace-store-in-repository.md), [ADR 0004](decisions/0004-claude-code-model-from-transcript.md)).
   One [Agent Trace](https://agent-trace.dev) record per edit, in two stages:
   - **Capture** writes one file per edit to the local spool, `<git-dir>/whoprompted/pending/<tool_use_id>.json` (temp file, then rename).
     The `+` lines of the event's `structuredPatch` (all lines of the response `content` for a Write create) give the line numbers; it reads the edited file once and hashes those real lines ([ADR 0005](decisions/0005-capture-hashes-the-edited-file.md), because the patch turns tabs into spaces). If the file can't be read, the range is kept without `content_hash`. It starts no process.
   - **Share** (`hook.js share`, from the clone's git `pre-commit` hook) takes the spool records whose file is staged, looks up each edit's
     model in the session transcript by `tool_use_id`, writes one new gitignored `.agent-trace/<utc-time>-<random>.jsonl` pack and stages it with `git add -f`.
     Records move to `whoprompted/inflight/<pack>/` and are deleted only once a commit holds the pack; if the pack is unstaged or gone
     (aborted commit, reset, clean) they return to `pending/`. Duplicates are allowed; readers drop duplicate record ids.

   The spool is internal. Readers use the committed packs plus `pending/` and `inflight/`.
3. **Extension** (`src/extension/`). Onboarding (detect agents, preview, back up, install hooks), a watcher over the trace store,
   an in-memory index per open file with line remapping by content hash, and the hover plus end-of-line annotation.

Heavy work (line mapping, git, transcript lookups) lives in the extension or the share step, never in capture. Capture may read the edited file once to hash the lines it wrote.

## Stack
See [ADR 0002](decisions/0002-stack.md). TypeScript 6.0.3, esbuild 0.28.2, `engines.vscode ^1.108.0`, zero runtime dependencies.

| Command | What it does |
|---|---|
| `npm run build` | Bundles `dist/extension.js` (node22) and `dist/hook.js` (node18) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run package` | `vsce package --no-dependencies` → one universal `.vsix` |

## Contracts
- Capture: `node dist/hook.js`, JSON event on stdin; prints nothing to stdout or stderr; always exits 0; under 50 ms.
- Share: `node dist/hook.js share`; prints nothing; always exits 0; never blocks a commit; no network or model calls.
- Command: `whoprompted.hello` (placeholder, replaced by real commands as features land).

## Invariants
- No data leaves the machine; no network calls anywhere.
- Hooks never add tokens to an agent's context and never block an edit.
- No config file is changed without the user's approval, a preview and a backup.

## Decisions
See [`docs/decisions/`](decisions/README.md).

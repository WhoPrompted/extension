# Architecture

> Owned by the architect. Updated in the same PR as any change that alters it.

## Shape
Data flows one way: **agent hook → trace store → extension**.

1. **Capture hooks** (`src/hooks/`). `cli.ts` is one command hook for every agent with command hooks (Claude Code, Codex, Copilot,
   Gemini, Cursor, Auggie, Factory, Devin, Kiro), selected per agent with a field map. Agents with in-process plugin APIs
   (opencode, pi, Amp, Cline) get small plugins under `src/hooks/plugins/` (not built yet). Hooks only read the event, append
   one Agent Trace record, and exit.
2. **Trace store.** One [Agent Trace](https://github.com/cursor/agent-trace) JSON record per edit. Location is an open decision
   (see `docs/product.md`).
3. **Extension** (`src/extension/`). Onboarding (detect agents, preview, back up, install hooks), a watcher over the trace store,
   an in-memory index per open file with line remapping by content hash, and the hover plus end-of-line annotation.

Heavy work (line mapping, hashing, git) lives in the extension, never in the hook.

## Stack
See [ADR 0002](decisions/0002-stack.md). TypeScript 6.0.3, esbuild 0.28.2, `engines.vscode ^1.108.0`, zero runtime dependencies.

| Command | What it does |
|---|---|
| `npm run build` | Bundles `dist/extension.js` (node22) and `dist/hook.js` (node18) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run package` | `vsce package --no-dependencies` → one universal `.vsix` |

## Contracts
- Hook: JSON event on stdin; prints nothing to stdout or stderr; always exits 0; under 50 ms.
- Command: `whoprompted.hello` (placeholder, replaced by real commands as features land).

## Invariants
- No data leaves the machine; no network calls anywhere.
- Hooks never add tokens to an agent's context and never block an edit.
- No config file is changed without the user's approval, a preview and a backup.

## Decisions
See [`docs/decisions/`](decisions/README.md).

# 0015. A local record names its agent in `tool.name`; absent means Claude Code

- Status: accepted
- Date: 2026-12-11
- Issue: #51

## Context
- One `hook.js` per machine serves every editor, and the newest copy wins (`syncHook` never downgrades it). Once a newer hook writes local (spool) records for other agents (#6), an older extension that labels every local record `claude-code` (`src/extension/store.ts`) would misattribute them.
- Committed records already name the agent in Agent Trace's `tool.name` (`claude-code` today, written by share). Agent Trace defines no list or naming rule for `tool.name`; its only example is `cursor`.
- Local records copy their key names from the Claude Code PostToolUse payload (`session_id`, `tool_use_id`, `transcript_path`, `agent_id`). In that payload `tool_name` is the edit tool (`Edit`, `Write`) and `agent_id` / `agent_type` describe a subagent, so `tool_name`, `agent` and `agent_type` would read as Claude Code payload fields.

## Decision
1. A local record names its agent as `tool: { "name": "<agent>" }`: the same path and value its committed record carries, so a record names the same agent before and after commit. Share (from #54/#6 on) copies it to the pack's `tool.name`.
2. Values are lower-case slugs matching `^[a-z0-9][a-z0-9-]{0,31}$`. P0 values: `claude-code`, `codex` (Codex CLI), `opencode`, `pi`, `copilot` (agent mode and CLI). Later agents pick a slug of the same shape and add it to `docs/architecture.md`.
3. `tool` is optional. Absent means `claude-code`, forever: the Claude Code hook may keep omitting it, every other adapter must write it.
4. Readers accept any value of that shape, not a fixed list, so an install shows agents added after it shipped. `tool` present but not an object, or `tool.name` missing or not of that shape, reads as `unknown`, never `claude-code`.
5. Only `claude-code` records get the transcript model lookup and Open session. Any other agent: model unknown, Copy session ID.
6. Nothing written changes in 1.0.1. Committed records are read as in 1.0.

## Alternatives considered
- **Flat `tool_name` or `agent`.** Clash in meaning with the Claude Code payload fields the record already mirrors (`tool_name`, `agent_id`, `agent_type`).
- **An allow-list of P0 names in the reader.** A 1.0.1 install would show a later agent (Amp, Cline) as unknown; the slug check already bounds untrusted input.
- **Always write the field, including for Claude Code, in 1.0.1.** Changes the 1.0 shape for no reader benefit; absent already means Claude Code.

## Consequences
- 1.0.1+ installs label local records of any later agent correctly; 1.0.0 installs still show them as Claude Code (accepted, fixed by updating).
- Absent-means-Claude-Code cannot be revisited without a new ADR: a missing field from a buggy non-Claude adapter would be misattributed, so adapters (#54) must always write it.
- `docs/architecture.md` (trace store, local record fields) is updated in the same PR.

## Confirmation
Proposed in the architect review of #51; accepted by the human at G2 (2026-12-11).

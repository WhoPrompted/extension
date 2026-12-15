# 0017. One adapter per agent, in a hook part and an editor part; the hook command names its agent, and none means Claude Code

- Status: accepted (decision 5, the hover's session action, amended by [0035](0035-open-session-for-every-agent.md): `resume` replaces `openCommand`)
- Date: 2026-12-12
- Issue: #54

## Context
- Everything agent-specific is written for Claude Code and spread through capture, share, the store, the hover, Open session, onboarding, Manage agent hooks and uninstall. `docs/architecture.md` promises a per-agent "field map" in `cli.ts` that was never built.
- The P0 agents differ in more than field names: a structured patch (Claude Code), patch text (Codex CLI `apply_patch`), in-process plugin events (opencode, pi), repository hook files (Copilot). A declarative map cannot parse these.
- Three bundles run in three places: `dist/hook.js` (Node 18, once per edit, under 50 ms), `dist/extension.js` (VS Code) and `dist/uninstall.js` (plain Node, no `vscode`, killed after 5 s). The `hook.js` and `uninstall.js` builds do not mark `vscode` external, so a `vscode` import there fails `npm run build` (checked 2026-12-12).
- Installed Claude Code hooks run `hook.js` with no argument. Users' settings are not rewritten without consent, and 1.1 asks for no reinstall.
- ADR 0015: a local record without `tool` is Claude Code's, and every other adapter must write `tool.name`. Share still labels every record `claude-code` and looks every record up in a Claude Code transcript.

## Decision
1. **Parts.** An agent's own part is code in two files, neither importing `vscode`: `src/hooks/agents/<slug>.ts` (read its edit event into a draft record; find a record's model) and `src/extension/agents/<slug>.ts` (display name, detection, hover session action, setup, status, Remove, uninstall). A hook part imports only from `src/hooks/`. Each side has one registry (`index.ts`); a new agent is its two files plus one line in each. Claude Code's part also owns `src/hooks/transcript.ts` (ADR 0004) and `src/extension/session.ts` (ADR 0010), which stay where they are.
2. **Capture.** A hook part returns a draft: the edited file, line spans with the agent's own lines, the session ID, a spool key and its own local-only fields. The shared writer in `capture.ts` does the rest as today (repository, hashes, atomic spool write) and writes `tool: { "name": "<slug>" }` for every agent except `claude-code`, so no adapter can leave it out.
3. **Selection.** An agent's hook command names the agent: `hook.js <slug>`. `share` stays reserved. No argument means Claude Code, permanently. An unknown argument reads the event and writes nothing. The payload's shape is never used to guess the agent.
4. **Share.** A record's agent is read with ADR 0015's rule, in one helper shared with the store: absent means `claude-code`, a valid slug is itself, anything else is `unknown`. That value is the pack's `tool.name`. Only that agent's own part may find the model and version, in share or the hover and never in capture: it returns `model_id` as `<provider>/<model>` plus `version`, or nothing. Nothing means no `model_id` and `tool.version` `unknown`. Claude Code's part keeps ADR 0004 as it is.
5. **Hover.** The display name and session action come from the editor part of the record's agent. An agent without a complete part, including the P0 agents that are only detected, shows its bare slug and Copy session ID. `whoprompted.openSession` keeps its one-argument contract and stays Claude Code's.
6. **Setup.** The shared entry points in `install.ts` keep their signatures and values (`status()` rows and ids, `planRemove` items, `kindOf` and `removeChange` kinds, `windowsPlan`). They ask each part for its rows, items, kinds, plans and manual steps. The git sharing hook, backups and Restore are shared, not per agent.

## Alternatives considered
- **A field map in `cli.ts`** (what the architecture promised): cannot express patch parsing, plugin events or per-agent config files.
- **Guess the agent from the payload's shape**: shapes overlap and change between agent releases, and a misread credits one agent's lines to another, the failure ADR 0015 exists to prevent.
- **One file per agent holding both sides**: puts setup code into the per-edit `hook.js` and invites a `vscode` import into `hook.js` or `uninstall.js`.
- **Fold the layer into the first agent's pull request** (decided 2026-12-11): replaced at `/plan 54` (2026-12-12). The layer lands alone, with Claude Code unchanged, before four agent pull requests stack on it.
- **Classes or runtime plugin loading**: a static object per agent bundles cleanly and is enough.

## Consequences
- Adding an agent touches no shared code beyond its registry lines and the user-facing list of supported agents. The shared pieces later agents still need are listed in `docs/agents.md` (#54 AC7).
- "No argument means Claude Code" joins ADR 0015's "absent means Claude Code". Both are permanent.
- A local record that names another agent is committed under that name. A malformed agent field is committed as `unknown`, never `claude-code`.
- The interface is checked against the other P0 agents on paper only. The first plugin agent (opencode or pi) may still need an editor-side change, and that goes through a re-plan.

## Confirmation
Proposed in the architect review of #54; accepted by the human at G2 (2026-12-12).

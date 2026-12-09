# 0004. Take each Claude Code edit's model from the session transcript, else record it as unknown

- Status: accepted
- Date: 2026-12-09
- Issue: #2

## Context
Sources: the Claude Code hooks reference (code.claude.com/docs/en/hooks, read 2026-12-09; latest Claude Code is 2.1.337 per `npm view`).
- **No model in the edit event.** "Only `SessionStart` hooks can receive a `model` field, and Claude Code doesn't always include it." There is no `$CLAUDE_MODEL`.
- **Switch events miss some turns.** PreModelSwitch and PostModelSwitch report `/model` changes. PostModelSwitch skips turns that a fallback-chain model serves.
- **Subagents.** Subagent hook events carry `agent_id` and `agent_type` but no model. `resolvedModel` arrives only on the parent's PostToolUse for the Agent tool, after a foreground subagent ends.
- **Transcript.** Every event carries `transcript_path` and `tool_use_id`. The transcript "is written asynchronously and may lag".
- **Undocumented, observed on 2.1.332.**
  - Each assistant entry in the transcript holds `message.model`, its `tool_use` ids and Claude Code's `version`.
  - Subagent entries are in `<session>/subagents/agent-*.jsonl`.
  - The subagent `.meta.json` holds only the starting model.

## Decision
- **When.** The share step (ADR 0003) resolves the model at commit time, when the transcript has settled. The 50 ms capture path never does this.
- **How.** It finds the transcript entry whose `tool_use` id equals the pending record's `tool_use_id`, searching the main transcript and the session's `subagents/` folder.
- **Found.** The record gets `model_id: "anthropic/<message.model>"` and `tool.version` set to that entry's `version`.
- **Not found.** On no match, a `<synthetic>` model or a missing transcript, `model_id` is omitted (unknown) and `tool.version` is `"unknown"`.
- **No guessing.** A session-level or start-of-run model is never used.
- **Uncommitted lines.** The extension (#3) reuses the same lookup for records still in the spool.

## Alternatives considered
- **SessionStart `model` plus PostModelSwitch `to_model`.** Documented, but on a fallback-chain turn it names a model that did not write the code, and it gives nothing for subagents.
- **The subagent `.meta.json` `model`.** Wrong after a mid-run model swap.
- **`$ANTHROPIC_MODEL`.** Does not follow `/model`.
- **Lookup at capture time.** The entry may not be written yet, and transcripts reach several MB.

## Consequences
- **Exact per edit.** The model is right after `/model`, opusplan, fallbacks and in subagents, and a record never names the wrong model.
- **Format risk.** The lookup depends on an undocumented file format. If the format changes, records become "unknown", never wrong.
- **Lost transcripts.** Edits stay unknown if their transcript is gone by commit time (`cleanupPeriodDays`).
- **Code Mode.** Code Mode edits may have no per-call entry, so they may stay unknown.
- **Watch.** If Claude Code adds `model` to PostToolUse, supersede this ADR and read the model from the event.

## Confirmation
Confirmed by the human's `/approve 2` (G2), 2026-12-09. Accepted in the build PR for #2.

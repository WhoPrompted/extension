# Product: WhoPrompted

> Filled during `/bootstrap`. Plans are checked against this file; the product-owner reads it first.
> Source: the "WhoPrompted: problem statement" and "Agent attribution: harness capability matrix" docs (9 Dec 2026).

## What it is
A VS Code extension that shows, on hover, the AI agent, model and session that wrote each line of code, the way GitLens shows
commit and author. Agent hooks write one record per edit to a local trace store; the extension reads it.

## Who it is for
Developers who write much of their code with several AI coding agents (Claude Code, Codex CLI, opencode, pi, Copilot and others),
and the reviewers who read that code. Today they use `git blame` / GitLens, which only names the human who committed.

## The problem
Nothing in the editor says that line 42 came from Claude Code on `claude-opus-5-5` in session `abc123`. So a developer can't reopen
the session that wrote a confusing block, compare code quality across models, or answer review and audit questions about AI-written code.

## Goals
- Hover shows agent, model, session ID and relative time for any agent-written line, plus a faint end-of-line annotation.
- Capture works whether the agent runs inside VS Code or in a terminal with VS Code closed.
- One-click onboarding: detect installed agents, preview and back up each config change, install hooks only after approval
  (user scope or this repo only). A "Manage agent hooks" command re-detects, removes and restores.
- Attribution follows lines as they move; lines a human rewrites switch to the human.
- Zero extra token usage: hooks print nothing, always exit 0, make no model calls, and add under 50 ms per edit.
- Hover lookup is in memory; new records appear within about 1 second; hooks run on macOS, Linux and Windows without VS Code.

P0 agents: Claude Code, Codex CLI, opencode, pi, Copilot (agent mode and CLI). P1: Gemini CLI, Cursor (Grok Build), Auggie,
Factory Droid. P2: Devin, Amp, Cline, Kiro.

## Non-goals
- Inline completions / ghost-text suggestions (Copilot inline and similar).
- No commit-trailer or `git blame` fallback: only hook output counts, so code written before setup shows no agent info.
- No cloud service. No data leaves the machine; everything stays local or in the repo.

## What success looks like
- 1,000 VS Code Marketplace installs within 3 months of the first release.
- Every P0 agent attributed end to end (hook to hover) by that same date.

## How people get it
VS Code Marketplace (Microsoft) and Open VSX (Cursor, VSCodium, Windsurf). VS Code (or a fork) must be opened once for onboarding;
after that, hooks capture edits from terminal agent sessions with VS Code closed (it stays installed). Hooks are installed by the extension's onboarding into each agent's own config. Record format:
the open [Agent Trace](https://github.com/cursor/agent-trace) spec.

## Open decisions (from the problem statement)
- Trace store location: committed `.agent-trace/`, git notes, or a gitignored local folder; must stay out of agents' file searches.
- Hook runtime: decided in ADR 0002 (Node script), pending Windows and no-Node spikes.
- Model source for Copilot, Devin, Amp, Cline, Kiro (needs hands-on tests).
- Shell-command edits (`sed`, scripts) bypass edit hooks: accept the gap or diff the tree at `Stop`.
- Which agents support "open session" from the hover.
- Marketplace name availability for "WhoPrompted" still to check.

## Companion website
[`WhoPrompted/website`](https://github.com/WhoPrompted/website) (private for now). Backlogged until the extension ships.

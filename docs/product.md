# Product: WhoPrompted

> Filled during `/bootstrap`. Plans are checked against this file; the product-owner reads it first.
> Source: the "WhoPrompted: problem statement" and "Agent attribution: harness capability matrix" docs (9 Dec 2026).

## What it is
A VS Code extension that shows, on hover, the AI agent, model and session that wrote each line of code, the way GitLens shows
commit and author. Agent hooks write one record per edit; the records travel with the commits through the repository (see below), and the extension reads them.

## Who it is for
Developers who write much of their code with several AI coding agents (Claude Code, Codex CLI, opencode, pi, Copilot and others),
and the reviewers who read that code. Today they use `git blame` / GitLens, which only names the human who committed.

## The problem
Nothing in the editor says that line 42 came from Claude Code on `claude-opus-5-5` in session `abc123`. So a developer can't reopen
the session that wrote a confusing block, compare code quality across models, or answer review and audit questions about AI-written code.
The guiding principle: instead of debugging the code, you debug the session that generated it. A line therefore keeps pointing at the agent and session that produced it until a person changes it, and when anything changes a line inside the agent's block it shows `changed since <agent> wrote it` ([ADR 0024](decisions/0024-changed-runs-inside-a-block-show-changed-since.md)).

## Goals
- Hover shows agent, model, session ID and relative time for any agent-written line (Claude Code, GitHub Copilot, opencode 2.x, pi 1.x and Codex CLI), plus a faint end-of-line annotation. On such a line the hover's one action is **Open session**: it resumes that session in a new VS Code terminal with the agent's own command-line tool and resume command (the editor extension alone is not enough), on macOS, Linux and Windows. It first checks, by names only, that the agent has the session on this machine; if it does not (recorded elsewhere, moved, archived or removed), the check cannot finish, or the tool is not found or cannot be started safely, one message says so, offers to copy the ID, and nothing opens ([ADR 0035](decisions/0035-open-session-for-every-agent.md), amends [0010](decisions/0010-open-claude-code-session-in-terminal.md)). A session ID in no agent's format keeps **Copy session ID**. Windows and Copilot agent-mode resume are unconfirmed until #127.
- Capture works whether the agent runs inside VS Code or in a terminal with VS Code closed.
- One-click onboarding: detect installed agents, preview and back up each config change, install hooks only after approval
  (user scope or this repo only). It ships for Claude Code first and grows agent by agent as each capture adapter lands: Codex CLI is supported, on macOS, Linux and Windows (hooks in Codex's `hooks.json` only; the user trusts the hook with `/hooks` in Codex, which WhoPrompted never does for them; on Windows the entry also holds a `commandWindows` line through `cmd.exe` that works in PowerShell and cmd, needs Codex 0.131.0 or newer, and its behaviour is documented, not yet confirmed on a Windows machine, #127, [ADR 0034](decisions/0034-codex-windows-command-through-cmd.md)), GitHub Copilot's agent mode and CLI, on macOS, Linux and Windows (WhoPrompted's own hook file for all projects, local to the repository, or committed under `.github/hooks` for the team, which the preview marks as a file you will commit; a teammate captures from a committed file only after setting up Copilot in WhoPrompted on their own machine; on Windows a fixed PowerShell command reads this machine's Node path from a one-line file, and a committed file written before 1.2 gets the Windows command only after a diff the user approves, [ADR 0033](decisions/0033-copilot-windows-command-without-a-script.md); Windows behaviour is documented, not yet confirmed on a Windows machine, #127), and opencode 2.x on macOS, Linux and Windows (a small loader file in opencode's `plugins/` folder loads WhoPrompted's code inside opencode, so no process is started per edit; on Windows, user scope only), and pi 1.x on macOS, Linux and Windows (the same shape: a small loader file in pi's `extensions/` folder, `<agent-dir>/extensions/` for all projects with `<agent-dir>` being `$PI_CODING_AGENT_DIR` or `~/.pi/agent`, or `.pi/extensions/` for this repository on macOS and Linux; pi needs `/reload` or a restart afterwards, and for a repository file pi asks to trust the project first). Node.js 18+ is required
  (the extension says so when it is missing). "Manage agent hooks" shows what is installed and whether it works, and removes or restores it after a diff; "Remove all data..." also deletes the backups, uncommitted records and saved state (committed files stay). Uninstalling the extension removes the hooks it installed (at the next start of the last editor that has it); a committed Copilot hook entry stays in place, harmless without WhoPrompted, so no teammate sees a git change.
- Attribution follows lines as they move or are copied within their file ([ADR 0008](decisions/0008-match-lines-by-content.md), [ADR 0022](decisions/0022-short-and-repeated-lines-match-in-blocks.md)): it survives inserted lines, restarts and a teammate's clone, and a line changed inside an agent's block (by a person, a formatter or a script) shows `changed since <agent> wrote it` ([ADR 0024](decisions/0024-changed-runs-inside-a-block-show-changed-since.md)); a line at a block's edge, one added between agent lines, or one in a rewritten block shows nothing. A short (at most 12 letters or digits) or repeated line shows the agent only inside a block of two or more lines of one agent edit, so a person's `return false;` or `}` no longer reads as the agent's; two or more adjacent lines a person types that copy an agent's show the agent, as a copied block would. A line a person types into after an agent wrote it shows "a person" ("a person · rewrote it <when>", naming nobody, no session action; [ADR 0023](decisions/0023-credit-typed-rewrites-to-a-person.md)). Only typing counts: a paste, a delete, a suggestion accept, a formatter, another extension's or an agent's edit never credits a person; it shows `changed since` or nothing. An agent's line outranks a person's line with the same text, and a person's rewrite of a single short or repeated line shows nothing. The person credit stays on this machine for now; sharing it with teammates is #82. Uncommitted edits to a tracked file follow a rename that git reports in the same commit (#56); edits committed before the rename, and code moved to another file, are dropped.
- Zero extra token usage: hooks print nothing, always exit 0, make no model calls, and capture runs in the agent's own hook call after the edit, never in the background. There is no time budget: the 50 ms promise is withdrawn ([ADR 0032](decisions/0032-windows-claude-code-hook-and-no-capture-budget.md)), and timing work waits until users report a problem.
- Hover lookup is in memory; new records appear within about 1 second; hooks run on macOS, Linux and Windows without VS Code. Automatic setup runs on macOS, Linux and Windows; on Windows the git commit hook (sharing records) stays a manual step.

P0 agents: Claude Code, Codex CLI, opencode, pi, Copilot (agent mode and CLI). P1: Gemini CLI, Cursor (Grok Build), Auggie,
Factory Droid. P2: Devin, Amp, Cline, Kiro.

## Non-goals
- Inline completions / ghost-text suggestions (Copilot inline and similar).
- No commit-trailer or `git blame` fallback: only hook output counts for agents (a person is credited only from typing the extension saw), so code written before setup shows no agent info.
- No cloud service. No data leaves the machine; everything stays local or in the repo.

## What success looks like
- 1,000 VS Code Marketplace installs within 3 months of the first release.
- Every P0 agent attributed end to end (hook to hover) by that same date.

## Release plan
Agreed 2026-12-10, v1.0.1 added 2026-12-11; GitHub milestones hold the issue lists.
- **v1**: Claude Code only, launchable. Moved and copied lines (#5), open the session from the hover (#11), hook status, remove and restore (#13), Marketplace and Open VSX publishing after the name check (#8), landing page (#9). Then one harden pass, then release. The listing states the known limits: shell-command edits are not recorded and Windows setup is manual.
- **v1.0.1** (patch, from the 1.0 review): trust fixes before any new agent. No wrong or lost attribution (#45, #46), no silent capture failures (#47, #48, #49), the agent field that older installs need before v1.1 ships (#51), and tests gate merges into `main` and every publish (#52, #35). It also ships the store listing changes (#44).
- **v1.1**: the other P0 agents (#6: Codex CLI #88, opencode #89, pi #90, Copilot #92; the critical path for the 3-month goal), crediting human rewrites on this machine (#15), `changed since` (#80), the new-agent notice (#18), Remove all data (#115), and the matching, performance and trust fixes (#32, #33, #55, #57, #107, #113). Windows automatic setup (#96, with the hook-start decision #95) and sharing rewrites with teammates (#82) moved to v1.2.
- **v1.2**: Windows automatic setup for Claude Code (#96), GitHub Copilot (#131, ADR 0033) and Codex CLI (#132, ADR 0034), Open session for every agent on every system (#97, ADR 0035), and fixes to sharing and capture (#50 sparse checkouts, #56 renames, #58 files that are not UTF-8, #69, #70, #72, #83, #123, #142, and #26, #59, #136, #146, #147, #149, #150, #151, #153). Sharing rewrites (#82) and multi-repo workspaces (#17) moved to v2. The owner's Windows and Open session checks on the built 1.2 are #127.

## How people get it
VS Code Marketplace (Microsoft) and Open VSX (Cursor, VSCodium, Windsurf). VS Code (or a fork) must be opened once for onboarding;
after that, hooks capture edits from terminal agent sessions with VS Code closed (it stays installed). Hooks are installed by the extension's onboarding into each agent's own config. Record format:
the open [Agent Trace](https://agent-trace.dev) spec (v1 JSON Schema, version written as `"0.1"`).

## Trace records
Decided in [ADR 0003](decisions/0003-trace-store-in-repository.md) and [ADR 0004](decisions/0004-claude-code-model-from-transcript.md).
- Records are shared through the repository: write-once `.agent-trace/*.jsonl` packs added at commit time, so another machine that pulls sees them. The folder is gitignored, so it stays out of `git status` and content searches; a one-time git `pre-commit` hook per clone adds the packs.
- Records of edits that are never committed stay on that machine.
- A record names the model that made that edit (Claude Code: read from the session transcript at commit time; Codex CLI: taken from the edit event; GitHub Copilot: read at capture from Copilot's local session log for that edit's call, "model unknown" if absent; opencode: the model opencode used for the session, as the plugin saw it; pi: the model pi reports for the edit, as `provider/model`; the version unknown for opencode and pi), or "unknown". It never guesses.
- Lines a person changes in Claude Code's proposed diff before accepting it are credited to Claude Code: the change is Claude's, the person only adjusted it.
- A person's typed rewrite is recorded locally as Agent Trace `mixed` (human-edited AI output): one record per batch of typing with `line_hashes` of the lines as they are now, no tool, no session, no name, in `<git-dir>/whoprompted/person/`. It is never committed or shared in #15 ([ADR 0023](decisions/0023-credit-typed-rewrites-to-a-person.md)).
- Records hold a hash of each range and of each line (whitespace removed), never source text, prompts or absolute paths.

## Open decisions (from the problem statement)
- Trace store location: decided, in the repository ([ADR 0003](decisions/0003-trace-store-in-repository.md)).
- Hook runtime: decided in ADR 0002 (Node script); Node.js 18+ is required ([ADR 0007](decisions/0007-onboarding-install-locations.md)). The Windows and no-Node spike (#7, 2026-12-12, recorded in ADR 0002) measured the hook against a 50 ms budget; that budget is withdrawn ([ADR 0032](decisions/0032-windows-claude-code-hook-and-no-capture-budget.md)), so the runtime stays Node and #95 is parked. On Windows, Claude Code runs the hook with no shell (`node.exe` plus `hook.js`, Claude Code 2.1.139 or newer), or through Git Bash for an older Claude Code (#96); setup without Node.js is #98. Without Node.js 18+ the extension shows an error on every window load.
- Model source for Copilot: decided ([ADR 0029](decisions/0029-copilot-model-from-session-log-and-machine-free-hook-line.md)): read at capture from Copilot's local session log, joined on the edit's call ID; "model unknown" when it is not found. Devin, Amp, Cline, Kiro: needs hands-on tests.
- Shell-command edits (`sed`, scripts, formatters) bypass edit hooks and are not recorded yet: accept the gap or diff the tree at `Stop`. Still open.
- Which agents support "open session" from the hover (answered): all five agents (#11 Claude Code, #97 and #87 the rest, terminal only; an editor-panel path for people with only an agent's editor extension is a possible later idea).
- Marketplace and Open VSX name availability: decided (2026-12-10). `whoprompted` is free on both stores; published as `PrakashSewani.whoprompted` ([ADR 0009](decisions/0009-publish-identity-and-release-workflow.md)).

## Companion website
[`WhoPrompted/website`](https://github.com/WhoPrompted/website) (private for now). A landing page with install links ships with v1 (#9).

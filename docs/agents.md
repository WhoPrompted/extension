# Adding an agent

> Written for #54 ([ADR 0017](decisions/0017-agent-adapters.md)) before the code, as a paper check of the adapter layer against the other P0 agents.
> Nothing here was run against a real agent. The "gives" and "lacks" lines come from each agent's published hook or plugin documentation as the
> product notes and issue #6 summarise them; the issue that adds the agent confirms every line by hand and corrects this file in the same PR.

## What an agent is made of

Two files, neither importing `vscode`, plus one line in each registry.

| Part | Runs in | Provides |
|---|---|---|
| `src/hooks/agents/<slug>.ts` | `dist/hook.js` (Node 18, once per edit, under 50 ms) | `read(event)`: the event as a draft record (edited file, line spans with the agent's own lines, session ID, spool key, local-only fields), or nothing. Optional `model(record)`: `{ model_id: '<provider>/<model>', version }` or `{}`. Imports only from `src/hooks/`. |
| `src/extension/agents/<slug>.ts` | `dist/extension.js` and, for the clean-up, `dist/uninstall.js` | Display name, detection hints, the hover's session action, and (for a complete part) setup, status rows, Remove targets and the Windows manual step. |

Registries: `src/hooks/agents/index.ts` (slug to hook part, plus ADR 0015's `agentOf`) and `src/extension/agents/index.ts` (ordered list shown in onboarding).

Rules a part follows:
- **It names itself.** The shared writer in `capture.ts` writes `tool: { "name": "<slug>" }` into every local record except Claude Code's ([ADR 0015](decisions/0015-local-record-names-its-agent.md)); a part cannot leave it out. The slug matches `^[a-z0-9][a-z0-9-]{0,31}$`.
- **Its hook command names it.** `hook.js <slug>`. No argument means Claude Code (hooks installed by 1.0.x), `share` is reserved, an unknown argument reads stdin, writes nothing and exits 0. The payload's shape is never used to guess the agent.
- **Capture stays cheap.** No model call, no subprocess, no output, exit 0. A model lookup belongs in `model()`, which runs in share and the hover, never in capture.
- **A record is checked where it is read.** `model()` receives a local record read from disk and checks the fields it uses itself.
- **Nothing outside the two files assumes the agent.** The two permanent exceptions are ADR 0015 (a local record without `tool` is Claude Code's) and ADR 0017 (a hook command without an argument is Claude Code's).

## Shared pieces a later agent still has to add

The layer is built from Claude Code alone. These are the places a second complete agent still touches, found by the paper check below. Each is small; none is a new bundle or dependency.

1. **`Item` and `Kind`** (`src/extension/setup.ts`). `Item` (the ids in the status and Remove lists: `claude-user`, `claude-repo`, `git`) and `Kind` (`claude`, `script`, `gitconfig`) are closed unions. An agent with its own files adds its ids and its kind.
2. **`windowsPlan`'s signature** (`install.ts`) takes one scope for Claude Code. It has to take a scope per agent once a second agent can be set up by hand on Windows.
3. **The scope picker in onboarding** asks once per selected agent, using the part's `choices()`. A plugin agent whose "scope" is a file in the repository needs its own choices (see below).
4. **Plugin delivery** (in-process agents). `dist/hook.js` cannot be loaded into an agent as a plugin; a plugin agent needs either a small plugin file that runs `hook.js <slug>` (one process per edit, same contract as a command hook) or a plugin built from `src/hooks/` as a fourth bundle. Choosing between them is the first plugin agent's re-plan (ADR 0017, Consequences).
5. **A before/after line diff** for agents that send no patch. Not built here (non-goal); it lands in the first agent that needs it, as a helper under `src/hooks/` that a part calls from `read()`.
6. **`hookLine`** (`src/extension/setup.ts`) writes `hook.js` with no agent argument, which is Claude Code's form. The first other agent gives it an agent parameter (`hook.js <slug>`); Claude Code's line must stay byte for byte as it is.

## Listing an agent as supported

When an agent's part is complete, a pull request that lists it touches exactly these, and nothing else shared:
- its **registry lines**: one in `src/hooks/agents/index.ts`, one in `src/extension/agents/index.ts` (its row there stops being detection-only);
- the **"only one supported so far" message** in `runOnboarding` (`src/extension/onboarding.ts`), which names Claude Code;
- the **README** (supported agents, usage, known limits) and `docs/product.md`;
- the **Marketplace keywords** in `package.json` (the agent's name, added in the release that ships it, never before; see AGENTS.md);
- `docs/architecture.md` (the agent's row in the hook description) and this file's section for it.

## Paper check against each P0 agent

For each: what its edit event, model, session ID, session reopening and hook location give or lack; whether it gives line numbers and the agent's own lines; how the name reaches `hook.js`; whether the hook file sits in a committed path.

### Codex CLI (`codex`): command hook

- **Kind:** runs a command on each edit (PostToolUse on the `apply_patch` tool), like Claude Code.
- **Edit event:** the tool input holds patch text in Codex's own format (`*** Begin Patch`, `*** Update File: <path>`, hunks of `+`, `-` and context lines under `@@`). It names the file and the lines the agent added, but gives **no new-file line numbers**: they come from the `@@` context matched against the file, or from the file's line hashes alone. Added lines (`+`) are the agent's own, so `line_hashes` work. A whole-file add has all lines.
- **Line numbers:** lacks them directly. The part computes them by locating the hunk in the file after the edit; if it cannot, it writes the range without `content_hash` (the store's existing fallback). Needs no shared change.
- **Session ID:** a session id is in the event; the transcript path too. **Model:** the event is expected to carry the model name; the part's `model()` reads it from the local record's own fields (the part stores it as a local-only field), so no transcript lookup. To be confirmed hands-on.
- **Session reopening:** `codex resume <id>` exists, so an Open session action is possible later; not in this issue's scope (it keeps Copy session ID).
- **Name to `hook.js`:** the hook command in `~/.codex` config is `... hook.js codex`, written by the part's setup. `hookLine` needs its agent parameter (item 6).
- **Hook file location:** the user's `~/.codex` (user scope) or a repository-level `.codex` folder; a repository one can be committed, so setup must refuse a tracked file as it does for `.claude/settings.local.json` (shared `git ls-files` check).
- **Shared pieces:** items 1, 3 and 6.

### opencode (`opencode`): in-process plugin

- **Kind:** loads a plugin inside the agent (`tool.execute.after`).
- **Edit event:** the plugin receives the tool name, arguments (file path, new text or an edit's old and new strings) and the output. Edits arrive as **old and new strings**, not a patch, so there are **no line numbers** and the agent's lines are the new string's lines: this is the first agent that needs the before/after line diff (item 5).
- **Session ID:** the plugin context has a session id. **Model:** the plugin can see the model for the message; to be confirmed. It reaches capture as a local-only field written by the plugin.
- **Session reopening:** `opencode --session <id>` is possible; out of scope here.
- **Name to `hook.js`:** a plugin file that spawns `hook.js opencode` with the event JSON on stdin (one process per edit, the same contract and under-50-ms rule as a command hook), or in-process capture built from `src/hooks/` (item 4). Either way `tool.name` is written by the shared writer.
- **Hook file location:** a plugin file in the user's config (`~/.config/opencode/plugin/`) or in the repository (`.opencode/plugin/`), which can be committed; same tracked-file refusal.
- **Shared pieces:** items 1, 3, 4, 5, 6.

### pi (`pi`): in-process extension

- **Kind:** an extension loaded inside the agent (`tool_result`).
- **Edit event:** like opencode, the extension sees the tool's input and result; edits are old/new text or a whole file write. **No line numbers**; needs the before/after diff (item 5). Whole-file writes give all lines as the agent's.
- **Session ID / model:** the extension context has both; to be confirmed. Written by the extension as local-only fields.
- **Session reopening:** `pi --resume`-style reopening is unconfirmed; the hover keeps Copy session ID.
- **Name to `hook.js`:** as opencode: the extension runs `hook.js pi` or captures in-process.
- **Hook file location:** the user's `~/.pi` folder or a repository `.pi` folder (can be committed; same refusal).
- **Shared pieces:** items 1, 3, 4, 5, 6.

### Copilot agent mode and CLI (`copilot`): repository hook files

- **Kind:** runs a command on each edit, configured by a **repository** file under `.github/hooks`. The CLI and agent mode in VS Code both read it.
- **Edit event:** a PostToolUse-style event with tool name and input; edits carry the new text or a patch depending on the tool; line numbers and the agent's lines are **not guaranteed** and have to be confirmed per tool (a whole-file create gives all lines; an edit may need the before/after diff, item 5).
- **Session ID:** present in the event. **Model:** **not in the documented payload** (issue #6 open question); needs a hands-on test, and until then `model()` returns nothing and the record shows "model unknown".
- **Session reopening:** none known; the hover keeps Copy session ID.
- **Name to `hook.js`:** the hook file's command is `... hook.js copilot`.
- **Hook file location:** `.github/hooks/*.json` is **a committed path**: writing it changes a file the team shares. Setup needs a different consent step from Claude Code's local-only file: the preview marks it "you will commit this" (the shared `commit` flag on a change already does), and the remove path must not delete a teammate's hooks (markers, as today).
- **Shared pieces:** items 1, 3, 5, 6; and a "committed hook file" consent wording in onboarding that today's wording does not have.

## Result of the check

No P0 agent needs a change to capture's shared writer, share, the store or the hover beyond what an agent's own part provides, except the shared pieces listed above. The one open design question is plugin delivery (item 4), which the first plugin agent settles by re-plan, as ADR 0017 already says.

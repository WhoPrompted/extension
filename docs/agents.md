# Adding an agent

> Written for #54 ([ADR 0017](decisions/0017-agent-adapters.md)) before the code, as a paper check of the adapter layer against the other P0 agents.
> The "gives" and "lacks" lines come from each agent's published hook or plugin documentation as the
> product notes and issue #6 summarise them; the issue that adds an agent checks every line and corrects this file in the same PR (Codex CLI: done in #88, opencode: done in #89, each against its published documentation; Copilot: built in #92 against the Windows observations, with the rest assumed; pi is still the summary).

## What an agent is made of

Two files, neither importing `vscode`, plus one line in each registry.

| Part | Runs in | Provides |
|---|---|---|
| `src/hooks/agents/<slug>.ts` | `dist/hook.js` (Node 18, once per edit, under 50 ms) | `read(event)`: the event as a draft record (edited file, line spans with the agent's own lines, session ID, spool key, local-only fields), or nothing. A plugin agent's event is built by its transport in the plugin bundle (item 4), not read from stdin. Optional `model(record)`: `{ model_id: '<provider>/<model>', version }` or `{}`. Imports only from `src/hooks/`. |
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
4. **Plugin delivery** (in-process agents). Done in #89 ([ADR 0028](decisions/0028-in-process-plugin-delivery-and-changed-lines.md)): `src/hooks/plugin.ts` is a fourth bundle, `dist/plugin.cjs`, copied to `~/.whoprompted/plugin.cjs` next to `hook.js` (same version file, never downgraded, deleted by uninstall). The agent's plugin folder gets one small loader file, written by the part's setup, that imports the bundle and returns the agent's plugin. No process is started per edit. Another plugin agent adds its transport to the bundle (its events to the part's `read()` event) and a loader of its own shape; the loader file for opencode is `LOADER` in `src/extension/agents/opencode.ts`.
5. **A before/after line diff** for agents that send no patch. Done in #89: `src/hooks/lines.ts`, `changedSpans(before, after)`, with no agent knowledge. The transport reads the file before the edit, the part reads it after.
8. **Plugin files on Windows** (found in #89). Uninstall used to do nothing on Windows and setup wrote nothing there. A part whose `setup.windows` is true runs its setup, status and Remove on Windows (no shell, no git; repository scope is not offered, because the tracked-file check needs git); `setup.whole` marks a file that is only ours, which Remove deletes. Uninstall deletes `~/.whoprompted/plugin.cjs` and the loaders the backup index records, on every operating system.
6. **`hookLine`** (`src/extension/setup.ts`) writes `hook.js` with no agent argument, which is Claude Code's form. The first other agent gives it an agent parameter (`hook.js <slug>`); Claude Code's line must stay byte for byte as it is. Done in #88 (a fourth parameter). opencode needs none (no shell line).
7. **Several files per event** (`src/hooks/agents/index.ts`, `capture.ts`). Found in #88: a patch can edit several files, so `read()` may return a draft or a list of drafts; `capture.ts` writes one spool record per draft, adding the index to the spool key when there is more than one (owner's decision, 2026-12-12). Claude Code's part, records and hook line are unchanged.

## Listing an agent as supported

When an agent's part is complete, a pull request that lists it touches exactly these, and nothing else shared:
- its **registry lines**: one in `src/hooks/agents/index.ts`, one in `src/extension/agents/index.ts` (its row there stops being detection-only);
- the **supported-agents message** in `runOnboarding` (`src/extension/onboarding.ts`), which names the supported agents;
- the **README** (supported agents, usage, known limits) and `docs/product.md`;
- the **Marketplace keywords** in `package.json` (the agent's name, added in the release that ships it, never before; see AGENTS.md);
- `docs/architecture.md` (the agent's row in the hook description) and this file's section for it.

## Paper check against each P0 agent

For each: what its edit event, model, session ID, session reopening and hook location give or lack; whether it gives line numbers and the agent's own lines; how the name reaches `hook.js`; whether the hook file sits in a committed path.

### Codex CLI (`codex`): command hook

Facts below are from Codex CLI's published documentation (version 0.177.3, read 2026-12-12): the hooks page (<https://developers.openai.com/codex/hooks>), the hook schemas and release notes of that version, and the `apply_patch` grammar in its source (`codex-rs/apply-patch/src/parser.rs`). What the documentation does not state is listed as open, not assumed.

- **Kind:** runs a command on each edit: `PostToolUse` with `tool_name` `apply_patch` (a `matcher` of `apply_patch`, `Edit` or `Write` selects it; the event still reports `apply_patch`). The command gets one JSON object on stdin and runs with the session `cwd` as its working directory. Hooks are on by default; `[features] hooks = false` in `config.toml` turns them off. Release 0.124.0's notes are the first to call hooks stable and to list hooks for `apply_patch` edits, so older releases are refused.
- **Edit event:** `tool_input.command` holds the patch text. `tool_response` is "tool-specific output" with no documented shape, so the part does not read it. The patch grammar: optional `*** Environment ID:`, then `*** Add File: <path>` (every following line starts with `+`), `*** Delete File: <path>`, or `*** Update File: <path>` with an optional `*** Move to: <path>` line and then hunks (`@@` or `@@ <context>`, lines starting `+`, `-` or a space, optionally `*** End of File`). The new path of a moved file is the one after `Move to`. The patch gives **no new-file line numbers**: the part locates each hunk in the file after the edit, and writes the range without `content_hash` where it cannot (ADR 0008). A whole-file add has all its lines. A delete writes nothing.
- **Paths:** the 0.177.3 parser accepts relative and absolute hunk paths and resolves a relative one against the `cwd`; the event carries `cwd`.
- **Session ID and model:** `session_id` (a subagent's hooks carry the parent's) and `model` ("active model slug") are in the common input; in the 0.177.3 `PostToolUse` schema `model`, `session_id`, `cwd`, `transcript_path`, `tool_use_id` and `turn_id` are required. No version field exists in the schema, so the version is `unknown`. The provider is not in the event; the part writes `openai/<model>` (ADR 0027). The part stores `model` as a local-only field and `model()` reads it back: no transcript read (the documentation calls the transcript format unstable).
- **Remote targets:** the 0.177.3 schema has an optional `tool_target_is_remote`; when true the hook must not read the target locally, so the part reads nothing.
- **Session reopening:** `codex resume <id>` exists, so an Open session action is possible later (#87); this issue keeps Copy session ID.
- **Name to `hook.js`:** the hook command in `hooks.json` is `... hook.js codex`, written by the part's setup (`hookLine` takes an agent argument, item 6).
- **Hook file location:** `$CODEX_HOME/hooks.json` (`~/.codex/hooks.json` when `CODEX_HOME` is unset) at user scope, and `<repo>/.codex/hooks.json` at project scope. Codex also reads `/etc/codex/hooks.json` and inline `[hooks]` tables in `config.toml`, loads every source, and warns when one layer uses both formats; WhoPrompted writes `hooks.json` only (ADR 0027). A project layer loads only in a project the user trusted; user hooks load in untrusted projects too. A repository `hooks.json` can be committed, so setup refuses a tracked file as it does for `.claude/settings.local.json` and keeps an untracked one in `info/exclude`.
- **Trust:** a non-managed hook runs only after the user reviews and trusts it with `/hooks` in the CLI; Codex records trust against the hook's hash, so a new or changed hook is skipped until trusted, and prints a warning at startup that tells the user to open `/hooks`. `--dangerously-bypass-hook-trust` skips it for one run; WhoPrompted never uses it. Where trust is stored is not documented, so WhoPrompted cannot read it and its status row always asks the user to trust the hook.
- **Open (not in the documentation):** which shell runs a hook command (the documentation's own examples use `$(...)` and quoting, which need one; `hookLine` is a POSIX `sh` line and prints nothing and exits 0); whether an `apply_patch` the model runs as a shell command is reported as `apply_patch` or as `Bash` (the documentation says shell commands match as `Bash`; an edit reported as `Bash` is the existing known limit and is not recorded); and the shape of `tool_response`.
- **Shared pieces:** items 1, 3, 6 and 7 (item 7 is the one the paper check did not name: an `apply_patch` can change several files). Item 3 needed no change to the picker: the part's `choices()` offer all projects and this repository only.

### opencode (`opencode`): in-process plugin

Facts below are from opencode's published documentation (version 2.5.1, read 2026-12-12; the docs site's main pages and the previous-version pages at `/v1/docs`) and the published `@opencode/plugin` 2.5.1 and `@opencode-ai/plugin` 1.19.6 types. What the documentation does not state is listed as open, not assumed.

- **Versions:** the release users install now is opencode 2.x (GitHub release v2.5.1, 2026-12-09; the install page installs `@opencode/cli`). It loads only the V2 plugin API. The npm package `opencode-ai` is the older 1.x line (last release 1.19.6, 2026-11-17), whose plugin API is different and which the documentation says V2 does not run. WhoPrompted captures opencode 2.x only; 1.x is a known limit.
- **Kind:** loads a plugin inside the agent's server process: a default export `Plugin.define({ id, setup(ctx) })` (`define` returns its argument). `setup` may return a cleanup function. The plugin runtime is not named in the V2 pages read (1.x ran plugins under Bun).
- **Edit events:** `ctx.tool.hook("execute.before", e)` and `("execute.after", e)`. Both carry `e.tool`, `e.sessionID`, `e.id` (the call ID, the same on both) and `e.input` (the tool's arguments, with the file path); `execute.after` adds `status` (`completed` or `error`). The edit tools are `edit` (`path`, `oldString`, `newString`, `replaceAll`), `write` (`path`, `content`; creates or completely replaces) and the patch tool (`patchText` with `*** Add File:`, `*** Update File:`, `*** Move to:` and `*** Delete File:` sections, paths relative to the project; the V2 tools page calls it `patch` and says it is offered for supported GPT models only; the 1.x docs call it `apply_patch`). The part reads `path` or `filePath`, and both patch names. `multiedit` is on neither tools page. The documentation does not say per tool that the hooks fire, only for tools in general. Edits arrive as old and new strings or whole content, never line numbers, and the old content is gone after the tool runs: so the before hook reads the file, and `changedSpans` (item 5) finds the changed lines after.
- **Paths:** `ctx.location.directory` is the working directory; the plugin resolves a relative path against it.
- **Session ID and model:** the tool events carry `sessionID`. The model is on `ctx.session.hook("model.request", e)` (`e.sessionID`, `e.model` with `providerID` and `id`), not on the tool events; the plugin keeps `sessionID` to `<provider>/<model>` and writes it into the record as a local-only field, so a session whose model call the plugin has not seen (for example, the plugin loaded mid-session) shows "model unknown". opencode gives no version, so it is `unknown`.
- **Session reopening:** opencode can resume a session by ID; out of scope here, the hover keeps Copy session ID.
- **Name to capture:** no `hook.js` command: the loader imports `~/.whoprompted/plugin.cjs` (item 4) and the transport calls `capture(event, 'opencode')`. `tool.name` is written by the shared writer. The spool key is the call ID, so a user and a repository loader both firing write one record (a patch over several files adds the file's index, as in #88).
- **Plugin file location:** `~/.config/opencode/plugins/` (all projects) and `<repo>/.opencode/plugins/` (this repository): `plugins/` plural. The pages read give `~/.config/opencode` for every operating system and name no other Windows user folder; the system folder on Windows is `%ProgramData%\opencode`. A `.js` or `.ts` file there loads at start-up, and changes under watched config folders reload without a restart. A repository file can be committed, so setup refuses a tracked file as it does for Codex and keeps an untracked one in `info/exclude`. On Windows only user scope is offered (item 8).
- **Open (not in the documentation):** whether a plugin file may import a file outside its folder (the loader imports an absolute file URL and catches every failure, so a refusal means no capture and nothing else); whether two loaders with the same plugin `id` (user and repository) both load; whether the tool hooks fire for each edit tool; whether the formatter that may run after a write has run when `execute.after` fires (a formatter that runs later moves lines, which line hashes absorb).
- **Not recorded:** opencode 1.x; edits made through opencode's shell tool; a deleted file; a file over 4 MB or one that cannot be read when the edit starts; an edit dropped because opencode as a whole already holds 32 MB of waiting snapshots (the oldest waiting edit goes first) or because its own files pass 32 MB.
- **Loader module format (#107): not verified.** The loader is an ESM `whoprompted.js` (opencode's V2 example is also an ESM `.js`). The spike (opencode 2.x loading it with no `package.json`, with `{"type":"module"}` and with `{"type":"commonjs"}` in `~/.config/opencode/`, and starting with a broken plugin file) was NOT run: no opencode or bun was installed where #107 was built. Open until someone runs it and records the opencode version and result here.
- **Shared pieces:** items 1, 3, 4, 5 and 8.

### pi (`pi`): in-process extension

- **Kind:** an extension loaded inside the agent (`tool_result`).
- **Edit event:** the extension sees the tool's input and result; edits are old/new text or a whole file write. **No line numbers**; it uses `changedSpans` (item 5), with the file read before the edit by its own transport. Whole-file writes over an existing file credit only the lines that differ.
- **Session ID / model:** the extension context has both; to be confirmed. Written by the extension as local-only fields.
- **Session reopening:** `pi --resume`-style reopening is unconfirmed; the hover keeps Copy session ID.
- **Name to capture:** as opencode (item 4): a transport for pi in the plugin bundle and a loader file in pi's extension folder; the loader, the bundle and `changedSpans` are reused as they are. To be confirmed against pi's published documentation by #90.
- **Hook file location:** the user's `~/.pi` folder or a repository `.pi` folder (can be committed; same refusal).
- **Shared pieces:** items 1, 3, 4 (reused), 5 (reused), 8.

### Copilot agent mode and CLI (`copilot`): hook files at three scopes (built in #92, ADR 0029)

- **Kind:** runs a command on each edit, configured by a hook file: `<copilot home>/hooks/` for all projects, or `.github/hooks/` in a repository (which can be committed). The CLI and agent mode in VS Code are assumed to share this hook API and the session log; **not yet confirmed hands-on on the CLI** (AC1 deferred by the owner, 2026-12-13; see the assumptions in #92's PR).
- **Edit event:** camelCase `postToolUse` with `toolName`, `toolArgs` (a JSON string or an object), `toolCallId`, `sessionId`, `cwd`; the PascalCase form is read too. Observed on Windows (VS Code agent runtime session logs): `apply_patch` arguments are a string. The part handles a patch (shared parser with Codex), a string replace (`path`/`filePath` with old/new text keys, several spellings), a create (path with whole text) and a list of replacements; any other shape credits nothing. There is no before snapshot.
- **Session ID:** in the event. **Model:** not in the event. Read at capture from the last 2 MB of `<copilot home>/session-state/<sessionId>/events.jsonl` (`tool.execution_start`, joined on the call ID); missing means "model unknown".
- **Session reopening:** none known; the hover keeps Copy session ID.
- **Name to `hook.js`:** every entry runs the per-machine launcher `~/.whoprompted/copilot.sh`, which runs `hook.js copilot` (ADR 0029).
- **Hook file location:** three scopes (personal, `.github/hooks/whoprompted.local.json` kept out of git, `.github/hooks/whoprompted.json` committed). WhoPrompted writes only its own file, never edits another hook file, and Remove strips only its entry; uninstall leaves the committed file.
- **Shared pieces:** `patch.ts` (moved out of Codex), the launcher, the `commit` scope and the committed-file consent wording in the preview.

## Result of the check

No P0 agent needs a change to capture's shared writer, share, the store or the hover beyond what an agent's own part provides, except the shared pieces listed above. Plugin delivery (item 4) and the changed-lines comparison (item 5) were the open design questions; #89 settled them in ADR 0028.

# 0028. Plugin agents capture in-process through a stable loader; changed lines come from a before/after file comparison

- Status: accepted
- Date: 2026-12-12
- Issue: #89 (reused by #90 pi and #92 Copilot)

## Context
- opencode runs plugins inside its own server process. Facts from opencode's published documentation (opencode.ai/docs and opencode.ai/v1/docs, read 2026-12-12) and the published `@opencode/plugin` 2.5.1 and `@opencode-ai/plugin` 1.19.6 types:
  - The release users install today is **opencode 2.x** (GitHub release v2.5.1, 2026-12-09; the install page installs `@opencode/cli`). It loads only the V2 plugin API: a default export `Plugin.define({ id, setup(ctx) })`. The V1 hooks do not run in it ("V1 plugin implementations do not run in V2"; V2 ignores a `server()` export). The npm package `opencode-ai` is the V1 line (last release 1.19.6, 2026-11-17).
  - V2 hooks used here: `ctx.tool.hook("execute.before", e)` and `("execute.after", e)` share `e.id` (the call ID) and carry `e.sessionID`, `e.tool` and `e.input` (the arguments, with the file path); `execute.after` adds `status`. `ctx.session.hook("model.request", e)` carries `e.sessionID` and `e.model` (`providerID`, `id`). `ctx.location.directory` is the working directory. `Plugin.define` returns its argument, so a loader need not import it.
  - Plugins load from `.opencode/plugins/` (project) and `~/.config/opencode/plugins/` (global), and changes under watched config folders reload without a restart. Whether a plugin file may import a file outside its folder is not stated in the documentation; the loader catches every failure, so a refusal means no capture and nothing else.
  - opencode 1.x (V1) is not captured: its hooks (`tool.execute.before/after` with `callID`, `chat.params`) have a different shape. Supporting it later is a second transport over the same helper and bundle.
- opencode's edit tools give old and new strings or whole content, never line numbers. A whole-file write over an existing file gives the new content only; the old content is gone once `after` runs.
- #7 measured that starting a new process per edit misses the 50 ms budget on Windows in every shell (Node alone starts in about 45 ms there). The owner made opencode selectable on Windows in 1.1.0 (2026-12-12).
- `dist/hook.js` and its stable path `~/.whoprompted/hook.js` already have a lifecycle: copied on every start, never downgraded, deleted first by uninstall so every entry pointing at it goes inert. User config files are never rewritten without a preview and approval (ADR 0007).
- `capture.ts` is synchronous, uses only `node:fs`, `node:path` and `node:crypto`, and starts no process.

## Decision
1. **Delivery.** A plugin agent captures inside the agent's process, never by starting a process. The extension builds one more bundle from `src/hooks/` (the plugin bundle), and copies it to `~/.whoprompted/` with `hook.js`, under the same never-downgrade and uninstall rules. Onboarding writes, after preview and approval, one small **loader** file into the agent's plugin folder: it imports the bundle from `~/.whoprompted/` if it exists and returns that agent's hooks, otherwise returns no hooks, and catches every error. The loader's content does not change across extension updates, so updates never touch user config. Each agent has a thin transport in the bundle that turns its plugin events into an event for its hook part's `read()`; the shared writer in `capture.ts` does the rest (ADR 0017). The spool key is the agent's call ID (opencode's `id` on the tool events), so a user and a repository loader both firing write one record.
2. **Changed lines.** A shared helper under `src/hooks/` takes the file's lines before and after an edit and returns the after-file spans that were added or changed, with their text (the `Span` shape). It trims the common head and tail, compares the rest by line, and bounds its work (ADR 0021): over the bound it credits only lines whose whitespace-stripped text does not occur in the before middle. It never credits a line that is equal before and after at the same place. The transport reads the edited file in the before hook (keyed by call ID, bounded in size and count) and the part reads it again after; a file that did not exist before has all its lines credited.

## Alternatives considered
- A plugin file that spawns `hook.js <slug>` per edit: one process per edit, which #7 measured over budget on Windows, needs Node, and still has no before content for a whole-file write.
- Copying the whole bundle into the agent's plugin folder: every extension update would rewrite a user config file, which needs approval each time.
- Rebuilding the edit from the event's old and new strings instead of a before snapshot: does not cover a whole-file write over an existing file, and each tool's argument shape would need its own code.
- A diff library from npm: a new runtime dependency for about 50 lines.

## Consequences
- No process and no Node per edit, so the Windows budget no longer depends on #95 for plugin agents; capture still needs the share hook (Node) for commits.
- WhoPrompted code runs inside the agent's process: every handler is synchronous, bounded, and catches everything, and the before-snapshot cache has a size cap.
- Uninstall must delete the plugin bundle and the loaders it created on every operating system, including Windows, where it does nothing today.
- pi reuses the loader, bundle and helper as they are. Copilot runs command hooks: it reuses the helper, not the loader, and its own issue says where its before content comes from.
- If the agent stops loading files from its plugin folder, or a loader cannot import a file outside it, this ADR is superseded through a re-plan.

## Confirmation
Proposed in the architect review of #89 (2026-12-12). Amended after the AC1 check found that the current release loads only the V2 API, and accepted with the owner's decision (option A, V2 only) in #89's pull request.

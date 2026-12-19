# 0029. Copilot: capture reads the model from the tail of Copilot's session log; every Copilot hook entry calls a per-machine launcher (amends 0017)

- Status: accepted (G2 2026-12-13; AC1 deferred by the owner, see Confirmation; the Windows command is added by [ADR 0033](0033-copilot-windows-command-without-a-script.md))
- Date: 2026-12-13
- Issue: #92 (spike #91)

## Context
- Spike #91 (VS Code 1.150.0, Copilot Chat 0.78.0, default session target = the Copilot agent runtime): the `postToolUse` / `PostToolUse` hook payloads carry no model and no transcript path. `~/.copilot/session-state/<sessionId>/events.jsonl` (JSON Lines, local, undocumented) holds `tool.execution_start` with the hook's `toolCallId` and the `model` actually used under Auto, written **before** the hook runs (amended 2026-12-13, #113: it is not; see Confirmation). Its retention is unknown.
- ADR 0017 decision 4: a part finds the model "in share or the hover and never in capture". Architecture: "transcript lookups ... never in capture". ADR 0027 already lets capture keep a model the event carries, with no file read.
- Capture is a new process per edit with a 50 ms p95 budget (#7). A session log grows with the session and its lines can hold whole file contents.
- Today every hook command line (`hookLine`) embeds the absolute Node path found on this machine (for example under the user's home folder). Every file that holds one is local-only: user settings, `info/exclude`d repository files, git config. Copilot's repository scope is the first **committed** hook file: a machine path there would publish a user name and would be inert or wrong on every teammate's machine.

## Decision
1. **Model at capture, bounded.** The Copilot hook part reads at most the last 2 MB of `<home>/.copilot/session-state/<sessionId>/events.jsonl` (`sessionId` must match `^[A-Za-z0-9-]{1,128}$`, else no read), skips the first partial line, JSON-parses only lines that contain the call's `toolCallId`, and takes `data.model` (or the event's `model`) from the `tool.execution_start` for that id, if it is a string matching `^[A-Za-z0-9._:-]{1,64}$`. It stores the result as a local-only field, like Codex's. `model()` returns `copilot/<model>`, version unknown; nothing stored means "model unknown". No other field of the log is read, kept or logged. This amends ADR 0017 decision 4 for Copilot only: capture may read this one bounded file tail.
2. **Changed lines from the event, not a snapshot.** No pre-edit hook and no stored snapshot. A patch tool credits its `+` lines located in the file after the edit (Codex's parser and hunk search, moved unchanged to a shared `src/hooks/patch.ts`); a string-replace tool credits `changedSpans(old, new)` (ADR 0028) offset to where the new text is found (not found: nothing is credited); a create credits all lines; an unplaced span falls back as Codex's does.
3. **Machine-free hook line.** Every Copilot entry, at every scope, is `[ -x "$HOME/.whoprompted/copilot.sh" ] && "$HOME/.whoprompted/copilot.sh" || true`. `copilot.sh` is written by the extension only after the user approves a Copilot setup on this machine, rewritten at start-up with the current Node path when it exists, guards its own Node (`[ -x "<node>" ] || exit 0`), execs `hook.js copilot`, and is deleted first by uninstall with `hook.js`. No committed file ever contains a path or name from the user's machine.
4. **One registration.** WhoPrompted registers only the camelCase `postToolUse` event. The part reads either casing's payload (owner decision 2026-12-13: build defensively where the shape is unknown) and dedupes on the call ID: the spool key is `toolCallId` (or `tool_use_id`), so a second payload for the same call, or a personal and a repository entry firing for one call, overwrite one file and write one record.

## Alternatives considered
- Read the log at share or hover time (ADR 0017 as written): the log's retention is unknown and undocumented; a commit days later would show "model unknown" for edits that had a model.
- Read the whole log at capture: unbounded against the 50 ms budget on long sessions.
- A `preToolUse` hook snapshotting the file: a second process per edit and an on-disk snapshot store, for tools whose events already carry the old text.
- The usual `hookLine` with the absolute Node path in the committed file: leaks a home path into a public repository and is wrong on every other machine.
- `node` from `PATH` in the committed line: runs whatever `node` a teammate's PATH, or a repository, puts first, and Copilot's hook PATH may not contain the user's Node.

## Consequences
- Copilot model attribution depends on an undocumented file; any change to it shows "model unknown", never a wrong model. Watch Copilot releases.
- One more file in `~/.whoprompted/` with the same lifecycle as `hook.js` (start-up refresh, uninstall deletes it first). A teammate who pulls a committed entry gets no capture until they set up Copilot themselves, then theirs works with no file change.
- Status for Copilot checks the launcher and the Node it names, never a path read from a repository file.
- Uninstall must tell a committed Copilot file from a local-only one by its fixed file name and leave the committed one.

## Confirmation
Proposed in the architect review of #92; accepted at G2 (2026-12-13). The owner deferred the hands-on AC1 check (no Mac run before the build): the Windows session logs support the model join, and the points they cannot show are built defensively and listed under "Assumptions to confirm before release (AC1)" in #92's pull request. A wrong assumption shows "model unknown" or credits nothing, never a wrong author.

Amendment (#113, hands-on check of #92, 2026-12-13): assumption 11, that the start event is in the log before the hook runs, is false. About 100 ms after the edit starts the `tool.execution_start` line is not readable yet; the same read a moment later finds the model. Capture still tries once, and now also stores the tool call ID in the local record (a local-only field, like `model`, never copied to a pack). When the stored model is empty, `model()` looks again with the same bounded read: at share (commit) directly, and in the hover deferred and never waited for (ADR 0026), the answer cached and a miss retried at most every 5 seconds. Records written before the amendment have no call ID and stay "model unknown".

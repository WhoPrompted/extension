# 0023. Credit a person only for keyboard-confirmed typing, kept in local per-file records an agent always outranks

- Status: accepted
- Date: 2026-12-13
- Issue: #15 (spike #81)

## Context
- VS Code's stable API does not say what made an edit. `TextDocumentChangeEvent.reason` reports only Undo and Redo; the edit source exists only in a proposed API, which cannot be published (#15 architect review, 2026-12-12).
- Spike #81 (Windows 11, VS Code 1.150.0, real keys, 34 rows; log on branch `spike/81-edit-events`, never merged) found one usable signal: typed characters are followed, 1.4 to 3.4 ms later, by a `Keyboard` selection change whose prior caret is the change position. Backspace, Delete, paste, every suggestion-list accept, ghost text, agent edits, formatters, quick fixes, rename and reloads carry no such event, or carry it for a change larger than a keystroke.
- The owner accepted (2026-12-13) that an extension typing through the `type` command, or a 1 to 2 character paste, at the caret is credited as the person, and that a line typing has touched keeps "a person" through a later paste or suggestion.
- 1.0.x reads `pending/*.json` as flat records with a top-level `file` and shows them as an agent (`store.ts` `fromPending` sets `ai: true`); its share stage commits them as `ai`.

## Decision
1. **Typed rule.** A change credits a person only if all hold: (a) the document's scheme is `file`, it is in a repository, the window is focused, and it is the active editor's document; (b) the next event for that document is a `Keyboard` selection change within 10 ms, and the editor's last known selection before the change has its caret at the change; (c) every content change is at a caret and is an insertion of at most 2 characters with no line break, or a 1-for-1 overtype. Anything else, including undo and redo, credits nobody. The tracker holds the change until (b) confirms it, so nothing is shown before.
2. **What gets credited.** Lines a confirmed change touches whose current winner is an agent entry (or already a person) become person-credited, position by position; inserted lines are not credited.
3. **Carry-over (owner, Q6).** A person-credited line that is then changed by an uncredited edit stays credited, with its new text, only when the change: passes rule 1(a), keeps the line one line (no line break added or removed in it), and leaves the document dirty (so a revert or a reload from disk does not carry). Otherwise the line's credit lapses. An uncredited edit never credits a line that has none.
4. **Records.** Per document, one file `<git-dir>/whoprompted/person/<sha256 of the repo path>.json`, one Agent Trace record per line (JSONL), written to a dot-prefixed temp file and renamed, about 1 s after the last credited change and on deactivate. Each record: `contributor.type: "mixed"`, `files[0].path`, ranges and `line_hashes` of person-credited lines only, its batch's `timestamp`; no `tool` and no session. Each write rewrites the file from the tracker's current state: lines no longer credited are dropped, a record left empty is dropped, so the file holds only the current person lines. Nothing writes person records into `pending/`, so 1.0.x and the share stage never see them.
5. **Reading.** `store.ts` reads `person/` as a third source with ADR 0026's size/mtime cache. On open, the tracker seeds its credited set from lines whose winner is a person.
6. **Precedence (amends 0006 and 0022).** ADR 0022's matching runs over `ai` entries first; `mixed` entries are matched only for lines no `ai` entry credits. So an agent's line always beats a person's identical rewrite (#15 AC8), and a person's rewrite that equals some agent line in the file shows the agent.
7. **Changed since (amends 0024 rule 2).** A changed run is the lines no `ai` record matches. A person-credited line inside a run shows the person and still counts toward the run's length, so the other lines of the gap still get "changed since" when the count holds.
8. **Display.** Hover and end-of-line: "a person · rewrote it <when>", naming nobody, with no session action.

## Alternatives considered
- **Flat records in `pending/`** (the 2026-12-12 review): safe only because 1.0.x skips records without `file`; a separate folder needs no such reliance.
- **Append-only person records:** keeps hashes of intermediate text, never committed, on disk; rejected for privacy and growth.
- **One record per file with a single timestamp:** every keystroke would move every line's "rewrote it <when>".
- **Newest wins between agent and person** (ADR 0022 as is): a person's rewrite elsewhere would take over an untouched identical agent line (breaks AC8).
- **Proposed `textDocumentChangeReason` API:** cannot ship to the Marketplace.

## Consequences
- The extension writes local data for the first time (`docs/security.md`, `docs/architecture.md`). `person/` is uncommitted; #82 decides sharing and must prune to the staged blob.
- Residual, accepted: `type`-command extensions (Vim-style) and 1 to 2 character pastes are credited; carry-over keeps "a person" after a large single-line paste into a credited line. Untested: IME composition, AI items in the suggestion list, a second window, macOS keys.
- A person's rewrite of a single short or repeated line shows nothing (ADR 0022). Undo to an earlier person state of an uncredited line shows "changed since" or nothing.
- Watch: rule 1(b)'s 10 ms window on slow machines (a miss credits nobody, never the wrong author); the cost of the tracker per keystroke at 10,000 lines (#15 AC12).

## Confirmation
Accepted at G2 on 2026-12-13 (#15's revised plan, after spike #81). Built in #15.

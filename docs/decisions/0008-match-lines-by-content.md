# 0008. Attribute lines by matching per-line content hashes anywhere in the file, not by recorded position

- Status: accepted; rule 2 and the two identical-line consequences amended by [ADR 0022](0022-short-and-repeated-lines-match-in-blocks.md): a short or repeated line matches only inside a block of one agent edit, and a block's longest run, then newest record, decides
- Date: 2026-12-10
- Issue: #5

## Context
- #5: agent attribution must follow lines that are inserted around, moved or copied within a file, drop out only for the lines a person changed, survive whitespace-only edits and undo, and look the same after a restart and on a teammate's clone (#5 AC1-AC5, AC10). It must never show a wrong author (AC8).
- Today (ADR 0006) a range shows only if one `content_hash` over all its lines equals the same lines at the recorded position. One changed character, or one line inserted above, hides the whole range.
- A single range hash cannot say which of its lines survived, and recorded positions are stale after the first edit. Records are write-once (ADR 0003), and the extension never writes to the trace sources.
- Agent Trace v1 allows vendor data only in the record-level `metadata`, under a reverse-domain key (spec section 7.2). Ranges have no `metadata`.
- Nothing has been released, so no shipped records need migrating.

## Decision
1. **Capture** (still one file read, no process) adds a line hash list per range: `metadata["io.github.whoprompted"].line_hashes`, an array aligned with the record's ranges in order, each an array of one hash per line. A line hash is the first 16 hex characters of SHA-256 over the line with **all** whitespace removed (so re-indenting and `a,b` -> `a, b` keep the agent). The range's own `content_hash` is unchanged (exact text, ADR 0003/0005), so other Agent Trace readers are unaffected. Share copies `line_hashes` into the pack; the store type-checks it and caps its length to the range's line count.
2. **The extension matches by content.** Per document version it hashes every buffer line the same way, then:
   - A **strong** line (at least one letter or digit after whitespace removal) matches any record line in the same file with the same hash, at any position.
   - A **weak** line (blank or punctuation only, such as `}`) matches only by extending a run: it is attributed when the buffer line next to it is matched to the neighbouring line of the same range, in the original order.
   - Among the records that match a line, the newest wins and is shown only if its contributor is `ai` (ADR 0006 precedence, unchanged).
3. **Records without `line_hashes`** (other producers, pre-#5 spool) keep ADR 0006's exact whole-range check at the recorded position.
4. **Limits.** Capture omits `line_hashes` for a record covering more than 20,000 lines (`MAX_HASHED_LINES`; about 400 KB of hashes, so the pack line stays under the store's 1,000,000-byte cap and is not dropped). The extension skips per-line matching for open files over 50,000 lines (`MAX_MATCH_LINES`; about 35 ms per document version) and uses rule 3's whole-range check for every record. Both fall back to ADR 0006 behaviour. The record's other size, the number of ranges, is bounded by [ADR 0038](0038-split-wide-edits-into-bounded-records.md): capture splits a wide edit into several records. Reader caps that remain: 50,000 ranges per file and 16 MB per pack (known limits).

Nothing is stored about positions, so the same rule gives the same answer in the unsaved buffer, after a restart and on any clone (AC1, AC10), on both halves of a copy (AC3), and again after an undo (AC5).

## Alternatives considered
- **Track positions with `onDidChangeTextDocument` and persist the remapped ranges.** Needs a local state file, cannot follow cut and paste, and teammates would need new records written at save time. The extension would have to write trace data, which it never does today.
- **Split each range into one-line ranges, each with an exact `content_hash`.** Spec-native, but exact hashes break on whitespace-only edits, and loose single lines like `}` would match everywhere.
- **Full SHA-256 per line.** 64 characters per line for no gain: a 64-bit prefix makes accidental collisions within one file negligible, and anyone who can commit a pack can already forge a record.
- **Diff the buffer against the recorded block (LCS).** Heavier per keystroke and still positional.

## Consequences
- Moves, copies, insertions, undo, restarts and teammates' clones all work with no state and no new writes. `docs/architecture.md` loses "line remapping" from the to-do list.
- Packs grow by about 19 bytes per agent-written line (a 1,000-line Write adds about 19 KB). Packs are `-diff`, so reviews are unaffected.
- Residual risk: a person who types, in the same file, a strong line identical (ignoring whitespace) to one an agent wrote sees that line credited to the agent, exactly as if they had copied it. Whitespace inside string literals is ignored too.
- Likewise, when two sessions wrote an identical strong line in one file, the newest record wins for both lines. Accepted; the human-rewrite plan (#15) may revisit it.
- A formatter that changes more than whitespace (quotes, trailing commas) drops attribution for the lines it changes. This matches #5's non-goal for formatter edits.
- Watch: hashing cost per document version on very large files (hash only on version change; measure 10k and 100k lines), and pack size in long-lived repositories.
- #6 (other agents) must write `line_hashes` in the same format to get line following.
- Amends ADR 0003 (records carry `line_hashes`) and ADR 0006 (records with `line_hashes` match by content, not by position).

## Confirmation
Proposed in the architect review of #5; accepted when the human approved the plan (G2, 2026-12-10). Built in #5.

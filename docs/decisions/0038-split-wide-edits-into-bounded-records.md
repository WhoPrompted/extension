# 0038. Capture splits a wide edit into several records, each under a byte budget; a range is never split

- Status: accepted
- Date: 2026-12-20
- Issue: #26

## Context
- The store skips any pack or spool line of 1,000,000 characters or more (`MAX_LINE`, `store.ts`). Released 1.1.x readers have the same cap, and packs are shared through the repository, so a reader-side change cannot help a teammate who has not updated.
- Capture bounds hashed lines (`MAX_HASHED_LINES` = 20,000, ADR 0008) but not ranges. Measured on the pack record shape (2026-12-20): about 146 bytes per one-line range with `line_hashes`, about 126 without. A record breaks the cap at about 6,850 separate ranges, or about 7,900 if `line_hashes` were dropped.
- The spool file is one JSON line read through the same cap, so the loss starts before the commit.
- Nothing in a reader treats one record as one edit. Ranges are matched one by one, blocks run inside one range (ADR 0022), and records are told apart by `id`. Each record carries its own `line_hashes`, aligned with its own ranges.
- The largest possible range, 20,000 hashed lines, serializes to about 380 KB.

## Decision
1. Capture builds an edit's ranges and `line_hashes` as today, including the per-edit 20,000-line rule. It then cuts the list of ranges, in order, into chunks whose serialized ranges plus `line_hashes` stay at or under `MAX_RECORD_BYTES` = 500,000. Each chunk is one spool record with its own `id`, the same timestamp, session and local fields, and its own `line_hashes`.
2. A range is never split. With the 20,000-line cap, one range always fits the budget.
3. An edit that fits in one chunk is written exactly as today, under the same spool file name. Further chunks add a suffix to that name.
4. Share, the pack format (Agent Trace `"0.1"`) and every reader stay unchanged.

## Alternatives considered
- Raise `MAX_LINE`: 1.1.x readers would still drop the record (fails #26 AC4).
- Drop `line_hashes` above a budget: still fails at about 7,900 ranges, and loses move/copy matching for edits that keep it today.
- Merge nearby ranges: credits lines the agent did not change (fails #26 AC3).
- Several conversations or files inside one record: still one JSON line.
- Split in share instead: the spool file is already over the cap before the commit, and pack records would no longer share the spool records' ids, so the spool copy in `inflight/` and the pack copy would not deduplicate.

## Consequences
- Any edit, however wide, becomes records that every released reader loads. The reader's other caps still apply: 50,000 ranges and 500,000 line hashes per file (ADR 0021), 16 MB per pack.
- A record is no longer exactly one edit. Readers must keep treating records independently. Nothing may group by record to mean "one edit" without reading this ADR.
- `MAX_LINE` must never drop below `MAX_RECORD_BYTES` plus the envelope (path, ids, model). The 500 KB margin covers that.

## Confirmation
Confirmed: the human approved the plan on #26 on 2026-12-20 (G2). `test/trace-to-hover.test.ts` checks the 7,000, 10,000 and 20,000-range repros end to end, from the spool and from the committed pack.

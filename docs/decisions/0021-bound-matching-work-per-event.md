# 0021. Bound the work per keystroke and hover by precomputing each line's newest match, and cap what the store loads

- Status: accepted
- Date: 2026-12-12
- Issue: #32

## Context
- Packs are untrusted (ADR 0003, 0006). Today the work per document version grows with the number of entries that match a line (#32): every line-hash hit of a neighbouring line is compared with every candidate of a weak line (`extend`). Every record without `line_hashes` that covers the cursor line is re-hashed over its whole range.
- Measured with a copy of today's `matchLines` (Node 26.13, 2026-12-12, scratch spike, not committed). A 2,000-line file with 10,000 realistic edits (1 to 40 lines each, 205,000 line hashes) costs 903 ms per version. When a repeated line sits next to a blank line it costs 26.6 s. The Set lookup proposed in #32 costs 212 ms and 404 ms. So real histories already miss #32's 50 ms budget (AC6), and a per-file entry cap low enough to meet it would hide most of that history.
- A record is shown when it is the newest record that matches the line (ADR 0006 precedence). A strong line's answer depends only on its hash. A weak line's answer depends only on its chain: the nearest strong line above it (or below it) and the weak lines in between.
- Re-hashing a whole range costs about 0.11 µs per line (0.22 ms per 2,000-line range). Parsing a 10 MB pack costs about 12 ms.

## Decision
1. **Matching precomputes answers, per index load.** For each strong line hash, keep the newest entry. For chains, keep a node per chain (anchor hash, then each following weak hash, one tree per direction) that holds the newest entry reaching it. Nodes are built lazily as the buffer walks them and memoised with the index (like `byHash` today). Each record line joins at most one node per direction, so building costs O(line hashes of the file) once. Each document version then costs one walk over the buffer, independent of how many entries match. A line's answer is the newest of its strong, forward and backward results, and ties keep today's index order. In the spike its answers equal today's on every line (0 of 2,000 lines differ), at 6.8 ms for the first version and 0.9 ms after.
2. **Whole-range checks are newest first and budgeted per event.** This covers records without `line_hashes`, and every record in files over `MAX_MATCH_LINES`. A file's whole-range entries are sorted newest first once per index load. A lookup checks only the covering entries newer than its line-hash answer, stops at the first that verifies, and hashes at most `MAX_RANGE_LINES_PER_EVENT` = 100,000 lines (about 11 ms). If that budget runs out first, the line shows nothing.
3. **The store caps what it loads.**
   - A pack is read only if `stat` says it is a regular file of at most `MAX_PACK_BYTES` = 16 MB. Otherwise it is skipped whole. A symlink to `/dev/zero` reports size 0 and never ends, so checking the size alone is not enough.
   - After load, each file keeps its newest ranges, by record timestamp with a stable sort, up to `MAX_FILE_RANGES` = 50,000 ranges and `MAX_FILE_LINE_HASHES` = 500,000 line hashes. Because only the oldest ranges go, every kept range is newer than every dropped one. Dropping them can hide a line's agent, but never shows a wrong one.
4. The caps live as constants next to `MAX_LINE` and `MAX_MATCH_LINES`. There are no settings.

## Alternatives considered
- **Per-file entry cap plus a Set in `extend` (#32's smallest fix):** still 212 to 404 ms per version on a realistic 10,000-edit file. Meeting 50 ms needs a cap near 1,000 entries, which breaks AC6.
- **Cap the hits per line hash (newest K):** bounded, but which hits get dropped then depends on the hash. A weak line could then show an older record than the newest match, which is wrong by precedence.
- **A global cap on total pack bytes:** pack names and timestamps are attacker-controlled, so one crafted pack could push out the whole repository's history. That is not local. It is left to #55, which reworks loading.

## Consequences
- Keystroke and hover cost no longer depends on pack content. The first event after an index reload pays the file's build: about 8 ms at 205,000 line hashes, about 40 ms at 424,000.
- Load time still grows with the number of packs that are each under the cap (#55). Eviction trusts record timestamps, so a crafted pack with future timestamps can hide the genuine records of one file. That fits the accepted risk that attribution is not authenticated.
- Amends ADR 0008 (rule 2 is computed differently with the same results; new limits next to rule 4) and ADR 0006 (whole-range check order and budget).
- Watch: memory of the memoised nodes on files near the caps, and #55 must keep these bounds.

## Confirmation
Proposed in the architect review of #32 (2026-12-12). Accepted at G2 (2026-12-12).

## Note 2026-12-12 (review of #101)
The whole-range budget also counts characters: at most `MAX_RANGE_CHARS_PER_EVENT` = 8,000,000 characters are collected for hashing per event (about 8 ms of SHA-256), checked line by line before hashing. A file of very long lines (minified) stays inside 100,000 lines yet could cost far more. Past either budget the line shows nothing. The hash of a range is cached per document version by its start and end, so many records for one range cost one hash. The line-hash index is built on first use, so a file over `MAX_MATCH_LINES`, which uses whole ranges only, never builds it. A single whole-range record longer than 100,000 lines never shows.

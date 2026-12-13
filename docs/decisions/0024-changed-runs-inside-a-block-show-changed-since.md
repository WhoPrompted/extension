# 0024. A changed run between two unchanged lines of one agent edit shows "changed since", judged per gap

- Status: accepted
- Date: 2026-12-12
- Issue: #80

## Context
- Under [ADR 0008](0008-match-lines-by-content.md) (rule 2 as computed by [0021](0021-bound-matching-work-per-event.md) and narrowed by [0022](0022-short-and-repeated-lines-match-in-blocks.md)) a line an agent wrote shows nothing once anything changes it beyond whitespace: a formatter, `sed`, another editor or extension. It then looks like code no agent touched (#80).
- Records are write-once and hold only per-line hashes. The rule must work from the buffer plus existing `line_hashes`, so 1.0.x records give the same answer on every clone and after a restart (#80 AC3).
- Nothing says what changed a line or when (#15 owns typed rewrites, ADR 0023).
- The architect review of #15 worded the count as "the range's unmatched lines". That fails #80's Outcome signal (one block, line 3 and lines 6-7 changed: neither run equals the block's 3 lost lines).

## Decision
1. **Anchor.** A buffer line whose shown answer is entry E (one range of one `ai` record) at one known position k: a line of a block of E (ADR 0022 rule 3a), or a line credited by hash where that hash occurs once in E. A line credited to a different entry, or to E at an ambiguous k, is not an anchor for E.
2. **Changed run.** Buffer lines `i..j` that no record matches at all (any contributor, line-hash or whole-range), with an anchor of E at k = a on line `i-1` and an anchor of the same E at k = b on line `j+1`.
3. **Rule.** Each line of the run shows E with "changed since" when `b > a` and `j - i + 1 == b - a - 1`. Otherwise every line of the run shows nothing. Each gap is judged on its own, so separate changes in one block each qualify.
4. **Computed per document version**, in one linear pass over `matchLines`' per-line winners (which must carry k), cached with them. The hover and the end-of-line note read the cached answer. No new state, records, settings or commands.
5. Unchanged: precedence (a line that matches a record directly shows that record's answer, never "changed since"), records without `line_hashes`, files over `MAX_MATCH_LINES` (no "changed since"), and the whitespace rule.

## Alternatives considered
- **Count all the lines the block lost** (#15 review's wording): fails two changes in one block, which is the common formatter case.
- **Positional diff (LCS) of the buffer against the block:** heavier per keystroke and still cannot recover a block whose order changed. Rejected in ADR 0008.
- **Allow count mismatches (a formatter splitting one line into two):** an inserted person-written line would then show an agent's session. A wrong author breaks #5 AC8.

## Consequences
- Formatter, script and other-editor changes inside a block keep the session reachable, on every clone, with no new data.
- Accepted losses: edge lines, count changes, fully rewritten blocks, and anchors that are short lines outside any block (ADR 0022) show nothing.
- Residual: two partial copies of one agent edit with exactly the missing count of unrelated lines between them show those lines as "changed since" that agent. An unchanged short line between two changed lines, uncredited under ADR 0022, joins the run and also shows "changed since". Neither names a wrong author.
- Until #15 lands, a typed rewrite shows "changed since" too. #15's person credit must take precedence over it (a matched `mixed` record is a direct match, rule 5).
- Amends ADR 0008 (a fourth answer for unmatched lines). Depends on the per-line winner shapes of ADR 0021 and 0022; it is built after both.

## Confirmation
Proposed in the architect review of #80 (2026-12-12). Accepted at G2, 2026-12-12.

# 0022. Short and repeated lines match only inside a block of one agent edit; a block's session wins over a match elsewhere

- Status: accepted
- Date: 2026-12-12
- Issue: #57

## Context
- [ADR 0008](0008-match-lines-by-content.md) rule 2: a strong line (any letter or digit) matches a record line with the same hash anywhere in the file; a weak line (blank, punctuation) matches only next to a matched line of the same range; among matches the newest record wins. So `return null;`, `if err != nil {` and an assertion repeated in every test show the newest agent wherever a person typed them, and two sessions' copies of one line both show the newer session (ADR 0008 Consequences, the note on #15).
- Records are write-once and hold only per-line hashes (ADR 0003, 0008); every rule must work from the buffer text plus existing `line_hashes`, so 1.0.x records keep working.
- A copied block has no unique line, so "require a unique neighbour" would drop both copies, which the store page promises keep the agent.
- Spike, 2026-12-12, Node on macOS, synthetic Go-like 10,000-line file, 300 recorded edits, two thirds of lines short, 90% repeated: 1.0.1's matcher takes about 2,800 ms per document version (its pairwise `extend`, #32); the run matcher below takes about 38 ms (70 ms at 600 edits) and credits the same lines.
- Corpus spike, same day (Python stdlib 550k lines, JS/TS in `node_modules` 400k lines): lines with at most 10 letters or digits are 37%, at most 12 are 40-42%. The most frequent lines at 11-12 are `return false;`, `return result;`, `@classmethod`, `def __init__(self):`; Go's `return nil, err` is 12.

## Decision
1. **Short**: a line with at most 12 letters or digits (`SHORT_MAX = 12`, counted like `isStrong`, `[\p{L}\p{N}]`), so blank and punctuation-only lines are short. **Repeated**: its line hash occurs more than once in the open buffer.
2. **Run**: buffer lines `i..j` and one entry's (one range of one record) positions `k..k+(j-i)` with equal line hashes, maximal. A run is a **block** when it has two or more lines and at least one line is not short.
3. A line is credited by, in order: (a) the blocks covering it: the longest run wins, ties go to the newest record; else (b) if it is neither short nor repeated, every record line with its hash, newest wins (today's strong rule). Records without `line_hashes` keep ADR 0006's whole-range check and join the result as today (newest wins). The winner shows only if it is `ai` (unchanged).
4. **Matching cost** stays linear: per document version, runs start only from candidates of non-short lines, extend by comparing `entry.lines[k±1]` with the neighbouring buffer hash, and skip a candidate whose run has an earlier non-short line (each run is walked once). No step compares candidate lists pairwise. A fixed step budget per document version (reuse #32's if it has one) bounds crafted packs; lines past it show nothing.
5. Unchanged: capture, record format, store, `MAX_MATCH_LINES` and the whole-range fallback.

## Alternatives considered
- **Unique neighbour required** (the issue's first idea): drops both copies of a copied block.
- **A block needs a unique non-short line, or two non-short lines**: removes more coincidences, but a copied three-line function with one long line loses the agent on both copies, the original included.
- **Bound of 10** (the minimum AC1 allows): `return nil, err` and `return false;` stay long, so a person's `if err != nil { return nil, err }` forms a block with an agent's identical one. **16**: half of Python lines become short, and more agent edits are all short.
- **Newest wins among all matches** (ADR 0008): a session's block line flips to another session that wrote the same text elsewhere, which AC5 forbids.

## Consequences
- A person's short line, and a person's copy of a repeated line, no longer show an agent; a non-short unique line still follows anywhere; both copies of a block keep it; two sessions' copies each show their own block's session.
- Accepted losses: an agent edit made only of short lines (for example `if err != nil {` / `return err` / `}` or `init();` / `run();`) shows nothing even in place; a short or repeated line outside a block (a one-line edit, a line copied on its own: neither copy shows it); short lines cut off from their block by an inserted line.
- Residual: two or more lines a person types that repeat, in order, adjacent lines of one agent edit, one of them not short, show the agent, exactly as a copied block would (for example a test tail identical to the agent's test's tail). Narrower than ADR 0008's single-line residual; content alone cannot tell it from a copy.
- Typing a copy of a lone agent line elsewhere makes the original repeated, so both show nothing.
- #15: a person's rewrite record of a single short or repeated line forms no block, so it would show nothing under this rule; #15's plan must say how rewrite records are matched.
- Tests that encode ADR 0008's strong rule with short fixture lines (`alpha();`, `beta();`, `gamma();`, `const same = 1;`) fail until the harden pass updates them; the `release` suite (ADR 0014) is red on `dev` until then.
- Amends ADR 0008 (rule 2 and its two Consequences on identical lines). `docs/architecture.md` (attribution) and the README Usage section change in the same PR.

## Confirmation
Proposed in the architect review of #57 (2026-12-12). Accepted at G2 (2026-12-12).

## Note 2026-12-12 (build of #57)
- The step budget is `MAX_MATCH_STEPS` = 1,000,000 per document version (one step per candidate hit and per line walked or credited). #32 added no matching budget, so this is the only one. Past it, lines not yet reached show nothing. On a very long history of one file with many long repeated lines, the budget can run out before the last lines of the file: those lines show nothing, not another agent.
- A hit with no equal neighbouring line cannot start a run and costs one step, so a line repeated across hundreds of records stays cheap.
- Measured (Node 26, macOS, per document version, scratch script): the 10,000-line file of AC7 with 300 edits costs about 8 ms (13 ms for the first version after an index load) and with 600 edits about 9 ms; 10,000 edits of up to 40 lines cost about 31 ms. At the store caps on a 50,000-line buffer the whole-file work (hashing alone is 39 ms) reaches 28 to 59 ms, so the block step adds at most about 17 ms.

# 0013. Capture takes line hashes from the agent's own lines and checks the file only for the exact range hash

- Status: accepted
- Date: 2026-12-11
- Issue: #45

## Context
- Amends [ADR 0005](0005-capture-hashes-the-edited-file.md), which hashes the file's lines at the patch's positions. Nothing checks that those lines are still the agent's: a formatter hook running in parallel with capture (Claude Code runs PostToolUse hooks in parallel), an editor save or a second agent can shift them first. The record then carries hashes of other lines, and because matching follows content anywhere in the file ([ADR 0008](0008-match-lines-by-content.md)), those lines show the agent as author, locally and on every clone.
- ADR 0005 avoided the patch because `structuredPatch` turns leading tabs into 2 spaces. That only breaks the exact `content_hash`: `line_hashes` remove all whitespace, so a patch line and the file line it became hash the same.
- The 1.0.0 store accepts a range's `line_hashes` only when every entry is 16 hex characters; one missing entry drops line matching for the whole range. A single line "without a hash" has no representation in the v1 format.

## Decision
1. **`line_hashes`** are computed from the agent's own text: the `+` lines of `structuredPatch` (Edit, Write update) or the lines of the response `content` (Write create). Ranges and line numbers are derived exactly as today. No search of the file.
2. **`content_hash`** is written only when the file's lines at the recorded positions have the same line hashes, in order, as the agent's lines (weak lines included); it is then the exact hash of those file lines, as ADR 0005 says (tab-safe). Otherwise it is omitted. No search: a shifted range simply has no `content_hash`.
3. Capture still reads the file once and starts no process; it hashes the same number of lines as before (plus one comparison per line), so the 50 ms budget is unchanged. Record shape, `MAX_HASHED_LINES` and the store are unchanged.

## Alternatives considered
- **Keep file-derived hashes and search near the patch position for each `+` line** (the 1.0.1 scope note). Because line hashes ignore whitespace and match anywhere, it keeps exactly the lines the patch hashes would match, at extra cost, and needs a definition of "near" and of weak-line handling. A line it could not find would need a per-line gap the format cannot express without splitting ranges.
- **Drop the whole record when the file changed.** Loses every line of the edit to a one-line formatter change.
- **Wait for, or order against, other hooks.** Out of scope; capture must stay silent and fast.

## Consequences
- A record can only credit lines whose content the agent wrote. Lines moved or re-indented before capture keep the agent; lines a formatter rewrote beyond whitespace lose it, and nothing else gains it.
- A hash of an agent line that was already removed before capture stays in the record. It credits only an identical line (ignoring whitespace) in the same file, the residual risk ADR 0008 already accepts; an undo that restores the line restores its attribution.
- If `structuredPatch` ever differs from the written file beyond whitespace, the result is a lost attribution, never a wrong one.
- Ranges whose positions shifted carry no `content_hash`, so readers without `line_hashes` (and files above `MAX_MATCH_LINES`) show nothing for them, as ADR 0005 already allows.
- `docs/architecture.md` (capture, step 1) is updated in the same PR.

## Confirmation
Proposed in the architect review of #45 (2026-12-11). Accepted 2026-12-11, when the human approved the build in the harden phase (`/build 45`).

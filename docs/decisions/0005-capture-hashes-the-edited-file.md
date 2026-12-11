# 0005. Capture hashes the edited file's real lines; the event's patch gives line numbers only

- Status: accepted; the line hashes now come from the agent's own lines, and the range hash is written only when the file still holds them, by [ADR 0013](0013-capture-hashes-the-agents-lines.md)
- Date: 2026-12-10
- Issue: #2

## Context
- Amends [ADR 0003](0003-trace-store-in-repository.md), which said capture reads only the event, never reads the edited file, and hashes the lines it already holds. The rest of ADR 0003 stands.
- Code review of PR #10 found that Claude Code's `structuredPatch` converts leading tabs to 2 spaces (Edit and Write update). A hash of the patch text never equals a hash of the file's lines in tab-indented files (Go, Makefiles and others), so #3 could not verify a range and #5 could not match moved lines (AC2).
- A Write create has an empty `structuredPatch`, so its range comes from the response `content` (line count only).

## Decision
After the edit, capture reads the edited file once (a plain `readFileSync`, no subprocess) and hashes the file's real lines at the line numbers the patch gives. `content_hash` is still `"sha256:<hex>"` over those lines joined by `\n`, trailing `\r` removed. The record shape and the store are unchanged.

If the file cannot be read, or no longer has those lines (a parallel edit moved them), the range is still recorded but `content_hash` is omitted (it is optional in the v1 schema). Capture stays silent and exits 0. No hash is better than a hash that can never verify.

## Alternatives considered
- **Hash the patch text with leading tabs expanded to 2 spaces.** Matches Claude Code's conversion but only for leading tabs, and every reader would have to repeat the normalisation.
- **Hash at share time.** The file may have changed by commit time, and the share step is not the place to guess which lines were Claude's.

## Consequences
- Hashes match the file's real content, including tabs.
- Capture does one file read: measured at 41 ms median on a 10.6 MB file and 34 ms on a 2 MB file (macOS, 2026-12-10, including node start and a 2.5 MB stdin payload), under the 50 ms budget. Still no subprocess.
- A parallel edit to the same file can leave a range with no hash. Watch for it in harden.
- Records of unreadable files carry ranges without `content_hash`; #3 and #5 must handle a missing hash.

## Confirmation
The human chose this option (B) on PR #10 on 2026-12-10: https://github.com/WhoPrompted/extension/pull/10#issuecomment-7561918077

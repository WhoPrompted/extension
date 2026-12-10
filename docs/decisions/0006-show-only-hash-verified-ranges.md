# 0006. The extension shows a range only when its content hash matches the open document

- Status: accepted; records with `line_hashes` are matched by content, not by position, by [ADR 0008](0008-match-lines-by-content.md). The whole-range rule below still applies to records without them.
- Date: 2026-12-10
- Issue: #3

## Context
- #3 shows who wrote each line on hover and in an end-of-line annotation. Lines can change after a record was written: the user edits them, an unsaved buffer differs from disk, or lines move. A wrong attribution is worse than none (#3 AC7).
- Records come from three places (ADR 0003): committed packs in `<root>/.agent-trace/*.jsonl` (pulled from other machines too, so untrusted input), and the local spool `<git-dir>/whoprompted/pending/*.json` and `inflight/<pack>/*.json`.
- Each range may carry `content_hash` = `sha256:<hex>` of its lines joined by `\n`, trailing `\r` removed (ADR 0003, 0005). It is missing when capture could not read the file (ADR 0005). Agent Trace leaves the hash algorithm open, so another tool's hashes may use a different one.
- Following moved lines and crediting human rewrites is #5.

## Decision
- **Read model.** One index per repository, built from the three sources. Records are deduplicated by `id`, and the committed copy wins over a spool copy. The index is in memory and rebuilt from the sources after a debounced file watch event.
- **Verification.** A range is shown only if its `content_hash` starts with `sha256:` and equals the hash of the same 1-based lines in the open `TextDocument` (the buffer, not the disk). A range with no hash, an unknown algorithm or a mismatch shows nothing.
- **Precedence.** For a line, the newest (by `timestamp`) verified range wins. It is shown only if its contributor `type` is `ai`, so a later human record (#5) can hide an older agent one.
- **Hover rendering.** Record text is untrusted and always escaped.
  - The only command link is "Copy session ID" (#3 AC13), one fixed command id, enabled on that hover's `MarkdownString` alone with `isTrusted: { enabledCommands: [id] }`. No HTML.
  - The full session ID is its only argument, URI-encoded JSON. The link is omitted unless the ID matches `^[A-Za-z0-9._:-]{1,128}$`, and the handler checks it again before `env.clipboard.writeText`.
- **Model of spool records.** Looked up only when a hover opens, with ADR 0004's transcript lookup. That lookup is shared with the share step, and its cache is keyed by transcript path and mtime. The annotation never needs the model.

## Alternatives considered
- **Show ranges with no hash as unverified.** Gets more coverage for unreadable-file edits and other tools, but it can name the wrong author after any edit.
- **Verify against the file on disk.** Shows attribution for lines the user already changed in an unsaved buffer.
- **Resolve spool models while indexing.** That re-reads multi-MB transcripts on every edit, and a lagging transcript leaves the model unknown until the next edit.

## Consequences
- Attribution is never shown for content it does not describe. ADR 0008 (#5) adds per-line matching for records that carry `line_hashes`.
- Any edit inside a range hides the whole range, for records without `line_hashes` (ADR 0008 narrows this to the changed lines).
- Records without a sha256 hash (unreadable files, other producers) are invisible. #6 must write sha256 hashes in the same format.
- Watch: hashing cost per hover in large files (cache per document version), and the number of pack files at startup.

## Confirmation
Accepted by the human at G2 on 2026-12-10.

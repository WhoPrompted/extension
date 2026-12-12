# 0026. Reload only what changed, swap the index whole, and read transcripts in the background

- Status: accepted
- Date: 2026-12-12
- Issue: #55

## Context
- Every watcher event re-reads and re-parses every committed pack and the whole spool (`Repo.load` in `store.ts`): about 0.9 s at 5,000 packs. A captured edit only changes the spool.
- The hover reads a spool record's whole transcript synchronously to find its model (ADR 0004): about 260 ms for 100 MB, again whenever the transcript's mtime changes, which happens on every turn of a live session.
- ADR 0021 (#32) caps each pack (16 MB, regular file) and each file's ranges (newest first, by record time, stable sort), and left a total cap to this issue.
- Owner, 2026-12-12: no total cap per repository (memory is unbounded and listed as a known limit), no pack compaction (ADR 0003 stands), and the hover shows "model unknown" while a transcript is read.

## Decision
1. **Sources are cached by identity.** A source is one pack or one spool file. Its parsed records are kept with its `stat` (size, mtime). A reload lists the folders, stats each name (the same `stat` ADR 0021 uses for the pack cap), and reads and parses only the sources that are new or whose size or mtime changed. Removed sources are dropped.
2. **Two layers, rebuilt separately.** The committed layer (`Map<file, Entry[]>`, ids deduplicated with the first pack by name winning, ADR 0021's per-file caps applied) is rebuilt from cached records only when the pack folder changed. The view is the committed layer plus the spool's records whose id is not committed, rebuilt only for the files whose spool records changed, then capped again. The caps keep a prefix of a newest-first stable order, so capping the layer and then the view gives the same result as capping everything at once. A file whose entries changed gets a new array (the matcher's caches are keyed by array identity); an unchanged file keeps its array.
3. **The index is swapped whole.** A reload builds a new map beside the current one and replaces it in one assignment, as today. Loading and rebuilding yield between sources (`setImmediate`), so no single task exceeds 100 ms. The old index serves until the swap. A partial index is never shown, because a record loaded later can be newer and change a line's answer (ADR 0006 precedence).
4. **Transcripts are read in the background, incrementally.** For the extension, the model of a `tool_use` id comes from a per-path map that only grows. A hover looks the id up. On a miss it starts one asynchronous read from the last complete line already read, in slices, and shows "model unknown"; the next hover shows the model. A file that shrank or was replaced is read again from the start. Cache entries for transcripts no spool record names are dropped on spool reload. The share step (a short-lived process) keeps today's synchronous read.
5. **Idle repositories are released.** A repository with no workspace folder at or under its root and no open document in it disposes its watchers and index. Opening one of its files loads it again (point 3).

## Alternatives considered
- **Incremental per-file rebuild on pack changes:** cost in proportion to packs added, but it needs file-to-pack and id-owner bookkeeping to keep dedup and caps exact. Pulls are rare and the cached rebuild does no I/O or parsing, so it is not worth the code now.
- **Showing records as each pack loads:** a later, newer pack can change a line's answer, so a partial index could briefly show a wrong agent.
- **A worker thread for loading or transcripts:** parsed records would have to be copied back to the extension host, and it adds a second bundle entry. Yielding meets the budgets.
- **A total cap per repository:** declined by the owner. Pack names and times are untrusted, so any order for what to drop lets one crafted commit push out genuine history (ADR 0021).
- **Pack compaction:** contradicts ADR 0003 (write-once packs). Declined by the owner.

## Consequences
- A captured edit costs a folder listing, stats and the changed spool files, independent of committed history. A pull still rebuilds the committed layer from memory, in slices.
- Memory grows with all history ever loaded in the window, plus the uncapped cached records behind each layer. Listed as a known limit.
- Change detection trusts size and mtime. A pack rewritten in place with the same size within the same mtime tick is missed until the next change or reload. Packs are write-once, so this is accepted.
- Amends ADR 0004 (the hover's model can show "model unknown" on a first hover) and ADR 0006 (how the read model is kept fresh). Keeps ADR 0021's bounds and results.

## Confirmation
Proposed in the architect review of #55. Accepted when the human approved the plan at G2 (`/approve 55`), 2026-12-12.

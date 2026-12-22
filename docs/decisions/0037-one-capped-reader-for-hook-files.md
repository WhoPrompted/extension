# 0037. Setup, status and detection read hook and settings files through one capped reader that accepts only regular files

- Status: accepted
- Date: 2026-12-20
- Issue: #149

## Context
- Start-up, status, setup and Remove read agent settings files, loaders, `pre-commit`, `.gitignore`, `.gitattributes`, `info/exclude` and the clone's git config with `read` and `readBytes` (`src/extension/setup.ts`). Neither checks the kind of file or its size.
- A repository can commit such a file as a symlink to a device or FIFO. On macOS and Linux the read never ends: memory passed 1.5 GB in under a second (1.2 security review). A FIFO also blocks `open` itself, which holds one of libuv's four threadpool threads forever.
- The hook side already has this rule: a regular file of at most 4 MB before any read (`isRegular` and `safePath` users, #89, #119). The store skips packs over 16 MB or not regular (ADR 0021).
- The user's own files (user-level agent settings) may be links on purpose (dotfile managers). Links to regular files must keep working. The maintainer confirmed on #149 that the rule covers those files too.
- Setup reads "absent" (`undefined`) as "create this file". A refused file reported as absent would plan a create, and the write would follow the link.

## Decision
1. `read` and `readBytes` in `setup.ts` become the one reader for every file in that scope. Each `stat`s the path, following links. A missing file returns `undefined` as before. A path that is not a regular file, or is larger than 4 MB, is refused. Otherwise the reader opens the file (`O_NONBLOCK` where the system has it), checks the open handle with `fstat` again, and reads at most 4 MB + 1 byte. More than 4 MB is refused.
2. A refusal is thrown as its own error type, never returned as `undefined`. Detection and status treat it as an unreadable file (not installed). Setup and Remove treat it like a file that is not UTF-8 text: a manual step that says why, and no write to that file.
3. On Windows, `readHook` keeps running `linkedOnWindows` before any `stat` (a stat of a network path already leaks credentials).

## Alternatives considered
- Check `stat().isFile()` and size only, then `readFile`: a FIFO swapped in between the check and the read blocks `open`, and a regular file that grows or lies about its size (procfs) can still be read without limit.
- Guard only `readHook` and the two `pre-commit` reads named in the finding: setup and Remove read the same files through `read` and `readBytes`, so each new caller would need to remember the check.
- Return `undefined` on refusal: setup would plan to create the file and the write would follow the link.
- `O_NOFOLLOW`: breaks dotfile-manager links, which must keep working.

## Consequences
- Every current and future caller of `read` and `readBytes` gets the rule with no extra code. A WhoPrompted file over 4 MB (none today; the largest, `plugin.cjs`, is about 30 KB) would be refused. Raise the cap here if that changes.
- Each catch that handles `NotUtf8` must also handle the refusal. A missed site turns into an error message, not a hang.
- Reads outside this scope (the store's packs, transcripts, session logs) keep their own limits.

## Confirmation
Pending: confirmed when the human approves the plan on #149 (`/approve 149`).

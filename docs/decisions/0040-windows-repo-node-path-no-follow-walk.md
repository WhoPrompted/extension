# 0040. On Windows, a Node path from a repository hook entry is judged by a walk that never follows a link inside the repository

- Status: accepted
- Date: 2026-12-20
- Issue: #150

## Context
- Status, setup and the gone-Node repair check a Node path read from hook entries (`broken`, `nodeGone` in `src/extension/setup.ts`; `mayRun` in `src/extension/onboarding.ts`). For a repository entry (`.claude/settings.local.json`, `.codex/hooks.json`) the repository chooses that path.
- On Windows, opening any path that passes through a committed link to `\\host\share` sends the user's credentials to that host. `access`, `stat` and `realpath` of the path all open it. `local()` refuses only a path that is itself UNC or device.
- ADR 0018 decides "inside" by `realpath` plus `stat` of the path and each folder above it. On Windows that check is itself the access we must avoid.
- `behindSymlink` (the issue's suggestion) refuses any link above the path. nvm-windows (`C:\Program Files\nodejs`) and Scoop (`...\current`) install Node behind links the user made, so it would break normal installs.
- A Windows folder has several spellings: letter case, 8.3 short names (`CLONE~1`), a `subst` drive, a junction or link the user made that points into the clone. Text comparison misses all of them.
- The test suite fakes `process.platform` as `win32` on a POSIX host, so 8.3 names, junctions and `subst` cannot be tested before #127.

## Decision
On Windows, before any check of a Node path read from a repository entry, a synchronous walk decides whether the path leads into the repository. It walks the resolved path from the drive root one component at a time. It only `lstat`s a component and `readlink`s a link, and it continues inside the link's target. It stops as soon as a component is the repository root, by text (case-insensitive) or by the device and inode of the root's `stat`, so nothing inside the repository is ever touched. A path that reaches the root, or that is not a plain absolute drive path, is never accessed: status shows "check by hand" with the reason, and setup gives a manual step. So does a walk error other than "does not exist", too many links (40), or a link with a UNC or device target before the root. Any other path keeps today's checks. User-level entries and other systems keep today's rules.

## Alternatives considered
- `behindSymlink` on the Node path: it breaks nvm-windows and Scoop (#150 AC4).
- `escapesRepo` or ADR 0018 identity on the path: both `realpath` or `stat` the full path, so they follow the committed link.
- Text check only: misses 8.3 names, `subst` and the user's own junctions into the clone.
- An async walk with `nodeGone` made async: it changes the `staleHook` filters in two agents for no gain. A few `lstat` calls are as cheap as the `accessSync` already there.

## Consequences
- Amends ADR 0018 for this one path source on Windows: identity is compared walking down with `lstat`, never up with `stat`.
- A repository entry whose Node really lives inside the clone (a portable Node in `tools/`) shows "check by hand". That is accepted: the maintainer chose this state (#150).
- Cost: one `lstat` per path component above the repository, plus one `readlink` per link, each time status or setup runs. Start-up adds nothing.
- The walk and the later `access` must use the same resolved string, so Node's own path handling (namespacing, trailing dots) applies to both.
- Must watch: the Windows-only parts (8.3, junctions, `subst`, inode 0 on FAT or exFAT falling back to text) stay unconfirmed until #127.

## Confirmation
Proposed in the architect review of #150; accepted by the human at G2, 2026-12-20.

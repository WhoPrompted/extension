# 0018. A check that acts only on a path outside some folders compares folders by identity, not by path text

- Status: accepted
- Date: 2026-12-12
- Issue: #33

## Context
- Manage agent hooks runs `<node> --version` for a Node path read from hook commands. A repository can commit one of them (`<repo>/.claude/settings.local.json`). The documented rule is that the path runs only when it is absolute and lies outside every workspace folder and the repository (`mayRun`, `src/extension/onboarding.ts`). Today `path.relative` decides this over JavaScript `realpathSync`, which resolves symlinks but keeps the spelling it was given.
- On macOS one folder has several spellings that the file system accepts and that text treats as different. Checked on macOS 27.2, APFS, Node 26.13 (2026-12-12), for a file inside a folder. Today each of these is judged outside: other letter case, the other Unicode form of an accented name, the `/System/Volumes/Data` firmlink prefix, and the volfs form `/.vol/<device>/<inode>/...`. The last one includes `/.vol/<device>/2/<path>`, which an outsider can predict apart from the device number.
- `realpathSync.native` returns the on-disk case and Unicode form, but leaves `/System/Volumes/Data/...` and `/.vol/...` as given.
- `stat` reports the same device and inode for a folder whatever its spelling. Some macOS folders report inodes above 2^53 (`/System/Volumes/Data`: 1152921500311879682), which a JavaScript number rounds.
- Text containment after symlink resolution never wrongly says "inside". It can only wrongly say "outside". That error matters only where "outside" permits an action.

## Decision
A check that permits an action only for a path outside some folders (today only `mayRun`) resolves the path as it does now. The path counts as inside if the path itself, or any folder above it, has the device and inode of one of those folders (`statSync(p, { bigint: true })`). The existing text comparison stays as a second test, for a folder that cannot be stat'ed. Checks where a wrong "outside" only refuses an action keep text comparison. These are the repository-file symlink checks in `install.ts` and uninstall's editor folders.

## Alternatives considered
- `realpathSync.native`, the fix proposed in #33: a one-word change that stops letter case and Unicode form, but not `/System/Volumes/Data` or `/.vol`.
- `realpathSync.native` plus stripping a `/System/Volumes/Data` prefix: macOS string rules that must follow Apple's firmlink list, and it still misses `/.vol`.
- Lower-casing and normalising both sides: wrong on case-sensitive volumes, and it still misses the aliases.

## Consequences
- Any spelling that reaches the file through the folder counts as inside, whatever the OS. That includes Linux case-folding folders (ext4 casefold, a Windows drive under WSL). This is not verified on Linux, because #33 is macOS-only by the owner's decision of 2026-12-12.
- Limit: a `/.vol/<device>/<inode>` path can name a folder below the clone's top folder by its own inode and skip the top folder. That inode exists only after the clone, so a committed file cannot name it. `docs/security.md` lists this as a residual risk.
- A file system with unstable or reused inode numbers (some network or FUSE mounts) falls back to today's text check. A false match only skips the version check.
- Cost: one `stat` per folder each time the status view opens, plus one per folder above each Node path checked.
- A later check of the same kind (it acts on "outside") follows this rule.

## Confirmation
Proposed in the architect review of #33. Accepted when the human approved the plan at G2 (`/approve 33`), 2026-12-12.

// Shared by capture and the extension: find the repository a file lives in.
import { lstatSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// Nearest enclosing repo: returns its root and git dir. `.git` is a file in worktrees and submodules.
export function findRepo(file: string): { root: string; gitDir: string } | undefined {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    try {
      const dot = join(dir, '.git');
      if (statSync(dot).isDirectory()) return { root: dir, gitDir: dot };
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'));
      // A committed `.git` file can point at \\host\share: no repo then, so nothing (hook, hover store, setup) stats it and leaks NTLM credentials.
      if (m) return /^[\\/]{2}/.test(resolve(dir, m[1].trim())) ? undefined : { root: dir, gitDir: resolve(dir, m[1].trim()) };
    } catch {
      // no .git here, keep climbing
    }
    if (dirname(dir) === dir) return undefined;
  }
}

// A path an agent's event names is model-supplied. Before any filesystem call that follows it: not a UNC or device path (\\host\share, //host, \\?\, \\.\:
// on Windows opening one can reach the network), inside one of `roots` (an absolute path, compared as resolved), and no component below that
// root a symlink (a committed link could lead outside the project or to a share). lstat, never stat or realpath, which follow the link.
// Like behindSymlink in extension/setup.ts, which is async and not importable here; a component that does not exist yet ends the walk.
export function safePath(p: string, roots: string[]): boolean {
  if (/^[\\/]{2}/.test(p)) return false;
  return roots.some((r) => {
    const rel = relative(r, p);
    if (rel === '' || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return false;
    let cur = r;
    for (const part of rel.split(sep)) {
      cur = join(cur, part);
      try {
        if (lstatSync(cur).isSymbolicLink()) return false;
      } catch (e: any) {
        return e?.code === 'ENOENT'; // not there yet (a created file); any other failure to look counts as a symlink
      }
    }
    return true;
  });
}

// The roots a hook part passes to `safePath` for an event's `cwd`: the folder itself and the repository it sits in.
export const projectRoots = (cwd: string): string[] => [resolve(cwd), findRepo(join(cwd, 'x'))?.root].filter((r): r is string => !!r);

// Only a regular file is read: a FIFO would block the hook and a device file could exhaust its memory.
export function isRegular(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

// Not read above this size: the edit is then not recorded (a missing record, never a wrong one). Shared by opencode and pi (snapshots), Codex and Copilot (after the edit); never Claude Code.
export const MAX_BYTES = 4_000_000;

// A file over MAX_BYTES. A file that cannot be stat'ed counts as not too big, so a missing file behaves as before. Call it only after `safePath`.
export function tooBig(p: string): boolean {
  try {
    return statSync(p).size > MAX_BYTES;
  } catch {
    return false;
  }
}

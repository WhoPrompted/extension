// Shared by capture and the extension: find the repository a file lives in.
import { readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// Nearest enclosing repo: returns its root and git dir. `.git` is a file in worktrees and submodules.
export function findRepo(file: string): { root: string; gitDir: string } | undefined {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    try {
      const dot = join(dir, '.git');
      if (statSync(dot).isDirectory()) return { root: dir, gitDir: dot };
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'));
      if (m) return { root: dir, gitDir: resolve(dir, m[1].trim()) };
    } catch {
      // no .git here, keep climbing
    }
    if (dirname(dir) === dir) return undefined;
  }
}

// A path an agent's event names is model-supplied. Before any filesystem call on it: not a UNC or device path (\\host\share, //host, \\?\, \\.\:
// on Windows opening one can reach the network) and inside one of `roots` (an absolute path, compared as resolved).
export function safePath(p: string, roots: string[]): boolean {
  if (/^[\\/]{2}/.test(p)) return false;
  return roots.some((r) => {
    const rel = relative(r, p);
    return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
  });
}

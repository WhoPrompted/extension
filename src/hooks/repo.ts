// Shared by capture and the extension: find the repository a file lives in.
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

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

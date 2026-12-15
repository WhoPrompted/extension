// Finds a Node.js 18+ for the hooks (ADR 0007, decision 8). The editor's PATH is often shorter than the shell's
// (VS Code started from the Dock), so the usual install folders are searched too. Runs one local process: `node --version`.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

export const MIN_NODE = 18; // the hook's build target (scripts/build.mjs)
export interface NodeInfo {
  path: string;
  version: string;
}

const win = process.platform === 'win32';
const num = (v: string) =>
  v
    .replace(/^v/, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
export const newestFirst = (a: string, b: string) => {
  const x = num(a);
  const y = num(b);
  return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
};

// <base>/<version>/<suffix> for every version folder, newest first (nvm, fnm).
function versioned(base: string, suffix: string): string[] {
  try {
    return readdirSync(base)
      .sort(newestFirst)
      .map((v) => join(base, v, suffix));
  } catch {
    return [];
  }
}

export function searchDirs(): string[] {
  const home = homedir();
  const env = process.env;
  // fnm's per-shell folders (fnm_multishells) are temporary: a hook pointing into one would go stale.
  const dirs = (env.PATH ?? '').split(delimiter).filter((d) => !(win && /fnm_multishells/i.test(d)));
  if (win) {
    dirs.push(join(env.ProgramFiles ?? 'C:\\Program Files', 'nodejs'), join(env.LOCALAPPDATA ?? '', 'Volta', 'bin'), join(home, 'scoop', 'apps', 'nodejs', 'current'));
    for (const fnm of [env.FNM_DIR, env.APPDATA && join(env.APPDATA, 'fnm')]) {
      if (fnm) dirs.push(...versioned(join(fnm, 'node-versions'), 'installation')); // node.exe sits at the installation root on Windows
    }
  } else {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', join(home, '.local', 'bin'), join(home, '.volta', 'bin'));
    dirs.push(...versioned(join(env.NVM_DIR ?? join(home, '.nvm'), 'versions', 'node'), 'bin'));
    for (const fnm of [env.FNM_DIR, join(home, '.local', 'share', 'fnm'), join(home, 'Library', 'Application Support', 'fnm')]) {
      if (fnm) dirs.push(...versioned(join(fnm, 'node-versions'), join('installation', 'bin')));
    }
  }
  return [...new Set(dirs.filter((d) => d && isAbsolute(d)))];
}

// Absolute path of a program in the search folders, if any.
export function find(name: string): string | undefined {
  for (const d of searchDirs()) {
    for (const ext of win ? ['.exe', '.cmd'] : ['']) {
      const p = join(d, name + ext);
      if (existsSync(p)) return p;
    }
  }
}

export const versionOf = (path: string) =>
  new Promise<string | undefined>((resolve) => {
    try {
      execFile(path, ['--version'], { timeout: 5000, windowsHide: true }, (err, out) => resolve(err ? undefined : out.trim()));
    } catch {
      resolve(undefined); // Windows: Node throws EINVAL at once for a .cmd or .bat without a shell, instead of passing it to the callback
    }
  });

export async function findNode(): Promise<NodeInfo | undefined> {
  const seen = new Set<string>();
  for (const d of searchDirs()) {
    const path = join(d, win ? 'node.exe' : 'node');
    if (seen.has(path) || !existsSync(path)) continue;
    seen.add(path);
    const version = await versionOf(path);
    if (version && /^v\d+\./.test(version) && num(version)[0] >= MIN_NODE) return { path, version };
  }
}

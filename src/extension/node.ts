// Finds a Node.js 18+ for the hooks (ADR 0007, decision 8). The editor's PATH is often shorter than the shell's
// (VS Code started from the Dock), so the usual install folders are searched too. Runs one local process: `node --version`.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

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
// True if version `v` is at least `min` (both "22.19.0" or "v22.19", missing parts count as 0).
const atLeast = (v: string, min: string) => {
  const a = num(v);
  const b = num(min);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
};
// A UNC or device path (`\\host\share`, `//host`, `\\?\`) is never returned: a repository file could name one, and even a stat of it on
// Windows opens an SMB connection that sends the user's NTLM credentials.
export const local = (p: string | undefined) => (p && !/^[\\/]{2}/.test(p) ? p : undefined);
// A relative() result that leaves its base. Not startsWith('..'): a folder named `..x` is still inside.
export const outside = (rel: string) => rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel);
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

export function searchDirs(tools = false): string[] {
  // tools: also the folders only an agent's own tool is looked for in (Windows `.local\bin`, not for Node or git)
  const home = homedir();
  const env = process.env;
  // fnm's per-shell folders (fnm_multishells) are temporary: a hook pointing into one would go stale.
  const dirs = (env.PATH ?? '').split(delimiter).filter((d) => !(win && /fnm_multishells/i.test(d)));
  if (win) {
    dirs.push(join(env.ProgramFiles ?? 'C:\\Program Files', 'nodejs'), join(env.LOCALAPPDATA ?? '', 'Volta', 'bin'), join(home, 'scoop', 'apps', 'nodejs', 'current'));
    if (tools) dirs.push(join(home, '.local', 'bin')); // where Claude Code's installer puts claude.exe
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
export function find(name: string, tools = false): string | undefined {
  for (const d of searchDirs(tools)) {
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

export async function findNode(min = String(MIN_NODE)): Promise<NodeInfo | undefined> {
  const seen = new Set<string>();
  for (const d of searchDirs()) {
    const path = join(d, win ? 'node.exe' : 'node');
    if (seen.has(path) || !existsSync(path)) continue;
    seen.add(path);
    const version = await versionOf(path);
    if (version && /^v\d+\./.test(version) && atLeast(version, min)) return { path, version };
  }
}

// What starts an agent's command-line tool without a shell (ADR 0035): the program, the arguments before the agent's own, and any
// environment to add. Never a .cmd or .bat, and never a program found in the current folder or the repository (the search folders are absolute).
export interface Launch {
  program: string;
  args: string[];
  env?: Record<string, string>;
}

// Windows: the program an npm `.cmd` shim stands for, read from the agent's fixed package (`bin`), never from the shim's text. It must stay
// inside the package after links are resolved. An .exe runs directly; a script runs with a node.exe that meets the package's `engines`.
async function fromShim(shim: string, name: string, pkg: string): Promise<Launch | undefined> {
  try {
    const pkgDir = join(dirname(shim), 'node_modules', ...pkg.split('/'));
    if (!local(pkgDir)) return;
    const root = await realpath(pkgDir);
    if (!local(root)) return; // a link to a network path: nothing is read from it
    const meta = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    const bin = typeof meta.bin === 'string' ? meta.bin : meta.bin?.[name];
    if (typeof bin !== 'string' || !local(resolve(root, bin))) return;
    const target = await realpath(resolve(root, bin));
    if (outside(relative(root, target))) return;
    if (/\.exe$/i.test(target)) return { program: target, args: [] };
    if (!/\.[cm]?js$/i.test(target)) return;
    const min = typeof meta.engines?.node === 'string' ? />=\s*v?(\d+(?:\.\d+){0,2})/.exec(meta.engines.node)?.[1] : undefined;
    const node = await findNode(min);
    return node && { program: node.path, args: [target] };
  } catch {
    return;
  }
}

export async function launchOf(name: string, pkg: string): Promise<Launch | undefined> {
  if (win) {
    for (const d of searchDirs(true)) {
      if (!local(d)) continue;
      const exe = join(d, name + '.exe');
      if (existsSync(exe)) return { program: exe, args: [] };
      const shim = join(d, name + '.cmd');
      if (existsSync(shim)) return fromShim(shim, name, pkg); // the first hit is what the user's shell would run
    }
    return;
  }
  const program = find(name, true);
  if (!program) return;
  // A script may start with `#!/usr/bin/env node`: if its folder is not on the editor's PATH (nvm), the terminal could not find Node.
  const path = process.env.PATH ?? '';
  const dir = dirname(program);
  return { program, args: [], env: path.split(delimiter).includes(dir) ? undefined : { PATH: path ? dir + delimiter + path : dir } };
}

// Runs a Launch with extra arguments and no shell; the answer is the exit code (-1: could not run or timed out) and the output text.
export const runTool = (l: Launch, args: string[], cwd: string, timeout: number) =>
  new Promise<{ code: number; out: string }>((done) => {
    try {
      execFile(l.program, [...l.args, ...args], { cwd, env: l.env && { ...process.env, ...l.env }, timeout, windowsHide: true }, (err: any, stdout, stderr) =>
        done({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: stdout + stderr }),
      );
    } catch {
      done({ code: -1, out: '' });
    }
  });

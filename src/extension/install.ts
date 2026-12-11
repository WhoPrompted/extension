// Planning and safe writing of the hook setup (ADR 0007). No vscode import: plain Node, so the UI layer stays thin.
// Plan = what would change (shown to the user first) + manual steps for what we refuse to touch. Nothing here writes until applyChanges.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, constants, existsSync } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, sep } from 'node:path';
import { MIN_NODE, versionOf } from './node';

export const HOOK_HOME = join(homedir(), '.whoprompted');
export const BACKUPS = join(HOOK_HOME, 'backups');
export const EDITORS = join(HOOK_HOME, 'editors.json'); // extensions folders of the editors that have run WhoPrompted (ADR 0011)
const MARK = '.whoprompted/'; // an agent hook entry is ours if its command contains this
const BEGIN = '# >>> whoprompted';
const END = '# <<< whoprompted';
const IGNORE = '/.agent-trace/';
const ATTR = '.agent-trace/** -diff linguist-generated=true';
const LOCAL_SETTINGS = '.claude/settings.local.json';
const win = process.platform === 'win32';

export interface Change {
  label: string;
  file: string;
  before: string | undefined; // undefined: the file will be created
  after: string;
  mode?: number; // for a new file
  commit?: boolean; // a committed file: the user will commit this change
  noLinks?: boolean; // checked again before writing that neither the file nor a folder above it is a symlink (restore)
  root?: string; // a file inside a repository: checked again before writing that it is not, or behind, a symlink
  run?: () => Promise<void>; // custom write (git config); the default writes `after` to `file`
}
export interface Plan {
  changes: Change[];
  manual: string[]; // markdown sections for what we did not or could not automate
}
export interface Repo {
  root: string;
  commonDir: string;
}
export type Scope = 'user' | 'repo';

const read = (f: string) =>
  readFile(f, 'utf8').catch((e) => {
    if (e?.code === 'ENOENT') return undefined;
    throw e;
  });
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const addLine = (text: string | undefined, line: string) => (text ?? '') + (text && !text.endsWith('\n') ? '\n' : '') + line + '\n';
const hasLine = (text: string | undefined, line: string) => !!text && text.split(/\r?\n/).some((l) => l.trim() === line);

async function git(cwd: string, ...args: string[]): Promise<{ ok: boolean; out: string }> {
  // Windows can resolve `git` from the cwd, i.e. run a git.exe shipped in a cloned repo. Windows setup is manual (#7), so git never runs there.
  if (win) return { ok: false, out: '' };
  return new Promise((resolve) => execFile('git', args, { cwd, encoding: 'utf8', timeout: 10_000, windowsHide: true }, (err, out) => resolve({ ok: !err, out: out.trim() })));
}
const gitPath = async (root: string, p: string) => (await git(root, 'rev-parse', '--path-format=absolute', '--git-path', p)).out;

export async function repoInfo(root: string): Promise<Repo | undefined> {
  const r = await git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  return r.ok ? { root, commonDir: r.out } : undefined;
}

// A cloned repo can commit .gitignore, .gitattributes or .claude/ as a symlink to a file outside it. True if `file`, or any folder
// between `root` and it, is a symlink, or it resolves outside the repository. User-scope files are exempt (dotfile managers symlink them on purpose).
async function escapesRepo(root: string, file: string): Promise<boolean> {
  let cur = root;
  for (const part of relative(root, file).split(sep)) {
    cur = join(cur, part);
    try {
      if ((await lstat(cur)).isSymbolicLink()) return true;
    } catch (e: any) {
      if (e?.code === 'ENOENT') return false; // the rest does not exist yet and will be created as real folders
      throw e;
    }
  }
  return outside(relative(await realpath(root), await realpath(file)));
}
// A relative() result that leaves its base. Not startsWith('..'): a folder named `..x` is still inside.
export const outside = (rel: string) => rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel);
// True if `file`, or a folder above it, is a symlink. Folders from the home folder down (or from the root, for a file outside home): the
// system's own links above that (/var, /home) are not ours to judge. A failure to look counts as a symlink.
export async function behindSymlink(file: string): Promise<boolean> {
  const start = outside(relative(homedir(), file)) ? parse(file).root : homedir();
  let cur = start;
  for (const part of relative(start, file).split(sep)) {
    cur = join(cur, part);
    try {
      if ((await lstat(cur)).isSymbolicLink()) return true;
    } catch (e: any) {
      return e?.code !== 'ENOENT';
    }
  }
  return false;
}
const symlinkWhy = 'it, or a folder above it, is a symlink or leads outside the repository';

// ---- the stable hook copy (decision 1) ----

const cmpVersion = (a: string, b: string) => {
  const x = a.split('.').map((n) => parseInt(n, 10) || 0);
  const y = b.split('.').map((n) => parseInt(n, 10) || 0);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

// hook.js is CommonJS. A parent folder's package.json with "type": "module" (often ~/package.json) would make Node load it as ESM and fail (#48);
// this file, next to the bundle, says what it is. The bundle keeps its name: its path is already written into users' settings and git hooks.
const HOOK_PACKAGE = '{"type":"commonjs"}\n';
export const HOOK_PACKAGE_FILE = join(HOOK_HOME, 'package.json');

export async function syncHook(extensionPath: string, version: string): Promise<void> {
  const src = await readFile(join(extensionPath, 'dist', 'hook.js'), 'utf8');
  const dest = join(HOOK_HOME, 'hook.js');
  const verFile = join(HOOK_HOME, 'version');
  const [cur, curVer, pkg] = await Promise.all([read(dest), read(verFile), read(HOOK_PACKAGE_FILE)]);
  if (curVer && cmpVersion(curVer.trim(), version) > 0) return; // another editor has a newer extension: never downgrade
  if (cur === src && curVer?.trim() === version && pkg === HOOK_PACKAGE) return;
  await mkdir(HOOK_HOME, { recursive: true, mode: 0o700 });
  if (pkg !== HOOK_PACKAGE) await writeAtomic(HOOK_PACKAGE_FILE, HOOK_PACKAGE); // before hook.js: never a moment where the new bundle has no marker
  if (cur !== src) await writeAtomic(dest, src);
  await writeAtomic(verFile, version + '\n');
}

// ADR 0011: remember this editor's extensions folder, so the uninstall script can tell whether another editor still has WhoPrompted.
// Two editors starting at once can overwrite each other's write, so each round re-reads and merges until our folder is really in the file.
export async function recordEditor(extensionPath: string): Promise<void> {
  const folder = dirname(extensionPath);
  for (let i = 0; i < 5; i++) {
    let list: unknown;
    try {
      list = JSON.parse((await read(EDITORS)) ?? '[]');
    } catch {
      list = [];
    }
    const folders = Array.isArray(list) ? list.filter((f): f is string => typeof f === 'string') : [];
    if (folders.includes(folder)) return;
    await mkdir(HOOK_HOME, { recursive: true, mode: 0o700 });
    await writeAtomic(EDITORS, JSON.stringify([...folders, folder], null, 2) + '\n', 0o600);
  }
}

// ---- hook lines and entries ----

const safeNode = (p: string) => !/["$`\\\n]/.test(p); // the path goes inside double quotes in a shell line

// ADR 0007 decision 2: no Node or no hook means no capture, never an error for the agent or a blocked commit.
export function hookLine(node: string, share: boolean, hook = '$HOME/.whoprompted/hook.js'): string {
  return `[ -f "${hook}" ] && [ -x "${node}" ] && "${node}" "${hook}"${share ? ' share' : ''} || true`;
}
const entry = (command: string) => ({ matcher: 'Edit|Write', hooks: [{ type: 'command', command }] });
const hasOurs = (e: any) => Array.isArray(e?.hooks) && e.hooks.some((h: any) => typeof h?.command === 'string' && h.command.includes(MARK));

// True if this Claude Code settings text already holds a WhoPrompted hook entry.
export function claudeHasHook(text: string | undefined): boolean {
  try {
    const list = JSON.parse(text ?? '').hooks?.PostToolUse;
    return Array.isArray(list) && list.some(hasOurs);
  } catch {
    return false;
  }
}
// Claude Code's config folder: $CLAUDE_CONFIG_DIR when absolute (a relative one would resolve against the cwd), else ~/.claude. One rule for setup,
// status, remove and Open session; read on every call, so a change in the environment is honoured.
export function claudeDir(): string {
  const env = process.env.CLAUDE_CONFIG_DIR;
  return env && isAbsolute(env) ? env : join(homedir(), '.claude');
}
export const claudeFiles = (repo?: Repo) => [join(claudeDir(), 'settings.json'), ...(repo ? [join(repo.root, LOCAL_SETTINGS)] : [])];

// The Node a WhoPrompted hook command points to, if the shell guard names one and that file is no longer executable (#47).
function nodeGone(command: string): boolean {
  if (win) return false;
  const node = /\[ -x "([^"]+)" \]/.exec(command)?.[1];
  if (!node) return false;
  try {
    accessSync(node, constants.X_OK);
    return false;
  } catch {
    return true;
  }
}
const staleHook = (h: any) => typeof h?.command === 'string' && h.command.includes(MARK) && nodeGone(h.command);

// ---- manual steps ----

const fence = (lang: string, body: string) => '```' + lang + '\n' + body + '\n```';
const claudeManual = (file: string, why: string, command: string) =>
  `### Claude Code hook\n\nNot changed automatically (${why}).\n\nAdd this to \`${file}\`, merging with any existing \`hooks\` entry:\n\n` +
  fence('json', JSON.stringify({ hooks: { PostToolUse: [entry(command)] } }, null, 2));
const gitManual = (why: string, command: string) =>
  `### Git hook (this clone)\n\nNot changed automatically (${why}).\n\nAdd this line to your pre-commit hook, after the commands already there. Keep \`|| true\`; do not use \`exit 0\`:\n\n` +
  fence('sh', command);
const ignoreManual = (root: string) =>
  `### Ignore and attribute lines\n\nAdd to \`${join(root, '.gitignore')}\`:\n\n${fence('', IGNORE)}\n\nAdd to \`${join(root, '.gitattributes')}\`:\n\n${fence('', ATTR)}`;

// Windows (until #7): manual steps only, nothing written. Hooks point at the extension's own copy of hook.js.
export function windowsPlan(node: string, hookPath: string, claude: Scope | undefined, repo: Repo | undefined): Plan {
  const hook = hookPath.replace(/\\/g, '/');
  const line = (share: boolean) => `"${node.replace(/\\/g, '/')}" "${hook}"${share ? ' share' : ''}`;
  const manual = ['> Automatic setup on Windows is not built yet. These steps are manual, and the path to `hook.js` changes when the extension updates.'];
  if (claude) manual.push(claudeManual(claude === 'user' ? claudeFiles()[0] : join(repo?.root ?? '<repo>', LOCAL_SETTINGS), 'Windows', line(false)));
  if (repo) manual.push(gitManual('Windows', `${line(true)} || true`), ignoreManual(repo.root)); // never block a commit
  return { changes: [], manual };
}

// ---- planning ----

export async function planClaude(node: string, scope: Scope, repo?: Repo): Promise<Plan> {
  const plan: Plan = { changes: [], manual: [] };
  const file = scope === 'user' ? claudeFiles()[0] : join(repo!.root, LOCAL_SETTINGS);
  const command = hookLine(node, false);
  const refuse = (why: string) => (plan.manual.push(claudeManual(file, why, command)), plan);
  try {
    if (!safeNode(node)) return refuse('the Node.js path has characters a shell line cannot hold safely');
    let exclude: Change | undefined; // offered only once the settings file itself passes every check below
    if (scope === 'repo') {
      if ((await git(repo!.root, 'ls-files', '--error-unmatch', '--', LOCAL_SETTINGS)).ok) {
        return refuse('git tracks this file, so teammates without WhoPrompted would get the hook');
      }
      if (!(await git(repo!.root, 'check-ignore', '-q', '--', LOCAL_SETTINGS)).ok) {
        const ex = await gitPath(repo!.root, 'info/exclude');
        const exBefore = await read(ex);
        exclude = { label: `Keep ${LOCAL_SETTINGS} out of git (info/exclude, not committed)`, file: ex, before: exBefore, after: addLine(exBefore, '/' + LOCAL_SETTINGS) };
      }
    }
    if (scope === 'repo' && (await escapesRepo(repo!.root, file))) return refuse(symlinkWhy);
    const before = await read(file);
    let data: any = {};
    let indent: string | number = 2;
    if (before?.trim()) {
      try {
        data = JSON.parse(before);
      } catch {
        return refuse('the file is not plain JSON (comments or a syntax error)');
      }
      if (!isObj(data)) return refuse('the file is not a JSON object');
      indent = /^[ \t]+(?=")/m.exec(before)?.[0] ?? 2; // keep the file's own indent
    }
    if (data.hooks == null) data.hooks = {};
    if (!isObj(data.hooks) || (data.hooks.PostToolUse != null && !Array.isArray(data.hooks.PostToolUse))) {
      return refuse('its "hooks" section has an unexpected shape');
    }
    const list: any[] = (data.hooks.PostToolUse ??= []);
    if (exclude) plan.changes.push(exclude);
    if (list.some(hasOurs) && !list.some((e) => hasOurs(e) && e.hooks.some(staleHook))) return plan; // already set up, and its Node still exists
    // Replace our entry whose Node is gone (#47); the user's own hooks, in the same entry or beside it, stay.
    const kept = list.flatMap((e: any) => {
      if (!hasOurs(e)) return [e];
      const hooks = e.hooks.filter((h: any) => !staleHook(h));
      return hooks.length ? [{ ...e, hooks }] : [];
    });
    data.hooks.PostToolUse = kept.some(hasOurs) ? kept : [...kept, entry(command)];
    // A user-scope symlink (dotfile manager) is followed on write; the preview says where it leads.
    const real = scope === 'user' ? await realpath(file).catch(() => file) : file;
    plan.changes.push({
      label: `Claude Code hook in ${file}${real !== file ? ` (symlink to ${real})` : ''}`,
      file,
      before,
      after: JSON.stringify(data, null, indent) + '\n',
      mode: 0o600,
      root: scope === 'repo' ? repo!.root : undefined,
    });
  } catch (e: any) {
    plan.changes = [];
    return refuse(`could not read it: ${e?.message ?? e}`);
  }
  return plan;
}

export async function planSharing(node: string, repo: Repo): Promise<Plan> {
  const plan: Plan = { changes: [], manual: [] };
  const line = hookLine(node, true);
  try {
    for (const [name, text] of [
      ['.gitignore', IGNORE],
      ['.gitattributes', ATTR],
    ]) {
      const file = join(repo.root, name);
      if (await escapesRepo(repo.root, file)) {
        plan.manual.push(`### ${name}\n\nNot changed automatically (${symlinkWhy}).\n\nAdd to \`${file}\` yourself:\n\n${fence('', text)}`);
        continue;
      }
      const before = await read(file);
      if (!hasLine(before, text)) plan.changes.push({ label: `${name}: add ${text}`, file, before, after: addLine(before, text), commit: true, root: repo.root });
    }
    if (!safeNode(node)) {
      plan.manual.push(gitManual('the Node.js path has characters a shell line cannot hold safely', line));
      return plan;
    }
    const script = join(await gitPath(repo.root, 'hooks'), 'pre-commit');
    const existing = await read(script);
    const inCfg = await git(repo.root, 'config', '--local', '--get', 'hook.whoprompted.command');
    const lines = existing?.split('\n') ?? [];
    const b = lines.findIndex((l) => l.trim() === BEGIN);
    const e = lines.findIndex((l, i) => i > b && l.trim() === END);
    if (inCfg.ok || b >= 0) {
      // Already set up. Only a command whose Node is gone is replaced (#47), in the form it is in.
      if (inCfg.ok ? !nodeGone(inCfg.out) : e < 0 || !nodeGone(lines.slice(b, e).join('\n'))) return plan;
    }
    const v = /(\d+)\.(\d+)/.exec((await git(repo.root, '--version')).out);
    if (inCfg.ok || (b < 0 && v && (+v[1] > 2 || (+v[1] === 2 && +v[2] >= 54)))) {
      // Config hook: runs next to husky, lefthook, pre-commit and core.hooksPath without touching them.
      const cfg = await gitPath(repo.root, 'config');
      const before = (await read(cfg)) ?? '';
      const quoted = '"' + line.replace(/[\\"]/g, '\\$&') + '"';
      const section = `[hook "whoprompted"]\n\tcommand = ${quoted}\n\tevent = pre-commit`;
      plan.changes.push({
        label: `Git config: run the share step at commit (this clone only)${inCfg.ok ? ', with the current Node.js' : ''}`,
        file: cfg,
        before,
        // `git config` below replaces the value; this text is the preview, and the new command is the only line that differs.
        after: inCfg.ok ? replaceCommand(before, quoted) : addLine(before, section),
        run: async () => {
          for (const args of [
            ['hook.whoprompted.command', line],
            ['hook.whoprompted.event', 'pre-commit'],
          ]) {
            if (!(await git(repo.root, 'config', '--local', ...args)).ok) throw new Error('git config failed');
          }
        },
      });
    } else if (b >= 0) {
      lines.splice(b, e - b + 1, BEGIN, line, END);
      plan.changes.push({ label: 'Git pre-commit hook (this clone only), with the current Node.js', file: script, before: existing, after: lines.join('\n') });
    } else if (!(await git(repo.root, 'config', '--get', 'core.hooksPath')).ok && existing === undefined) {
      plan.changes.push({ label: 'Git pre-commit hook (this clone only)', file: script, before: undefined, after: `#!/bin/sh\n${BEGIN}\n${line}\n${END}\n`, mode: 0o755 });
    } else {
      plan.manual.push(gitManual('this git is older than 2.54 and the clone already has a hook setup', line));
    }
  } catch (e: any) {
    plan.manual.push(gitManual(`could not inspect the clone: ${e?.message ?? e}`, line), ignoreManual(repo.root));
  }
  return plan;
}

// ---- writing ----

// Temp file in the same folder, then rename: a reader never sees a half-written file. Follows a symlink (dotfile managers).
async function writeAtomic(file: string, data: string, mode = 0o644): Promise<void> {
  const target = await realpath(file).catch(() => file);
  await mkdir(dirname(target), { recursive: true });
  const m = await stat(target).then(
    (s) => s.mode & 0o777,
    () => mode,
  );
  const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, data, { mode: m, flag: 'wx' });
    await chmod(tmp, m); // writeFile's mode is masked by umask
    await rename(tmp, target);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

// Decision 6: copy an existing file to ~/.whoprompted/backups/<utc-time>-<random>-<name> and log it; a created file is logged with no copy.
async function backup(file: string, existed: boolean): Promise<string | undefined> {
  await mkdir(BACKUPS, { recursive: true, mode: 0o700 });
  const indexFile = join(BACKUPS, 'index.json');
  const raw = await read(indexFile);
  const index = raw ? JSON.parse(raw) : []; // a corrupt index throws: this change is skipped rather than made unlogged
  if (!Array.isArray(index)) throw new Error('backup index is not a list');
  const time = new Date().toISOString();
  let copy: string | undefined;
  if (existed) {
    // random part: same-named files (two clones' .git/config) backed up in one millisecond must not collide
    copy = join(BACKUPS, `${time.replace(/[-:.]/g, '')}-${randomBytes(3).toString('hex')}-${basename(file)}`);
    await copyFile(file, copy, constants.COPYFILE_EXCL);
    await chmod(copy, 0o600); // settings can hold tokens
  }
  index.push({ original: file, ...(copy && { backup: copy }), time, created: !existed });
  await writeAtomic(indexFile, JSON.stringify(index, null, 2) + '\n', 0o600);
  return copy;
}

export interface Applied {
  done: Change[];
  failed: { change: Change; error: string }[];
  backups: string[];
}

// One change failing never stops the others, and never leaves its own file half-written.
export async function applyChanges(changes: Change[]): Promise<Applied> {
  const out: Applied = { done: [], failed: [], backups: [] };
  for (const c of changes) {
    try {
      if (c.root && (await escapesRepo(c.root, c.file))) throw new Error(symlinkWhy);
      if (c.noLinks && (await behindSymlink(c.file))) throw new Error('it, or a folder above it, is a symlink');
      const now = await read(c.file);
      if (now !== c.before) throw new Error('it changed since the preview, nothing was written');
      const copy = await backup(c.file, now !== undefined);
      if (copy) out.backups.push(copy);
      await (c.run ? c.run() : writeAtomic(c.file, c.after, c.mode));
      out.done.push(c);
    } catch (e: any) {
      out.failed.push({ change: c, error: e?.message ?? String(e) });
    }
  }
  return out;
}

// ---- status, remove, restore (#13, ADR 0011) ----

export interface BackupEntry {
  original: string;
  backup?: string; // absent: onboarding created the file
  time: string;
  created: boolean;
}
export async function readIndex(): Promise<BackupEntry[]> {
  try {
    const list = JSON.parse((await read(join(BACKUPS, 'index.json'))) ?? '[]');
    return Array.isArray(list) ? list.filter((e) => typeof e?.original === 'string') : [];
  } catch {
    return [];
  }
}

export type Kind = 'claude' | 'script' | 'gitconfig';
export const kindOf = (file: string): Kind | undefined => {
  const b = basename(file);
  return b === 'settings.json' || b === 'settings.local.json' ? 'claude' : b === 'pre-commit' ? 'script' : b === 'config' ? 'gitconfig' : undefined;
};
export const isGitConfig = (file: string) => kindOf(file) === 'gitconfig';

// Each strip returns the text without our part, or undefined if there is none (or the file is not what we expect).
export function stripClaude(text: string): string | undefined {
  try {
    const data = JSON.parse(text);
    const list = data?.hooks?.PostToolUse;
    if (!isObj(data) || !Array.isArray(list) || !list.some(hasOurs)) return;
    const kept = list.flatMap((e: any) => {
      if (!hasOurs(e)) return [e];
      const hooks = e.hooks.filter((h: any) => !(typeof h?.command === 'string' && h.command.includes(MARK)));
      return hooks.length ? [{ ...e, hooks }] : [];
    });
    if (kept.length) data.hooks.PostToolUse = kept;
    else delete data.hooks.PostToolUse;
    if (!Object.keys(data.hooks).length) delete data.hooks;
    const indent = /^[ \t]+(?=")/m.exec(text)?.[0] ?? 2;
    return JSON.stringify(data, null, indent) + '\n';
  } catch {
    return;
  }
}
export function stripBlock(text: string): string | undefined {
  const lines = text.split('\n');
  const b = lines.findIndex((l) => l.trim() === BEGIN);
  const e = lines.findIndex((l, i) => i > b && l.trim() === END);
  if (b < 0 || e < 0) return;
  lines.splice(b, e - b + 1);
  return lines.join('\n');
}
const SECTION = '[hook "whoprompted"]';
// The text of a git config with the `command` line of our section replaced (the preview of what `git config` will write).
function replaceCommand(text: string, quoted: string): string {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.trim() === SECTION);
  for (let j = i + 1; i >= 0 && j < lines.length && !lines[j].trim().startsWith('['); j++) {
    if (/^\s*command\s*=/.test(lines[j])) lines[j] = `\tcommand = ${quoted}`;
  }
  return lines.join('\n');
}
function dropSection(text: string): string | undefined {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.trim() === SECTION);
  if (i < 0) return;
  let j = i + 1;
  while (j < lines.length && !lines[j].trim().startsWith('[')) j++;
  lines.splice(i, j - i);
  return lines.join('\n');
}

// What Remove would change in one file, or undefined if our part is not in it. Shared by the Manage view and the uninstall script.
export async function removeChange(file: string, kind: Kind, root?: string): Promise<Change | undefined> {
  const before = await read(file);
  if (before === undefined) return;
  const after = (kind === 'claude' ? stripClaude : kind === 'script' ? stripBlock : dropSection)(before);
  if (after === undefined || after === before) return;
  const change: Change = { label: `Remove WhoPrompted from ${file}`, file, before, after, root };
  if (kind === 'gitconfig') {
    // git owns this file format: let it remove the section. Home as cwd: no repository is involved with --file.
    change.run = () =>
      new Promise((resolve, reject) =>
        execFile('git', ['config', '--file', file, '--remove-section', 'hook.whoprompted'], { cwd: homedir(), timeout: 2000, windowsHide: true }, (e) => (e ? reject(e) : resolve())),
      );
  } else {
    const empty = kind === 'claude' ? after.trim() === '{}' : after.split('\n').every((l) => !l.trim() || l.startsWith('#!'));
    // Only a file onboarding created (its oldest backup record says so) is deleted; the user's own file is kept even if empty.
    if (empty && (await readIndex()).find((e) => e.original === file)?.created) Object.assign(change, { after: '', run: () => rm(file) });
  }
  return change;
}

export type Item = 'claude-user' | 'claude-repo' | 'git';

export async function planRemove(items: Item[], repo?: Repo): Promise<Plan> {
  const plan: Plan = { changes: [], manual: [] };
  if (win) {
    plan.manual.push(
      '> Automatic removal on Windows is not built yet, and nothing was changed. Delete these by hand:\n\n' +
        `- in \`${claudeFiles()[0].replace(homedir(), '~')}\` or \`<repo>/.claude/settings.local.json\`: the \`PostToolUse\` entry whose command runs WhoPrompted's \`hook.js\`\n` +
        '- in the pre-commit hook of each clone: the line that runs `hook.js share`',
    );
    return plan;
  }
  try {
    for (const item of items) {
      if (item === 'claude-user') {
        const c = await removeChange(claudeFiles()[0], 'claude');
        if (c) plan.changes.push(c);
      } else if (item === 'claude-repo' && repo) {
        const file = join(repo.root, LOCAL_SETTINGS);
        if (await escapesRepo(repo.root, file)) plan.manual.push(`### ${file}\n\nNot changed automatically (${symlinkWhy}). Remove the WhoPrompted hook entry by hand.`);
        else {
          const c = await removeChange(file, 'claude', repo.root);
          if (c) plan.changes.push(c);
        }
      } else if (item === 'git' && repo) {
        for (const [file, kind] of [
          [await gitPath(repo.root, 'config'), 'gitconfig'],
          [join(await gitPath(repo.root, 'hooks'), 'pre-commit'), 'script'],
        ] as const) {
          const c = await removeChange(file, kind);
          if (c) plan.changes.push(c);
        }
      }
    }
  } catch (e: any) {
    plan.changes = [];
    plan.manual.push(`### Remove\n\nCould not inspect the files: ${e?.message ?? e}`);
  }
  return plan;
}

// Put a backed-up file back exactly (or delete a file onboarding created). Undefined if nothing would change.
export async function planRestore(e: BackupEntry): Promise<Change | undefined> {
  if (await behindSymlink(e.original))
    throw new Error(`${e.original}: it, or a folder above it, is a symlink, so it is not restored automatically. Copy it back by hand${e.backup ? ` from ${e.backup}` : ''}.`);
  const before = await read(e.original);
  const label = `Restore ${e.original} from ${e.time}`;
  if (!e.backup) return before === undefined ? undefined : { label, file: e.original, before, after: '', noLinks: true, run: () => rm(e.original) };
  const after = await readFile(e.backup, 'utf8');
  if (after === before) return;
  return { label, file: e.original, before, after, noLinks: true, mode: basename(e.original) === 'pre-commit' ? 0o755 : 0o600 };
}

export interface Status {
  id: Item;
  label: string;
  state: 'installed' | 'not installed' | 'broken' | 'check by hand';
  detail: string;
}

// Why an installed hook command cannot run, or undefined. The Windows lines have no shell guard to read, so they are not checked.
async function broken(command: string, mayRun: MayRun): Promise<string | undefined> {
  if (win) return;
  const node = /\[ -x "([^"]+)" \]/.exec(command)?.[1];
  if (node) {
    try {
      accessSync(node, constants.X_OK);
    } catch {
      return `the Node.js it points to (${node}) is gone`;
    }
    // The path comes from a file the repository can control: it is only run when the caller says it is safe to.
    if (await mayRun(node)) {
      const v = parseInt((await versionOf(node))?.replace(/^v/, '') ?? '', 10);
      if (!(v >= MIN_NODE)) return `the Node.js it points to (${node}) is below ${MIN_NODE}`;
    }
  }
  if (!existsSync(join(HOOK_HOME, 'hook.js'))) return `${join(HOOK_HOME, 'hook.js')} is missing (open the editor again to restore it)`;
}

export type MayRun = (nodePath: string) => boolean | Promise<boolean>;

// `mayRun`: whether a Node path read from a hook command may be executed to check its version. The default runs nothing.
export async function status(repo?: Repo, mayRun: MayRun = () => false): Promise<Status[]> {
  const out: Status[] = [];
  const ours = (c: unknown): c is string => typeof c === 'string' && (win ? c.includes('whoprompted') && c.includes('hook.js') : c.includes(MARK));
  const entryStatus = async (id: Item, label: string, command: string | undefined, form: string): Promise<Status> => {
    if (!command) return { id, label, state: 'not installed', detail: '' };
    const why = await broken(command, mayRun);
    return why ? { id, label, state: 'broken', detail: `${form}; ${why}` } : { id, label, state: 'installed', detail: form };
  };
  const claudes: [Item, string, string][] = [
    ['claude-user', 'Claude Code: all projects', claudeFiles()[0]],
    ...(repo ? [['claude-repo', 'Claude Code: this repository', claudeFiles(repo)[1]] as [Item, string, string]] : []),
  ];
  for (const [id, label, file] of claudes) {
    let command: string | undefined;
    try {
      const list = JSON.parse((await read(file)) ?? '').hooks?.PostToolUse;
      command = Array.isArray(list)
        ? list
            .flatMap((e: any) => (Array.isArray(e?.hooks) ? e.hooks : []))
            .map((h: any) => h?.command)
            .find(ours)
        : undefined;
    } catch {}
    out.push(await entryStatus(id, label, command, 'hook script'));
  }
  if (repo) {
    const label = 'Git sharing hook: this clone';
    if (win) out.push({ id: 'git', label, state: 'check by hand', detail: 'WhoPrompted does not run git on Windows' });
    else {
      const cfg = await git(repo.root, 'config', '--local', '--get', 'hook.whoprompted.command');
      const script = await read(join(await gitPath(repo.root, 'hooks'), 'pre-commit'));
      const inScript = script && stripBlock(script) !== undefined ? script.split('\n').find((l) => l.includes(MARK)) : undefined;
      out.push(cfg.ok ? await entryStatus('git', label, cfg.out, 'git config hook') : await entryStatus('git', label, inScript, 'hook script'));
    }
  }
  return out;
}

export const readText = read;
export const isWindows = win;

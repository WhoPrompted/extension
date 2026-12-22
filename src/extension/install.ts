// Planning and safe writing of the hook setup (ADR 0007). No vscode import: plain Node, so the UI layer stays thin.
// Plan = what would change (shown to the user first) + manual steps for what we refuse to touch. Nothing here writes until applyChanges.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { supported } from './agents';
import {
  addLine,
  behindSymlink,
  type Change,
  entryStatus,
  escapesRepo,
  fence,
  git,
  gitPath,
  HOOK_HOME,
  hookLine,
  type Item,
  type Kind,
  local,
  type MayRun,
  nodeGone,
  notUtf8,
  isRefusal,
  NotUtf8,
  RefusedFile,
  outside,
  type Plan,
  read,
  readBytes,
  type Repo,
  safeNode,
  type Scope,
  type Status,
  symlinkWhy,
  utf8Only,
  MARK,
  win,
} from './setup';

// What the tests and the rest of the extension import from here: the shared building blocks and Claude Code's setup, which moved to its part (ADR 0017).
export { behindSymlink, type Change, HOOK_HOME, hookLine, type Item, type Kind, type MayRun, outside, type Plan, type Repo, type Scope, type Status } from './setup';
export { syncLauncher } from './agents/copilot';
export { claudeDir, claudeFiles, claudeHasHook, planClaude, stripClaude } from './agents/claude-code';

export const BACKUPS = join(HOOK_HOME, 'backups');
export const EDITORS = join(HOOK_HOME, 'editors.json'); // extensions folders of the editors that have run WhoPrompted (ADR 0011)
const BEGIN = '# >>> whoprompted';
const END = '# <<< whoprompted';
const IGNORE = '/.agent-trace/';
const ATTR = '.agent-trace/** -diff linguist-generated=true';

const hasLine = (text: string | undefined, line: string) => !!text && text.split(/\r?\n/).some((l) => l.trim() === line);

export async function repoInfo(root: string): Promise<Repo | undefined> {
  const r = await git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  return r.ok ? { root, commonDir: r.out } : undefined;
}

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

export const PLUGIN_FILE = join(HOOK_HOME, 'plugin.cjs'); // the in-process bundle opencode's loader imports (ADR 0028)

export async function syncHook(extensionPath: string, version: string): Promise<void> {
  const src = await readFile(join(extensionPath, 'dist', 'hook.js'), 'utf8');
  const plugin = await read(join(extensionPath, 'dist', 'plugin.cjs')); // undefined: this build has none
  const dest = join(HOOK_HOME, 'hook.js');
  const verFile = join(HOOK_HOME, 'version');
  const [cur, curVer, pkg, curPlugin] = await Promise.all([read(dest), read(verFile), read(HOOK_PACKAGE_FILE), read(PLUGIN_FILE)]);
  if (curVer && cmpVersion(curVer.trim(), version) > 0) return; // another editor has a newer extension: never downgrade
  if (cur === src && curVer?.trim() === version && pkg === HOOK_PACKAGE && (plugin === undefined || curPlugin === plugin)) return;
  await mkdir(HOOK_HOME, { recursive: true, mode: 0o700 });
  if (pkg !== HOOK_PACKAGE) await writeAtomic(HOOK_PACKAGE_FILE, HOOK_PACKAGE); // before hook.js: never a moment where the new bundle has no marker
  if (cur !== src) await writeAtomic(dest, src);
  if (plugin !== undefined && curPlugin !== plugin) await writeAtomic(PLUGIN_FILE, plugin);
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

// Thrown by `gitConfigOnCopy` when git refuses the change (for example the key is set twice: exit code 5); the message says why.
export class GitCopyFailed extends Error {}
// Runs `git config` on a private copy of a config file and returns the copy's text: git's own write, so a preview is never our guess at its format (ADR 0036).
// The copy can hold tokens (remote URLs), so it lives in a 700 folder under ~/.whoprompted and is deleted before this returns. The home folder is the cwd: --file needs no repository.
export async function gitConfigOnCopy(bytes: Buffer | undefined, argLists: string[][]): Promise<string> {
  await mkdir(HOOK_HOME, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(HOOK_HOME, 'preview-'));
  try {
    const copy = join(dir, 'config');
    await writeFile(copy, bytes ?? '', { mode: 0o600 });
    for (const args of argLists) {
      if (!(await git(homedir(), 'config', '--file', copy, ...args)).ok) throw new GitCopyFailed(`git could not change a copy of the git config (${args[0]})`);
    }
    return await readFile(copy, 'utf8');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// No command (#153): the refusal is a path the line would hold, so the step names the reason and the fix and shows nothing to paste.
const gitManual = (why: string, command?: string) =>
  `### Git hook (this clone)\n\nNot changed automatically (${why}).` +
  (command === undefined ? '' : `\n\nAdd this line to your pre-commit hook, after the commands already there. Keep \`|| true\`; do not use \`exit 0\`:\n\n` + fence('sh', command));
// True if the clone's pre-commit hook file may not be written (#72). `gitPath` resolves links, so a committed hooks folder linked elsewhere would look like
// any outside folder: judge git's unresolved path. Inside the worktree's folder (as text) the repository decides the file, so it gets the repository rule;
// outside it (the clone's own .git/hooks, a shared worktree hooks folder, a core.hooksPath of the user's) only the file's own links count.
// `escapesRepo` must never run on a path outside `root`: it would call a worktree's shared hooks an escape.
async function hookRefused(root: string, script: string): Promise<boolean> {
  const raw = join(resolve(root, (await git(root, 'rev-parse', '--git-path', 'hooks')).out), 'pre-commit');
  return outside(relative(root, raw)) ? behindSymlink(script) : escapesRepo(root, raw);
}
const ignoreManual = (root: string) =>
  `### Ignore and attribute lines\n\nAdd to \`${join(root, '.gitignore')}\`:\n\n${fence('', IGNORE)}\n\nAdd to \`${join(root, '.gitattributes')}\`:\n\n${fence('', ATTR)}`;

// Windows: manual steps for what has no automatic setup there (the git step); Claude Code, Codex CLI, Copilot, opencode and pi write by themselves (ADR 0032).
// The hook path is the stable copy in ~/.whoprompted, so it survives extension updates.
export function windowsPlan(node: string, hookPath: string, scope: Scope | undefined, repo: Repo | undefined): Plan {
  const hook = hookPath.replace(/\\/g, '/');
  const line = (share: boolean) => `"${node.replace(/\\/g, '/')}" "${hook}"${share ? ' share' : ''}`;
  if (!scope && !repo) return { changes: [], manual: [] }; // only agents that set up by themselves on Windows were chosen
  const manual = [
    '> WhoPrompted does not set these up automatically on Windows. Copy them by hand. They point at the stable copy of `hook.js` in your home folder, so an extension update does not break them.',
  ];
  if (scope) for (const a of supported()) manual.push(...[a.setup!.manual(scope, repo, line(false))].filter(Boolean));
  if (repo) {
    // The line holds both paths in double quotes (forward slashes, so only `$` and a backtick can remain): refuse rather than show a line that silently records nothing (#153).
    const why = !safeNode(node.replace(/\\/g, '/'))
      ? 'the Node.js path has characters a shell line cannot hold safely: `$` or a backtick. Install Node.js at a path without them, then run setup again'
      : !safeNode(hook)
        ? 'the home folder path has characters a shell line cannot hold safely: `$` or a backtick. Use a home folder path without them, then run setup again'
        : undefined;
    manual.push(why ? gitManual(why) : gitManual('Windows', `${line(true)} || true`), ignoreManual(repo.root)); // never block a commit
  }
  return { changes: [], manual };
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
      let before: string | undefined;
      try {
        before = await read(file);
        if (hasLine(before, text)) continue;
        await utf8Only(file);
      } catch (e: any) {
        if (!isRefusal(e)) throw e;
        plan.manual.push(`### ${name}\n\nNot changed automatically (${e.message}).\n\nAdd to \`${file}\` yourself:\n\n${fence('', text)}`);
        continue;
      }
      plan.changes.push({ label: `${name}: add ${text}`, file, before, after: addLine(before, text), commit: true, root: repo.root });
    }
    if (!safeNode(node)) {
      plan.manual.push(
        gitManual('the Node.js path has characters a shell line cannot hold safely: `"`, `$`, a backtick, `\\` or a line break. Install Node.js at a path without them, then run setup again'),
      );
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
      const raw = await readBytes(cfg); // git writes this file, so its encoding does not matter; only the bytes are compared at Apply
      const before = raw?.toString() ?? '';
      // Both the preview (on a copy) and Apply run these, so what is shown is what git writes (ADR 0036).
      const pairs = [
        ['hook.whoprompted.command', line],
        ['hook.whoprompted.event', 'pre-commit'],
      ];
      let after: string;
      try {
        after = await gitConfigOnCopy(raw, pairs);
      } catch (err: any) {
        if (!(err instanceof GitCopyFailed)) throw err;
        plan.manual.push(gitManual(err.message, line));
        return plan;
      }
      plan.changes.push({
        label: `Git config: run the share step at commit (this clone only)${inCfg.ok ? ', with the current Node.js' : ''}`,
        file: cfg,
        before,
        beforeBytes: raw,
        after,
        run: async () => {
          for (const args of pairs) {
            if (!(await git(repo.root, 'config', '--local', ...args)).ok) throw new Error('git config failed');
          }
        },
      });
    } else if (b >= 0) {
      try {
        if (await hookRefused(repo.root, script)) {
          plan.manual.push(gitManual(symlinkWhy, line));
          return plan;
        }
        await utf8Only(script);
        lines.splice(b, e - b + 1, BEGIN, line, END);
        // No `root`: `script` is git's resolved form, `root` the workspace's, so escapesRepo would refuse ordinary hooks. noLinks rechecks it at Apply.
        plan.changes.push({ label: 'Git pre-commit hook (this clone only), with the current Node.js', file: script, before: existing, after: lines.join('\n'), noLinks: true });
      } catch (err: any) {
        if (!isRefusal(err)) throw err;
        plan.manual.push(gitManual(err.message, line));
      }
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
async function writeAtomic(file: string, data: string | Buffer, mode = 0o644): Promise<void> {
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
      if (c.needs && !out.done.includes(c.needs)) throw new Error('the line that keeps it out of git was not written, so this was not either');
      // Bytes, not text: different bytes can read as the same text (Latin-1, a byte order mark, UTF-16), and none of them may be rewritten unseen.
      const now = await readBytes(c.file);
      const want = c.beforeBytes ?? (c.before === undefined ? undefined : Buffer.from(c.before));
      if (now === undefined ? want !== undefined : !want?.equals(now)) throw new Error('it changed since the preview, nothing was written');
      const copy = await backup(c.file, now !== undefined);
      if (copy) out.backups.push(copy);
      await (c.run ? c.run() : writeAtomic(c.file, c.afterBytes ?? c.after, c.mode));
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

export const kindOf = (file: string): Kind | undefined => {
  for (const a of supported()) {
    const k = a.setup!.kindOf(file);
    if (k) return k;
  }
  const b = basename(file);
  return b === 'pre-commit' ? 'script' : b === 'config' ? 'gitconfig' : undefined;
};
export const isGitConfig = (file: string) => kindOf(file) === 'gitconfig';

// Each strip returns the text without our part, or undefined if there is none (or the file is not what we expect).

export function stripBlock(text: string): string | undefined {
  const lines = text.split('\n');
  const b = lines.findIndex((l) => l.trim() === BEGIN);
  const e = lines.findIndex((l, i) => i > b && l.trim() === END);
  if (b < 0 || e < 0) return;
  lines.splice(b, e - b + 1);
  return lines.join('\n');
}
const SECTION = '[hook "whoprompted"]';

// What Remove would change in one file, or undefined if our part is not in it. Shared by the Manage view and the uninstall script.
// `preview` false (the uninstall script): no diff is shown and `run` does the write, so no copy of the file is made (ADR 0036 decision 5).
export async function removeChange(file: string, kind: Kind, root?: string, preview = true): Promise<Change | undefined> {
  const raw = await readBytes(file);
  if (raw === undefined) return;
  const before = raw.toString();
  // A file we cannot read without damage is never rewritten. Git config is exempt: git itself edits it. If our part may be in it, say so rather than "nothing to remove".
  if (kind !== 'gitconfig' && notUtf8(raw)) {
    if (/whoprompted/i.test(before.replace(/\0/g, '')))
      throw new NotUtf8(`${file} is not UTF-8 text and may hold WhoPrompted's part, so it was left unchanged; remove it by hand, or save it as UTF-8 and use Remove again`);
    return;
  }
  const part = supported().find((a) => a.setup!.kind === kind)?.setup; // the agent whose file format this is
  // Git config: we only decide by our exact header; the file after Remove is git's own output on a copy (ADR 0036). The uninstall shows no diff, so `after` is not read there.
  const after =
    kind === 'gitconfig'
      ? hasLine(before, SECTION)
        ? preview
          ? await gitConfigOnCopy(raw, [['--remove-section', 'hook.whoprompted']])
          : before
        : undefined
      : (part ? part.strip : stripBlock)(before);
  if (after === undefined || (kind !== 'gitconfig' && after === before)) return;
  const change: Change = { label: `Remove WhoPrompted from ${file}`, file, before, after, root };
  if (kind === 'gitconfig') {
    change.beforeBytes = raw;
    // git owns this file format: let it remove the section. Home as cwd: no repository is involved with --file.
    change.run = () =>
      new Promise((resolve, reject) =>
        execFile('git', ['config', '--file', file, '--remove-section', 'hook.whoprompted'], { cwd: homedir(), timeout: 2000, windowsHide: true }, (e) => (e ? reject(e) : resolve())),
      );
  } else {
    const empty = part ? part.empty(after) : after.split('\n').every((l) => !l.trim() || l.startsWith('#!'));
    // Only a file onboarding created (its oldest backup record says so) is deleted; the user's own file is kept even if empty.
    if (empty && (part?.whole || (await readIndex()).find((e) => e.original === file)?.created)) Object.assign(change, { after: '', run: () => rm(file) });
  }
  return change;
}

// Every hook the backup index records, in every clone: each distinct `original`, typed by `kindOf` (which skips the committed Copilot file and
// the ignore lines). Shared by the uninstall script and Remove all data (ADR 0011 decision 3, ADR 0031).
// `skipped`: recorded files left alone, named with why (behind a symlink, or unreadable). The uninstall script ignores them; Remove all data names them.
export async function planRemoveRecorded(preview = true): Promise<{ changes: Change[]; skipped: { file: string; why: string }[] }> {
  const files = [...new Set((await readIndex()).map((e) => e.original))];
  const out = { changes: [] as Change[], skipped: [] as { file: string; why: string }[] };
  await Promise.all(
    files.map(async (file) => {
      const kind = kindOf(file);
      if (!kind) return;
      // A symlinked file or any symlinked folder above it (a clone could swap in one) is skipped.
      if (await behindSymlink(file)) return void out.skipped.push({ file, why: 'a symlink is, or is above, the file' });
      try {
        const c = await removeChange(file, kind, undefined, preview);
        if (c) out.changes.push(c);
      } catch (e: any) {
        out.skipped.push({
          file,
          why:
            e instanceof NotUtf8
              ? "not UTF-8 text, and it may hold WhoPrompted's part; remove it by hand"
              : e instanceof RefusedFile
                ? `${e.message}; if WhoPrompted's part is in it, remove it by hand`
                : e instanceof GitCopyFailed
                  ? `${e.message}; remove the [hook "whoprompted"] section by hand`
                  : `could not be read: ${e?.message ?? e}`,
        });
      }
    }),
  );
  // The checks above finish in any order; sort so the preview and the document list the same hooks the same way every run.
  const byFile = (a: { file: string }, b: { file: string }) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  out.changes.sort(byFile);
  out.skipped.sort(byFile);
  return out;
}

// The uncommitted records (spools) Remove all data deletes (ADR 0031): `<git dir>/whoprompted` and `<git dir>/worktrees/*/whoprompted` for each git dir
// derived from the index paths, plus the open repository. No git process, no disk scan. A git dir counts only if it holds HEAD.
// `skipped`: spools that exist but are, or sit under, a symlink. They are named, never deleted.
export async function findSpools(repo?: Repo): Promise<{ spools: string[]; skipped: string[] }> {
  const dirs = new Set<string>(repo && local(repo.commonDir) ? [repo.commonDir] : []); // a `gitdir:` naming a UNC or device path is never read (Windows: NTLM leak)
  for (const { original: f } of await readIndex()) {
    const kind = kindOf(f);
    if (kind === 'gitconfig') dirs.add(dirname(f));
    else if (kind === 'script') dirs.add(dirname(dirname(f)));
    else if (['.gitignore', '.gitattributes'].includes(basename(f))) dirs.add(join(dirname(f), '.git'));
  }
  const isFile = (p: string) =>
    stat(p).then(
      (s) => s.isFile(),
      () => false,
    );
  const out = { spools: [] as string[], skipped: [] as string[] };
  for (const dir of dirs) {
    if (!(await isFile(join(dir, 'HEAD')))) continue; // also false for a `.git` file (worktree or submodule pointer) and a missing folder
    const names = await readdir(join(dir, 'worktrees')).catch(() => []);
    for (const spool of [join(dir, 'whoprompted'), ...names.map((n) => join(dir, 'worktrees', n, 'whoprompted'))]) {
      if (
        !(await lstat(spool).then(
          () => true,
          () => false,
        ))
      )
        continue;
      ((await behindSymlink(spool)) ? out.skipped : out.spools).push(spool);
    }
  }
  return out;
}

// Windows: only an agent whose setup is automatic there (Claude Code, Copilot, opencode, pi) is removed by Remove; the rest stays manual. The list, without Remove's lead-in.
export const windowsManual = (): string =>
  [...supported().map((a) => a.setup!.removeManual()), '- in the pre-commit hook of each clone: the line that runs `hook.js share`'].filter(Boolean).join('\n');

export async function planRemove(items: Item[], repo?: Repo): Promise<Plan> {
  const plan: Plan = { changes: [], manual: [] };
  const winManual = win ? windowsManual() : '';
  // One file that is not UTF-8 gets its manual step; every other removal still goes ahead.
  const tryRemove = async (file: string, kind: Kind, root?: string) => {
    try {
      return await removeChange(file, kind, root);
    } catch (e: any) {
      if (!(isRefusal(e) || e instanceof GitCopyFailed)) throw e;
      plan.manual.push(`### ${file}\n\nNot changed automatically (${e.message}).`);
    }
  };
  try {
    for (const item of items) {
      const t = supported()
        .filter((a) => !win || a.setup!.windows)
        .map((a) => a.setup!.removes(item, repo))
        .find((x) => x);
      if (t) {
        if (t.root && (await escapesRepo(t.root, t.file))) plan.manual.push(`### ${t.file}\n\nNot changed automatically (${symlinkWhy}). Remove the WhoPrompted hook entry by hand.`);
        else {
          const c = await tryRemove(t.file, t.kind, t.root);
          if (c) plan.changes.push(t.commit ? { ...c, commit: true } : c); // a committed file: the preview says the user will commit this
        }
      } else if (item === 'git' && repo && !win) {
        for (const [file, kind] of [
          [await gitPath(repo.root, 'config'), 'gitconfig'],
          [join(await gitPath(repo.root, 'hooks'), 'pre-commit'), 'script'],
        ] as const) {
          const c = await tryRemove(file, kind);
          if (!c) continue;
          if (kind !== 'script') plan.changes.push(c);
          else if (await hookRefused(repo.root, file)) plan.manual.push(`### ${file}\n\nNot changed automatically (${symlinkWhy}). Remove the WhoPrompted block by hand.`);
          else plan.changes.push({ ...c, noLinks: true });
        }
      }
    }
  } catch (e: any) {
    plan.changes = [];
    plan.manual.push(`### Remove\n\nCould not inspect the files: ${e?.message ?? e}`);
  }
  // Worded from the plan, after the loop, so it is true whichever part has something to remove (the catch path clears `changes`).
  if (winManual) {
    const done = plan.changes.length
      ? 'The changes listed above are removed when you apply them; the rest is not automatic yet. Delete these by hand:'
      : 'Automatic removal on Windows is not built yet, and nothing was changed. Delete these by hand:';
    plan.manual.unshift(`> ${done}\n\n${winManual}`);
  }
  return plan;
}

// Put a backed-up file back exactly (or delete a file onboarding created). Undefined if nothing would change.
export async function planRestore(e: BackupEntry): Promise<Change | undefined> {
  if (await behindSymlink(e.original))
    throw new Error(`${e.original}: it, or a folder above it, is a symlink, so it is not restored automatically. Copy it back by hand${e.backup ? ` from ${e.backup}` : ''}.`);
  const beforeBytes = await readBytes(e.original);
  const afterBytes = e.backup ? await readFile(e.backup) : undefined;
  // The diff is text, so a file that is not UTF-8 may not show correctly; what is written is the backup's bytes.
  const warn = (beforeBytes && notUtf8(beforeBytes)) || (afterBytes && notUtf8(afterBytes)) ? ' (not UTF-8: the diff may not show it correctly; the exact backup is written)' : '';
  const label = `Restore ${e.original} from ${e.time}${warn}`;
  const before = beforeBytes?.toString();
  if (!afterBytes) return before === undefined ? undefined : { label, file: e.original, before, beforeBytes, after: '', noLinks: true, run: () => rm(e.original) };
  if (beforeBytes?.equals(afterBytes)) return;
  return { label, file: e.original, before, beforeBytes, after: afterBytes.toString(), afterBytes, noLinks: true, mode: basename(e.original) === 'pre-commit' ? 0o755 : 0o600 };
}

// `mayRun`: whether a Node path read from a hook command may be executed to check its version. The default runs nothing.
export async function status(repo?: Repo, mayRun: MayRun = () => false): Promise<Status[]> {
  const out: Status[] = [];
  for (const a of supported()) out.push(...(await a.setup!.status(repo, mayRun)));
  if (repo) {
    const label = 'Git sharing hook: this clone';
    if (win) out.push({ id: 'git', label, state: 'check by hand', detail: 'WhoPrompted does not run git on Windows' });
    else {
      const cfg = await git(repo.root, 'config', '--local', '--get', 'hook.whoprompted.command');
      const script = await read(join(await gitPath(repo.root, 'hooks'), 'pre-commit')).catch(() => undefined); // refused or unreadable: no script
      const inScript = script && stripBlock(script) !== undefined ? script.split('\n').find((l) => l.includes(MARK)) : undefined;
      out.push(cfg.ok ? await entryStatus('git', label, cfg.out, 'git config hook', mayRun) : await entryStatus('git', label, inScript, 'hook script', mayRun));
    }
  }
  return out;
}

export const isWindows = win;

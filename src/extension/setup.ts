// Building blocks shared by install.ts and every agent's editor part (ADR 0017): plan types, file and git helpers, the hook line and status checks.
// No vscode import: plain Node, so dist/uninstall.js can use it. Parts import from here, never from install.ts.
import { execFile } from 'node:child_process';
import { accessSync, constants, type Dirent, existsSync, lstatSync, readlinkSync, statSync } from 'node:fs';
import { lstat, open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { type Launch, local, MIN_NODE, outside, versionOf } from './node';

export { local, outside }; // defined in node.ts (the launch code needs them); parts and install code keep importing them from here

export const HOOK_HOME = join(homedir(), '.whoprompted');
export const MARK = '.whoprompted/'; // an agent hook entry is ours if its command contains this
export const win = process.platform === 'win32';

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
  beforeBytes?: Buffer; // the file's exact bytes at planning, when `before` is only a lossy reading (not UTF-8); applyChanges compares bytes, `before` is for the preview
  afterBytes?: Buffer; // written instead of `after` (restore: the backup, byte for byte)
  adds?: string; // one line this change appends to `file` (an info/exclude line): mergeAdds combines changes that add to the same file from the same text
  needs?: Change; // a repository-only hook names its `info/exclude` change: it is not written if that one was not
}
export interface Plan {
  changes: Change[];
  manual: string[]; // markdown sections for what we did not or could not automate
}
export interface Repo {
  root: string;
  commonDir: string;
}
export type Scope = 'user' | 'repo' | 'commit'; // 'commit': a repository file the user will commit and share (Copilot only, ADR 0029)

// The most a hook-related file may hold. Matches the hook side (#89, #119); the largest file WhoPrompted reads here is plugin.cjs, about 30 KB. ADR 0037.
export const MAX_READ = 4 * 1024 * 1024;
// Thrown when a file is not a regular file or is over MAX_READ. Never `undefined`: setup reads that as "create this file", and the write would follow the link.
export class RefusedFile extends Error {}
// A file setup and Remove must leave alone: not UTF-8 text, or refused by the capped reader.
export const isRefusal = (e: unknown): e is NotUtf8 | RefusedFile => e instanceof NotUtf8 || e instanceof RefusedFile;
const refuse = (f: string, why: string) => new RefusedFile(`${f} ${why}, so it was not read`);
// stat follows links (a dotfile manager's link to a regular file works). O_NONBLOCK stops open() blocking on a FIFO swapped in after the stat;
// fstat on the handle and a read of at most MAX_READ + 1 bytes cover that swap and files that grow or misreport their size.
export async function readBytes(f: string): Promise<Buffer | undefined> {
  try {
    const st = await stat(f);
    if (!st.isFile()) throw refuse(f, 'is not a regular file');
    if (st.size > MAX_READ) throw refuse(f, 'is over 4 MB');
  } catch (e: any) {
    if (e?.code === 'ENOENT') return undefined;
    throw e;
  }
  const h = await open(f, constants.O_RDONLY | ((constants as any).O_NONBLOCK ?? 0)).catch((e) => {
    if (e?.code === 'ENOENT') return undefined;
    throw e;
  });
  if (!h) return undefined;
  try {
    const st = await h.stat();
    if (!st.isFile() || st.size > MAX_READ) throw refuse(f, st.isFile() ? 'is over 4 MB' : 'is not a regular file');
    const parts: Buffer[] = [];
    let n = 0;
    for (;;) {
      const chunk = Buffer.alloc(Math.min(65536, MAX_READ + 1 - n));
      const { bytesRead } = await h.read(chunk, 0, chunk.length, null);
      if (!bytesRead) break;
      n += bytesRead;
      if (n > MAX_READ) throw refuse(f, 'is over 4 MB');
      parts.push(chunk.subarray(0, bytesRead));
    }
    return Buffer.concat(parts);
  } finally {
    await h.close();
  }
}
export const read = async (f: string) => (await readBytes(f))?.toString('utf8');
// NUL catches UTF-16 without a byte order mark; the round trip catches Latin-1 and other invalid UTF-8. A UTF-8 byte order mark survives both.
export const notUtf8 = (b: Buffer) => b.includes(0) || !Buffer.from(b.toString('utf8'), 'utf8').equals(b);
// Thrown by `utf8Only` and by Remove: a file we must not rewrite, because we cannot read it without damaging it.
export class NotUtf8 extends Error {}
// Call before an edit: setup and Remove never write a file that is not UTF-8 text (`read` stays lenient, for status and detection).
export async function utf8Only(file: string): Promise<void> {
  const b = await readBytes(file);
  if (b && notUtf8(b)) throw new NotUtf8(`${file} is not UTF-8 text; save it as UTF-8 and set up again`);
}
export const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const addLine = (text: string | undefined, line: string) => (text ?? '') + (text && !text.endsWith('\n') ? '\n' : '') + line + '\n';
export async function git(cwd: string, ...args: string[]): Promise<{ ok: boolean; out: string }> {
  // Windows can resolve `git` from the cwd, i.e. run a git.exe shipped in a cloned repo. Windows setup runs no git (docs/security.md): it reads the repository's files instead.
  if (win) return { ok: false, out: '' };
  return new Promise((resolve) => execFile('git', args, { cwd, encoding: 'utf8', timeout: 10_000, windowsHide: true }, (err, out) => resolve({ ok: !err, out: out.trim() })));
}
export const gitPath = async (root: string, p: string) => (await git(root, 'rev-parse', '--path-format=absolute', '--git-path', p)).out;

// A cloned repo can commit .gitignore, .gitattributes or .claude/ as a symlink to a file outside it. True if `file`, or any folder
// between `root` and it, is a symlink, or it resolves outside the repository. User-scope files are exempt (dotfile managers symlink them on purpose).
export async function escapesRepo(root: string, file: string): Promise<boolean> {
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
// Windows: opening a repository path that is, or is behind, a committed symlink to \\host\share sends the user's NTLM credentials there, so it is checked
// before any read. A failure to look counts as linked. Elsewhere there is no such leak, and a linked file is read as before.
export const linkedOnWindows = async (root: string, file: string) => win && (await escapesRepo(root, file).catch(() => true));
// How start-up and status read a hook file. `root`: the repository, for a file inside it; none for the user's own files, which may be links.
export const readHook = async (file: string, root?: string) => (root && (await linkedOnWindows(root, file)) ? undefined : read(file));
export const symlinkWhy = 'it, or a folder above it, is a symlink or leads outside the repository';
export const safeNode = (p: string) => !/["$`\\\n]/.test(p); // the path goes inside double quotes in a shell line

// ADR 0007 decision 2: no Node or no hook means no capture, never an error for the agent or a blocked commit.
export function hookLine(node: string, share: boolean, hook = '$HOME/.whoprompted/hook.js', agent?: string): string {
  // agent: the slug the hook command names (ADR 0017); none is Claude Code's form, byte for byte as in 1.0.1
  return `[ -f "${hook}" ] && [ -x "${node}" ] && "${node}" "${hook}"${agent ? ' ' + agent : ''}${share ? ' share' : ''} || true`;
}
// The Node a hook command points to: the shell guard's `[ -x "..." ]`, or on Windows the exec form's `command` itself (an absolute .exe path, ADR 0032).
// `local` (node.ts) never returns a UNC or device path from it.
export const nodeIn = (command: string) => local(/\[ -x "([^"]+)" \]/.exec(command)?.[1] ?? (win && isAbsolute(command) && /\.exe$/i.test(command) ? command : undefined));
// Windows, a Node path read from a repository's own hook entry (#150, ADR 0040): why that path must not be touched, or undefined if it may be.
// Opening a path that runs through a link the repository commits can send the user's credentials to a host the author chose, and even `access` or `realpath` opens it.
// So the resolved path is walked from the drive root one component at a time with `lstat` and `readlink` only. A link is followed inside its target (the user's
// own nvm-windows or Scoop links stay fine), and the walk stops the moment a component is the repository root, by text or by device and inode, so nothing
// inside the repository is ever looked at. Any doubt (not a drive path, a network or device link, too many links, an unreadable folder) is a reason too.
// Not Windows, or no repository root (a user-level entry): no check. The drive-path rule keys off the separator so the faked-Windows tests can use host paths.
const WALK_LINKS = 40;
export function repoNodeWhy(node: string, root: string | undefined): string | undefined {
  if (!win || !root) return;
  const inside = 'the Node.js path is inside the repository, or behind a link in it';
  const drive = sep === '\\' ? /^[A-Za-z]:[\\/]/.test(node) && !node.slice(2).includes(':') : isAbsolute(node);
  if (!drive || /^[\\/]{2}/.test(node)) return 'the Node.js path is not a full drive path (relative, or without a drive letter)';
  const unsure = 'the Node.js path could not be checked safely (a network or device link, too many links, or a folder that could not be read)';
  const key = (p: string) =>
    resolve(p)
      .replace(/[\\/]+$/, '')
      .toLowerCase();
  const rootKey = key(root);
  let rootId: { dev: bigint; ino: bigint } | undefined;
  try {
    rootId = statSync(root, { bigint: true });
  } catch {} // text is the fallback
  let cur = parse(resolve(node)).root;
  let parts = relative(cur, resolve(node)).split(sep).filter(Boolean);
  let links = 0;
  let first = true; // the start of a walk (the drive root, or a link's target root) is looked at before any part is taken
  for (;;) {
    if (first) first = false;
    else {
      const part = parts.shift();
      if (part === undefined) return;
      cur = join(cur, part);
    }
    if (key(cur) === rootKey) return inside;
    let st;
    try {
      st = lstatSync(cur, { bigint: true });
    } catch (e: any) {
      return e?.code === 'ENOENT' || e?.code === 'ENOTDIR' ? undefined : unsure;
    }
    if (st.isSymbolicLink()) {
      if (++links > WALK_LINKS) return unsure;
      let target: string;
      try {
        target = readlinkSync(cur);
      } catch {
        return unsure;
      }
      if (/^[\\/]{2}/.test(target) || /^[\\/]{2}/.test(resolve(dirname(cur), target))) return unsure;
      const next = resolve(dirname(cur), target);
      cur = parse(next).root;
      parts = [...relative(cur, next).split(sep).filter(Boolean), ...parts];
      first = true;
      continue;
    }
    if (rootId && rootId.ino !== 0n && st.ino === rootId.ino && st.dev === rootId.dev) return inside;
  }
}
// The Node path as every later check must see it: for a repository entry on Windows, the same resolved string the walk judged.
const nodeAt = (node: string, root?: string) => (win && root ? resolve(node) : node);
// True if that Node is no longer executable (#47). `root`: the repository, for an entry read from one of its files.
export function nodeGone(command: string, root?: string): boolean {
  const node = nodeIn(command);
  if (!node) return false;
  if (repoNodeWhy(node, root)) return false; // never touched; status shows it as check by hand
  try {
    accessSync(nodeAt(node, root), constants.X_OK);
    return false;
  } catch {
    return true;
  }
}
const unsureWhy =
  'setup could not check whether this file is tracked by git: the git index is version 4, or unreadable, or in a format it does not know. Nothing is written; add the hook by hand or choose "All projects"';
// Keeps a repository-only hook file out of git, for every agent that offers that scope (ADR 0032 decision 7). `rel` is the file's path from the repository root.
// Windows runs no git (docs/security.md): "tracked" is a byte search of the index (versions 2 and 3 only; version 4, an unreadable or unknown index refuses, #147), and a false positive only refuses. On Windows Repo.commonDir is the
// git dir itself (no git process to ask for the common one); a linked worktree's `commondir` file names the folder that holds info/exclude.
// The git dir comes from a `.git` file the repository controls: a UNC or device path would make Windows open an SMB connection (NTLM leak), so it is refused.
// Returns the reason to refuse, or the exclude change to offer (none if the file is already ignored).
export async function keepOutOfGit(repo: Repo, rel: string, trackedWhy: string): Promise<{ why: string } | { exclude?: Change }> {
  const network = { why: 'the repository points at a network or device path for its git folder' };
  if (win && !local(repo.commonDir)) return network;
  let tracked: boolean;
  if (win) {
    // The byte search is only sound for index versions 2 and 3: version 4 drops the prefix a path shares with the one before it (#147).
    // Only a missing index means "nothing tracked"; any other doubt refuses, because a missed refusal can publish this machine's paths.
    let index: Buffer | undefined;
    try {
      index = await readFile(join(repo.commonDir, 'index'));
    } catch (e: any) {
      if (e?.code !== 'ENOENT') return { why: unsureWhy };
    }
    if (index) {
      const version = index.length >= 12 && index.toString('latin1', 0, 4) === 'DIRC' ? index.readUInt32BE(4) : 0;
      if (version !== 2 && version !== 3) return { why: unsureWhy };
    }
    tracked = index?.includes(rel) ?? false;
  } else tracked = (await git(repo.root, 'ls-files', '--error-unmatch', '--', rel)).ok;
  if (tracked) return { why: trackedWhy };
  if (!win && (await git(repo.root, 'check-ignore', '-q', '--', rel)).ok) return {};
  let ex: string | undefined;
  if (win) {
    const common = (await read(join(repo.commonDir, 'commondir')))?.trim();
    const dir = common ? resolve(repo.commonDir, common) : repo.commonDir;
    ex = local(dir) && join(dir, 'info', 'exclude');
  } else ex = await gitPath(repo.root, 'info/exclude');
  if (ex === undefined) return network;
  const before = await read(ex);
  if (before?.split(/\r?\n/).includes('/' + rel)) return {};
  await utf8Only(ex);
  return { exclude: { label: `Keep ${rel} out of git (info/exclude, not committed)`, file: ex, before, after: addLine(before, '/' + rel), adds: '/' + rel } };
}
// Several repository-only agents in one run each plan an edit of the same info/exclude from the same text; the second would be refused as "changed since the
// preview" (#136). Changes that add a line to the same file from the same starting text become one change with every line (once), at the place of the first;
// every hook that needed one of them needs the merged change. A lone change, and one prepared from different text, is left as it is.
export function mergeAdds(changes: Change[]): Change[] {
  const key = (c: Change) => JSON.stringify([c.file, c.before]); // JSON keeps "no file yet" apart from an empty one
  const groups = new Map<string, Change[]>();
  for (const c of changes) if (c.adds !== undefined) groups.set(key(c), [...(groups.get(key(c)) ?? []), c]);
  const into = new Map<Change, Change>(); // every member of a merged group -> the merged change
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const lines = [...new Set(g.map((c) => c.adds!))].filter((l) => !(g[0].before ?? '').split(/\r?\n/).includes(l));
    let after = g[0].before;
    for (const l of lines) after = addLine(after, l);
    const one: Change = { ...g[0], label: `Keep ${lines.length} hook files out of git (info/exclude, not committed)`, after: after ?? '', adds: undefined };
    for (const c of g) into.set(c, one);
  }
  if (!into.size) return changes;
  const out: Change[] = [];
  for (const c of changes) {
    const m = into.get(c);
    if (m) {
      if (!out.includes(m)) out.push(m);
    } else out.push(c.needs && into.has(c.needs) ? { ...c, needs: into.get(c.needs) } : c);
  }
  return out;
}
// Session existence checks (ADR 0035): names only, never a conversation, and only under an agent's own session folder. true: found; false: not
// there (a missing folder counts); undefined: could not look (unreadable, or a Windows network or device path), and then nothing may open.
export async function hasFile(base: string, depth: number, match: (name: string) => boolean): Promise<boolean | undefined> {
  if (win && !local(base)) return undefined;
  let incomplete = false;
  const walk = async (dir: string, left: number): Promise<boolean> => {
    let list: Dirent[];
    try {
      list = await readdir(dir, { withFileTypes: true });
    } catch (e: any) {
      if (e?.code !== 'ENOENT') incomplete = true;
      return false;
    }
    // A link counts as what it points to; a broken or unreadable link is no match (one bad link must not block every lookup).
    const kinds = await Promise.all(list.map((d) => (d.isSymbolicLink() ? stat(join(dir, d.name)).catch(() => undefined) : d)));
    if (list.some((d, i) => kinds[i]?.isFile() && match(d.name))) return true;
    if (left > 0) for (const [i, d] of list.entries()) if (kinds[i]?.isDirectory() && (await walk(join(dir, d.name), left - 1))) return true;
    return false;
  };
  return (await walk(base, depth)) || (incomplete ? undefined : false);
}
export async function fileThere(file: string): Promise<boolean | undefined> {
  if (win && !local(file)) return undefined;
  try {
    return (await stat(file)).isFile();
  } catch (e: any) {
    return e?.code === 'ENOENT' || e?.code === 'ENOTDIR' ? false : undefined;
  }
}
export const fence = (lang: string, body: string) => '```' + lang + '\n' + body + '\n```';

export type Kind = 'claude' | 'codex' | 'opencode' | 'pi' | 'copilot' | 'script' | 'gitconfig'; // what a file's WhoPrompted part looks like; a new agent with its own file format adds its kind
export type Item = 'claude-user' | 'claude-repo' | 'codex-user' | 'codex-repo' | 'opencode-user' | 'opencode-repo' | 'pi-user' | 'pi-repo' | 'copilot-user' | 'copilot-repo' | 'copilot-shared' | 'git'; // ids of the status and Remove lists; a new agent adds its own

export interface Status {
  id: Item;
  label: string;
  state: 'installed' | 'not installed' | 'broken' | 'check by hand';
  detail: string;
}

// Why an installed hook command cannot run, or undefined.
export async function broken(command: string, mayRun: MayRun, root?: string): Promise<string | undefined> {
  const found = nodeIn(command);
  const node = found && nodeAt(found, root); // a repository entry's path: the string repoNodeWhy judged, which the caller has already cleared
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

// One status row for a hook command found in a config file (or none): installed, not installed, or broken with the reason.
// `root`: the repository, for an entry read from one of its files (#150): a Node path that leads into it is never checked, run or opened.
export async function entryStatus(id: Item, label: string, command: string | undefined, form: string, mayRun: MayRun, root?: string): Promise<Status> {
  if (!command) return { id, label, state: 'not installed', detail: '' };
  const node = nodeIn(command);
  const hand = node && repoNodeWhy(node, root);
  if (hand) return { id, label, state: 'check by hand', detail: `${form}; ${hand}` };
  const why = await broken(command, mayRun, root);
  return why ? { id, label, state: 'broken', detail: `${form}; ${why}` } : { id, label, state: 'installed', detail: form };
}

// An agent's editor part (ADR 0017). Detection and the hover are enough to be listed; the optional `setup` makes it supported.
export interface EditorAgent {
  name: string;
  slug?: string; // the tool.name its records carry; a detection-only row has none, so the hover shows its bare name
  cli?: string; // detection (files and PATH only, no agent process): a command on PATH,
  dir?: string; // a config folder (relative to home unless absolute),
  ext?: string; // a VS Code extension id
  // Open session (ADR 0035): the agent's own resume command. Without it the hover offers Copy session ID. `cli` is the program's name.
  resume?: {
    id: RegExp; // the session ID format; any other ID is not opened
    lower?: true; // a UUID is lower-cased; opencode's IDs are case-sensitive and never are
    args(id: string): string[]; // the agent's own arguments (the ID is already checked, and cannot start with "-")
    pkg: string; // the npm package behind a Windows `.cmd` shim
    where(): string; // where the agent keeps its sessions, for the message
    exists(id: string, tool?: Launch): Promise<boolean | undefined>; // see hasFile; `tool` is the located program, for an agent that is asked
  };
  setup?: {
    files(repo?: Repo): string[]; // the files its hook may be in
    hasHook(text: string | undefined): boolean;
    choices(repo?: Repo): { label: string; description: string; scope: Scope }[]; // where capture should run
    plan(node: string, scope: Scope, repo?: Repo): Promise<Plan>;
    manual(scope: Scope, repo: Repo | undefined, command: string): string; // Windows: the manual step
    removeManual(): string; // Windows: the bullet of the Remove manual steps
    status(repo: Repo | undefined, mayRun: MayRun): Promise<Status[]>;
    removes(item: Item, repo?: Repo): { file: string; kind: Kind; root?: string; commit?: true } | undefined; // what Remove edits for one of its items
    kindOf(file: string): Kind | undefined;
    kind: Kind;
    strip(text: string): string | undefined; // the text without our part, or undefined if there is none
    empty(after: string): boolean; // true if nothing but our part was in the file
    windows?: true; // its setup, status and Remove write files without a shell or git, so they run on Windows too (ADR 0028)
    whole?: true; // the file is only ours: Remove deletes it even where the backup index does not say onboarding created it
  };
}

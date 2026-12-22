// Codex CLI's editor part (ADR 0017, 0027): display name, detection, setup into hooks.json only (never config.toml), status and Remove. On Windows the entry also holds `commandWindows` (ADR 0034).
// No vscode import (dist/uninstall.js uses it). Its session is resumed with `codex resume <id>` (ADR 0035).
import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { find, versionOf } from '../node';
import {
  type Change,
  type EditorAgent,
  entryStatus,
  escapesRepo,
  fence,
  hasFile,
  hookLine,
  HOOK_HOME,
  isObj,
  type Item,
  keepOutOfGit,
  MARK,
  type MayRun,
  nodeGone,
  repoNodeWhy,
  nodeIn,
  type Plan,
  read,
  readHook,
  type Repo,
  safeNode,
  type Scope,
  type Status,
  symlinkWhy,
  utf8Only,
  win,
} from '../setup';
import { claudeHasHook, stripClaude, UUID } from './claude-code';

const REPO_FILE = '.codex/hooks.json';
export const MIN_CODEX = [0, 124, 0]; // the first release whose notes call hooks stable and list them for apply_patch edits (0.124.0)

export const MIN_CODEX_WIN = [0, 131, 0]; // the first release with `commandWindows` (ADR 0034)

// Windows (ADR 0034): the line Codex runs there, through cmd.exe so PowerShell 7, Windows PowerShell and cmd all run it. Absolute paths, no environment variable.
// Changing this text untrusts every user's hook: Codex's trust covers the command in effect on the system, so each user must trust it again with /hooks.
// Never rewrite a working entry. The paths are checked first: a refusal comes back as `why`, never as a line known not to run.
const WIN_UNSAFE = /["%&|<>^$`“”„‟,;=\r\n]/; // what cmd or PowerShell would read as code or as a separator
const winPath = (p: string) => /^[A-Za-z]:\\/.test(p) && !WIN_UNSAFE.test(p); // a drive letter: never a network or device path
export function codexWindowsLine(node: string, hook: string, systemRoot: string | undefined): { line: string } | { why: string } {
  const cmd = systemRoot ? systemRoot.replace(/\\+$/, '') + '\\System32\\cmd.exe' : ''; // unquoted in the line, so no space either
  if (!winPath(cmd) || /\s/.test(cmd)) return { why: 'the Windows folder (SystemRoot) is missing, or its path cannot be used safely in a command' };
  if (!winPath(node)) return { why: 'the Node.js path is not on a drive letter, or has characters cmd or PowerShell would read as code' };
  if (!winPath(hook)) return { why: 'your home folder path is not on a drive letter, or has characters cmd or PowerShell would read as code' };
  return { line: `${cmd} /d /c if exist "${node}" if exist "${hook}" "${node}" "${hook}" codex` };
}

const entry = (command: string, commandWindows?: string) => ({ matcher: 'apply_patch', hooks: [{ type: 'command', command, ...(commandWindows ? { commandWindows } : {}) }] });
const hasOurs = (e: any) => Array.isArray(e?.hooks) && e.hooks.some((h: any) => typeof h?.command === 'string' && h.command.includes(MARK));
// Windows: our entry without `commandWindows` runs nothing there, so it counts as stale (ADR 0034 decision 2).
const staleHook = (h: any, root?: string) => typeof h?.command === 'string' && h.command.includes(MARK) && (nodeGone(h.command, root) || (win && typeof h.commandWindows !== 'string'));
// Repository scope (#150, Windows only): why one of our entries names a Node path that must not be touched, or undefined.
const handWhy = (list: any[], root: string) =>
  list
    .flatMap((e) => (Array.isArray(e?.hooks) ? e.hooks : []))
    .filter((h) => typeof h?.command === 'string' && h.command.includes(MARK))
    .map((h: any) => {
      const node = nodeIn(h.command);
      return node && repoNodeWhy(node, root);
    })
    .find(Boolean);

// Codex's folder: $CODEX_HOME when absolute (a relative one would resolve against the cwd), else ~/.codex. Read on every call.
export function codexDir(): string {
  const env = process.env.CODEX_HOME;
  return env && isAbsolute(env) ? env : join(homedir(), '.codex');
}
export const codexFiles = (repo?: Repo) => [join(codexDir(), 'hooks.json'), ...(repo ? [join(repo.root, REPO_FILE)] : [])];

const trustNote = (scope: Scope) =>
  `### Trust the Codex hook\n\nCodex runs a hook only after you trust it. Open Codex and run \`/hooks\`, review the WhoPrompted hook and trust it. WhoPrompted cannot do this for you.` +
  (scope === 'repo' ? ' Codex loads a repository hook only in a project you have trusted.' : '') +
  ' If WhoPrompted later changes the hook (a different Node.js, for example), trust it again.';

const codexManual = (file: string, why: string, command: string, commandWindows?: string, noEntry = false) =>
  `### Codex CLI hook\n\nNot changed automatically (${why}).` +
  (noEntry || (win && !commandWindows) // an unsafe Node.js path (#153), or Windows with no safe line: nothing to copy
    ? ''
    : `\n\nAdd this to \`${file}\`, merging with any existing \`hooks\` entry:\n\n` + fence('json', JSON.stringify({ hooks: { PostToolUse: [entry(command, commandWindows)] } }, null, 2)));

// The version Codex reports. An npm install puts a `.cmd` shim on PATH, which Node cannot start without a shell: read the package's own version beside it instead (ADR 0034 decision 4).
async function codexVersion(bin: string): Promise<string | undefined> {
  if (!/\.cmd$/i.test(bin)) return versionOf(bin);
  try {
    const v = JSON.parse(await readFile(join(dirname(bin), 'node_modules', '@openai', 'codex', 'package.json'), 'utf8')).version;
    return typeof v === 'string' ? v : undefined;
  } catch {}
}

// "codex-cli 0.177.3" -> [0, 177, 3]
const versionNumbers = (out: string | undefined) =>
  /(\d+)\.(\d+)\.(\d+)/
    .exec(out ?? '')
    ?.slice(1)
    .map(Number);

export async function planCodex(node: string, scope: Scope, repo?: Repo): Promise<Plan> {
  const plan: Plan = { changes: [], manual: [] };
  const file = scope === 'user' ? codexFiles()[0] : join(repo!.root, REPO_FILE);
  const command = hookLine(node, false, undefined, 'codex');
  const w = win ? codexWindowsLine(node, join(HOOK_HOME, 'hook.js'), process.env.SystemRoot) : undefined;
  const commandWindows = w && 'line' in w ? w.line : undefined;
  const refuse = (why: string, noEntry = false) => (plan.manual.push(codexManual(file, why, command, commandWindows, noEntry)), plan);
  try {
    if (w && 'why' in w) return refuse(w.why);
    if (!win && !safeNode(node))
      return refuse('the Node.js path has characters a shell line cannot hold safely: `"`, `$`, a backtick, `\\` or a line break. Install Node.js at a path without them, then run setup again', true);
    // Before anything opens a repository file: a committed symlink to a network path must not be followed.
    if (scope === 'repo' && (await escapesRepo(repo!.root, file))) return refuse(symlinkWhy);
    // No shell: `codex --version` through execFile, or the npm package's own file for a `.cmd` shim. Not found or unreadable: go on, and on Windows say which version is needed.
    const bin = find('codex');
    const v = bin ? versionNumbers(await codexVersion(bin)) : undefined;
    const min = win ? MIN_CODEX_WIN : MIN_CODEX;
    if (v && (v[0] - min[0] || v[1] - min[1] || v[2] - min[2]) < 0) {
      plan.manual.push(`### Codex CLI hook\n\nNot changed: this Codex CLI is ${v.join('.')}, and hooks for file edits need ${min.join('.')} or newer. Update Codex, then set up again.`);
      return plan;
    }
    let exclude: Change | undefined; // offered only once the hooks file itself passes every check below
    if (scope === 'repo') {
      const k = await keepOutOfGit(repo!, REPO_FILE, 'git tracks this file, so teammates would get the hook; choose "All projects" instead');
      if ('why' in k) return refuse(k.why);
      exclude = k.exclude;
    }
    await utf8Only(file); // a file that is not UTF-8 text is never rewritten: the catch below gives the manual step
    const before = await read(file);
    let data: any = {};
    let indent: string | number = 2;
    if (before?.trim()) {
      try {
        data = JSON.parse(before);
      } catch {
        return refuse('the file is not plain JSON (comments, a syntax error or a byte order mark)');
      }
      if (!isObj(data)) return refuse('the file is not a JSON object');
      indent = /^[ \t]+(?=")/m.exec(before)?.[0] ?? 2; // keep the file's own indent
    }
    if (data.hooks == null) data.hooks = {};
    if (!isObj(data.hooks) || (data.hooks.PostToolUse != null && !Array.isArray(data.hooks.PostToolUse))) {
      return refuse('its "hooks" section has an unexpected shape');
    }
    const list: any[] = (data.hooks.PostToolUse ??= []);
    const rr = scope === 'repo' ? repo!.root : undefined;
    const hand = rr && handWhy(list, rr);
    if (hand) return refuse(`the Node.js path in the hook already there was not checked: ${hand}. Check it, or remove that entry, then run setup again`, true);
    if (exclude) plan.changes.push(exclude);
    if (list.some(hasOurs) && !list.some((e) => hasOurs(e) && e.hooks.some((h: any) => staleHook(h, rr)))) return plan; // already set up, and its Node still exists
    // Replace our entry whose Node is gone (#47); the user's own hooks, in the same entry or beside it, stay.
    const kept = list.flatMap((e: any) => {
      if (!hasOurs(e)) return [e];
      const hooks = e.hooks.filter((h: any) => !staleHook(h, rr));
      return hooks.length ? [{ ...e, hooks }] : [];
    });
    data.hooks.PostToolUse = kept.some(hasOurs) ? kept : [...kept, entry(command, commandWindows)];
    // A user-scope symlink (dotfile manager) is followed on write; the preview says where it leads.
    const real = scope === 'user' ? await realpath(file).catch(() => file) : file;
    plan.changes.push({
      label: `Codex CLI hook in ${file}${real !== file ? ` (symlink to ${real})` : ''}`,
      file,
      before,
      after: JSON.stringify(data, null, indent) + '\n',
      mode: 0o600,
      root: scope === 'repo' ? repo!.root : undefined,
      needs: exclude,
    });
    plan.manual.push(trustNote(scope));
    if (win && !v) plan.manual.push(`### Codex CLI version\n\nWhoPrompted could not read the Codex CLI version. On Windows, hooks need Codex ${MIN_CODEX_WIN.join('.')} or newer.`);
  } catch (e: any) {
    plan.changes = [];
    plan.manual = [];
    return refuse(`could not read it: ${e?.message ?? e}`);
  }
  return plan;
}

// Status rows: the hooks files that can hold our PostToolUse entry. Codex's own trust is not readable, so an installed row always says what is left to do.
async function status(repo: Repo | undefined, mayRun: MayRun): Promise<Status[]> {
  const out: Status[] = [];
  const detected = existsSync(codexDir()); // files only: the test sandbox and a PATH shim must not add rows
  const files: [Item, string, string, string][] = [
    ['codex-user', 'Codex CLI: all projects', codexFiles()[0], 'hook script; Codex runs it only once you trust it with /hooks in Codex, which WhoPrompted cannot see'],
    ...(repo
      ? [
          ['codex-repo', 'Codex CLI: this repository', codexFiles(repo)[1], 'hook script; Codex runs it only once you trust it with /hooks, and only in a project you trusted'] as [
            Item,
            string,
            string,
            string,
          ],
        ]
      : []),
  ];
  for (const [id, label, file, form] of files) {
    let ours: any;
    try {
      const list = JSON.parse((await readHook(file, id.endsWith('-user') ? undefined : repo?.root)) ?? '').hooks?.PostToolUse;
      ours = Array.isArray(list) ? list.flatMap((e: any) => (Array.isArray(e?.hooks) ? e.hooks : [])).find((h: any) => typeof h?.command === 'string' && h.command.includes(MARK)) : undefined;
    } catch {}
    const command: string | undefined = ours?.command;
    if (win && ours && typeof ours.commandWindows !== 'string') {
      out.push({ id, label, state: 'broken', detail: `${form}; it has no Windows command, so Codex on Windows runs nothing from it. Set up Codex again to add it` });
    } else if (command || detected) out.push(await entryStatus(id, label, command, form, mayRun, id.endsWith('-user') ? undefined : repo?.root)); // no Codex here and no hook: no row to show
  }
  return out;
}

export const codex: EditorAgent = {
  name: 'Codex CLI',
  slug: 'codex',
  cli: 'codex',
  get dir() {
    return codexDir(); // absolute: honours CODEX_HOME
  },
  resume: {
    id: UUID,
    lower: true,
    args: (id) => ['resume', id],
    pkg: '@openai/codex',
    where: () => join(codexDir(), 'sessions'),
    // <sessions>/<year>/<month>/<day>/rollout-<time>-<id>.jsonl, or .jsonl.zst once Codex compresses it
    exists: (id) => hasFile(join(codexDir(), 'sessions'), 3, (n) => n.endsWith(`-${id}.jsonl`) || n.endsWith(`-${id}.jsonl.zst`)),
  },
  setup: {
    files: codexFiles,
    hasHook: claudeHasHook, // same hooks.json shape: a PostToolUse entry whose command holds our marker
    choices: (repo) => [
      { label: 'All projects', description: codexFiles()[0], scope: 'user' },
      ...(repo ? [{ label: 'This repository only', description: join(basename(repo.root), REPO_FILE) + ' (not committed; Codex loads it only in a trusted project)', scope: 'repo' as Scope }] : []),
    ],
    plan: planCodex,
    manual: () => '',
    removeManual: () => '',
    status,
    removes: (item, repo) =>
      item === 'codex-user' ? { file: codexFiles()[0], kind: 'codex' } : item === 'codex-repo' && repo ? { file: join(repo.root, REPO_FILE), kind: 'codex', root: repo.root } : undefined,
    kind: 'codex',
    kindOf: (file) => (basename(file) === 'hooks.json' ? 'codex' : undefined),
    strip: stripClaude,
    empty: (after) => after.trim() === '{}',
    windows: true, // no shell and no git: the `commandWindows` line, the version read from the npm package and the git-free check (ADR 0034)
  },
};

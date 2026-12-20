// Claude Code's editor part (ADR 0017): display name, detection, how its session is resumed, setup, status and Remove. Windows runs the same setup (ADR 0032).
// No vscode import (dist/uninstall.js uses it). Open session itself (the terminal) stays in session.ts (ADR 0010, 0035).
import { readdirSync, readFileSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, basename, join } from 'node:path';
import { newestFirst } from '../node';
import {
  type Change,
  type EditorAgent,
  entryStatus,
  escapesRepo,
  fence,
  hasFile,
  HOOK_HOME,
  hookLine,
  isObj,
  type Item,
  keepOutOfGit,
  MARK,
  type MayRun,
  nodeGone,
  nodeIn,
  repoNodeWhy,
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

export const OPEN_COMMAND = 'whoprompted.openSession';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LOCAL_SETTINGS = '.claude/settings.local.json';

const entry = (command: string, args?: string[]) => ({ matcher: 'Edit|Write', hooks: [{ type: 'command', command, ...(args && { args }) }] });
// The hook a Windows user pasted by hand under the old manual steps points into the extension's versioned folder (ADR 0032, decision 4).
const LEGACY = /\.whoprompted-\d[^\\/"]*[\\/]dist[\\/]hook\.js/i;
// A WhoPrompted hook: its command or any exec-form argument names the stable hook copy (MARK), or is the old manual Windows path.
const ours = (h: any) => [h?.command, ...(Array.isArray(h?.args) ? h.args : [])].some((s) => typeof s === 'string' && (s.includes(MARK) || LEGACY.test(s)));
const hasOurs = (e: any) => Array.isArray(e?.hooks) && e.hooks.some(ours);
const fwd = (p: string) => p.replace(/\\/g, '/'); // forward slashes: Node and Git Bash accept them, and MARK then matches

// Windows: the exec form (`command` + `args`, no shell) needs Claude Code 2.1.139 or newer. Newest version of each install found on disk, from files only:
// `claude` is never run (ADR 0017). Exec form only if at least one install is found and every one has it; otherwise the Git Bash line.
const ARGS_FROM = '2.1.139';
function execFormOk(): boolean {
  const ls = (d: string) => {
    try {
      return readdirSync(d);
    } catch {
      return [];
    }
  };
  const newest = (vs: string[]) => vs.sort(newestFirst)[0];
  const home = homedir();
  const found: (string | undefined)[] = [newest(ls(join(home, '.local', 'share', 'claude', 'versions')).flatMap((n) => /^\d+\.\d+\.\d+/.exec(n)?.[0] ?? []))];
  if (process.env.APPDATA) {
    try {
      found.push(JSON.parse(readFileSync(join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'package.json'), 'utf8')).version ?? '0');
    } catch {}
  }
  for (const editor of ['.vscode', '.vscode-insiders', '.vscode-oss', '.cursor', '.windsurf']) {
    const names = ls(join(home, editor, 'extensions')).filter((n) => n.startsWith('anthropic.claude-code-'));
    if (names.length) found.push(newest(names.map((n) => /^anthropic\.claude-code-(\d+\.\d+\.\d+)/.exec(n)?.[1] ?? '0')));
  }
  const vs = found.filter((v): v is string => typeof v === 'string');
  return vs.length > 0 && vs.every((v) => newestFirst(v, ARGS_FROM) <= 0);
}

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

// Stale: the old manual Windows line (it points into a versioned folder that goes away), or one whose Node is gone (#47).
const staleHook = (h: any, root?: string) => ours(h) && typeof h?.command === 'string' && (LEGACY.test(h.command) || nodeGone(h.command, root));
// Repository scope (#150, Windows only): why one of our entries names a Node path that must not be touched, or undefined.
const handWhy = (list: any[], root: string) =>
  list
    .flatMap((e) => (Array.isArray(e?.hooks) ? e.hooks : []))
    .filter(ours)
    .map((h: any) => {
      const node = typeof h.command === 'string' ? nodeIn(h.command) : undefined;
      return node && repoNodeWhy(node, root);
    })
    .find(Boolean);

// No entry (#153): the refusal is the Node.js path itself, so the step names the reason and the fix and shows nothing to paste.
const claudeManual = (file: string, why: string, e?: object | null) =>
  `### Claude Code hook\n\nNot changed automatically (${why}).` +
  (e ? `\n\nAdd this to \`${file}\`, merging with any existing \`hooks\` entry:\n\n` + fence('json', JSON.stringify({ hooks: { PostToolUse: [e] } }, null, 2)) : '');

export async function planClaude(node: string, scope: Scope, repo?: Repo): Promise<Plan> {
  const plan: Plan = { changes: [], manual: [] };
  const file = scope === 'user' ? claudeFiles()[0] : join(repo!.root, LOCAL_SETTINGS);
  // Windows (ADR 0032): the exec form when Claude Code takes `args`, else the Git Bash line; both point at the stable copy, with forward slashes.
  const exec = win && execFormOk();
  const hook = fwd(join(HOOK_HOME, 'hook.js'));
  const mine = win ? (exec ? entry(fwd(node), [hook]) : entry(hookLine(fwd(node), false, hook))) : entry(hookLine(node, false));
  const refuse = (why: string, e: object | null = mine) => (plan.manual.push(claudeManual(file, why, e)), plan);
  try {
    // The Git Bash line holds the home folder path in double quotes; a `$` or backtick there would be expanded and capture would silently do nothing (#146).
    // So that one manual step never shows that line (it would fail the same way): it shows the exec form, which has no shell, and says which Claude Code takes it.
    if (win && !exec && !safeNode(hook)) {
      return refuse(
        'the home folder path has characters a shell line cannot hold safely. Update Claude Code to 2.1.139 or later and run setup again. The entry below has no shell line, and works only with Claude Code 2.1.139 or later',
        entry(fwd(node), [hook]),
      );
    }
    // An unsafe Node.js path (#153): a line built from it would fail silently, so no step shows it. Windows has no `"`, `\` or line break after `fwd`.
    if (!exec && !safeNode(win ? fwd(node) : node)) {
      return win
        ? refuse(
            'the Node.js path has characters a shell line cannot hold safely: `$` or a backtick. Install Node.js at a path without them, or update Claude Code to 2.1.139 or later, then run setup again. The entry below has no shell line, and works only with Claude Code 2.1.139 or later',
            entry(fwd(node), [hook]),
          )
        : refuse(
            'the Node.js path has characters a shell line cannot hold safely: `"`, `$`, a backtick, `\\` or a line break. Install Node.js at a path without them, then run setup again',
            null, // no entry: it would hold the unsafe path
          );
    }
    let exclude: Change | undefined; // offered only once the settings file itself passes every check below
    if (scope === 'repo') {
      const k = await keepOutOfGit(repo!, LOCAL_SETTINGS, 'git tracks this file, so teammates without WhoPrompted would get the hook');
      if ('why' in k) return refuse(k.why);
      exclude = k.exclude;
    }
    if (scope === 'repo' && (await escapesRepo(repo!.root, file))) return refuse(symlinkWhy);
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
    if (hand) return refuse(`the Node.js path in the hook already there was not checked: ${hand}. Check it, or remove that entry, then run setup again`, null);
    if (exclude) plan.changes.push(exclude);
    if (list.some(hasOurs) && !list.some((e) => hasOurs(e) && e.hooks.some((h: any) => staleHook(h, rr)))) return plan; // already set up, and its Node still exists
    // Replace our entry whose Node is gone (#47); the user's own hooks, in the same entry or beside it, stay.
    const kept = list.flatMap((e: any) => {
      if (!hasOurs(e)) return [e];
      const hooks = e.hooks.filter((h: any) => !staleHook(h, rr));
      return hooks.length ? [{ ...e, hooks }] : [];
    });
    data.hooks.PostToolUse = kept.some(hasOurs) ? kept : [...kept, mine];
    // A user-scope symlink (dotfile manager) is followed on write; the preview says where it leads.
    const real = scope === 'user' ? await realpath(file).catch(() => file) : file;
    plan.changes.push({
      label: `Claude Code hook in ${file}${real !== file ? ` (symlink to ${real})` : ''}`,
      file,
      before,
      after: JSON.stringify(data, null, indent) + '\n',
      mode: 0o600,
      root: scope === 'repo' ? repo!.root : undefined,
      needs: exclude,
    });
  } catch (e: any) {
    plan.changes = [];
    return refuse(`could not read it: ${e?.message ?? e}`);
  }
  return plan;
}

// Each strip returns the text without our part, or undefined if there is none (or the file is not what we expect).
export function stripClaude(text: string): string | undefined {
  try {
    const data = JSON.parse(text);
    const list = data?.hooks?.PostToolUse;
    if (!isObj(data) || !Array.isArray(list) || !list.some(hasOurs)) return;
    const kept = list.flatMap((e: any) => {
      if (!hasOurs(e)) return [e];
      const hooks = e.hooks.filter((h: any) => !ours(h));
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

// Status rows: the settings files that can hold our PostToolUse entry.
async function status(repo: Repo | undefined, mayRun: MayRun): Promise<Status[]> {
  const out: Status[] = [];
  const claudes: [Item, string, string][] = [
    ['claude-user', 'Claude Code: all projects', claudeFiles()[0]],
    ...(repo ? [['claude-repo', 'Claude Code: this repository', claudeFiles(repo)[1]] as [Item, string, string]] : []),
  ];
  for (const [id, label, file] of claudes) {
    let command: string | undefined;
    try {
      const list = JSON.parse((await readHook(file, id.endsWith('-user') ? undefined : repo?.root)) ?? '').hooks?.PostToolUse;
      command = Array.isArray(list) ? list.flatMap((e: any) => (Array.isArray(e?.hooks) ? e.hooks : [])).find(ours)?.command : undefined;
    } catch {}
    out.push(await entryStatus(id, label, command, 'hook script', mayRun, id.endsWith('-user') ? undefined : repo?.root));
  }
  return out;
}

export const claudeCode: EditorAgent = {
  name: 'Claude Code',
  slug: 'claude-code',
  cli: 'claude',
  ext: 'anthropic.claude-code',
  get dir() {
    return claudeDir(); // absolute: honours CLAUDE_CONFIG_DIR (#49)
  },
  resume: {
    id: UUID,
    lower: true,
    args: (id) => ['--resume', id],
    pkg: '@anthropic-ai/claude-code',
    where: () => join(claudeDir(), 'projects'),
    exists: (id) => hasFile(join(claudeDir(), 'projects'), 1, (n) => n === `${id}.jsonl`),
  },
  setup: {
    files: claudeFiles,
    hasHook: claudeHasHook,
    choices: (repo) => [
      { label: 'All projects', description: claudeFiles()[0], scope: 'user' },
      ...(repo ? [{ label: 'This repository only', description: join(basename(repo.root), '.claude/settings.local.json') + ' (not committed)', scope: 'repo' as Scope }] : []),
    ],
    plan: planClaude,
    manual: () => '', // nothing is manual: setup, status and Remove run on every operating system (ADR 0032)
    removeManual: () => '',
    status,
    removes: (item, repo) =>
      item === 'claude-user' ? { file: claudeFiles()[0], kind: 'claude' } : item === 'claude-repo' && repo ? { file: join(repo.root, LOCAL_SETTINGS), kind: 'claude', root: repo.root } : undefined,
    kind: 'claude',
    kindOf: (file) => {
      const b = basename(file);
      return b === 'settings.json' || b === 'settings.local.json' ? 'claude' : undefined;
    },
    strip: stripClaude,
    empty: (after) => after.trim() === '{}',
    windows: true,
  },
};

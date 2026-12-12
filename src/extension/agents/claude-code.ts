// Claude Code's editor part (ADR 0017): display name, detection, the hover's session action, setup, status, Remove and the Windows manual step.
// No vscode import (dist/uninstall.js uses it). Open session itself (the terminal) stays in session.ts (ADR 0010).
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, basename, join } from 'node:path';
import {
  addLine,
  type Change,
  type EditorAgent,
  entryStatus,
  escapesRepo,
  fence,
  git,
  gitPath,
  hookLine,
  isObj,
  type Item,
  MARK,
  type MayRun,
  nodeGone,
  type Plan,
  read,
  type Repo,
  safeNode,
  type Scope,
  type Status,
  symlinkWhy,
  win,
} from '../setup';

export const OPEN_COMMAND = 'whoprompted.openSession';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LOCAL_SETTINGS = '.claude/settings.local.json';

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

const staleHook = (h: any) => typeof h?.command === 'string' && h.command.includes(MARK) && nodeGone(h.command);

const claudeManual = (file: string, why: string, command: string) =>
  `### Claude Code hook\n\nNot changed automatically (${why}).\n\nAdd this to \`${file}\`, merging with any existing \`hooks\` entry:\n\n` +
  fence('json', JSON.stringify({ hooks: { PostToolUse: [entry(command)] } }, null, 2));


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

// Status rows: the settings files that can hold our PostToolUse entry.
async function status(repo: Repo | undefined, mayRun: MayRun): Promise<Status[]> {
  const out: Status[] = [];
  const ours = (c: unknown): c is string => typeof c === 'string' && (win ? c.includes('whoprompted') && c.includes('hook.js') : c.includes(MARK));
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
    out.push(await entryStatus(id, label, command, 'hook script', mayRun));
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
  openCommand: (session) => (UUID.test(session) ? OPEN_COMMAND : undefined),
  setup: {
    files: claudeFiles,
    hasHook: claudeHasHook,
    choices: (repo) => [
      { label: 'All projects', description: claudeFiles()[0], scope: 'user' },
      ...(repo ? [{ label: 'This repository only', description: join(basename(repo.root), '.claude/settings.local.json') + ' (not committed)', scope: 'repo' as Scope }] : []),
    ],
    plan: planClaude,
    manual: (scope, repo, command) => claudeManual(scope === 'user' ? claudeFiles()[0] : join(repo?.root ?? '<repo>', LOCAL_SETTINGS), 'Windows', command),
    removeManual: () =>
      `- in \`${claudeFiles()[0].replace(homedir(), '~')}\` or \`<repo>/.claude/settings.local.json\`: the \`PostToolUse\` entry whose command runs WhoPrompted's \`hook.js\``,
    status,
    removes: (item, repo) =>
      item === 'claude-user'
        ? { file: claudeFiles()[0], kind: 'claude' }
        : item === 'claude-repo' && repo
          ? { file: join(repo.root, LOCAL_SETTINGS), kind: 'claude', root: repo.root }
          : undefined,
    kind: 'claude',
    kindOf: (file) => {
      const b = basename(file);
      return b === 'settings.json' || b === 'settings.local.json' ? 'claude' : undefined;
    },
    strip: stripClaude,
    empty: (after) => after.trim() === '{}',
  },
};

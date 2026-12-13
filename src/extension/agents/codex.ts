// Codex CLI's editor part (ADR 0017, 0027): display name, detection, setup into hooks.json only (never config.toml), status and Remove. macOS and Linux only.
// No vscode import (dist/uninstall.js uses it). Codex keeps Copy session ID: no openCommand (#87).
import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { find, versionOf } from '../node';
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
import { claudeHasHook, stripClaude } from './claude-code';

const REPO_FILE = '.codex/hooks.json';
export const MIN_CODEX = [0, 124, 0]; // the first release whose notes call hooks stable and list them for apply_patch edits (0.124.0)

const entry = (command: string) => ({ matcher: 'apply_patch', hooks: [{ type: 'command', command }] });
const hasOurs = (e: any) => Array.isArray(e?.hooks) && e.hooks.some((h: any) => typeof h?.command === 'string' && h.command.includes(MARK));
const staleHook = (h: any) => typeof h?.command === 'string' && h.command.includes(MARK) && nodeGone(h.command);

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

const codexManual = (file: string, why: string, command: string) =>
  `### Codex CLI hook\n\nNot changed automatically (${why}).\n\nAdd this to \`${file}\`, merging with any existing \`hooks\` entry:\n\n` +
  fence('json', JSON.stringify({ hooks: { PostToolUse: [entry(command)] } }, null, 2));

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
  const refuse = (why: string) => (plan.manual.push(codexManual(file, why, command)), plan);
  try {
    if (!safeNode(node)) return refuse('the Node.js path has characters a shell line cannot hold safely');
    // No shell: `codex --version` through execFile. Not found or unreadable: go on, the status row still tells the user what to check.
    const bin = find('codex');
    const v = bin ? versionNumbers(await versionOf(bin)) : undefined;
    if (v && (v[0] - MIN_CODEX[0] || v[1] - MIN_CODEX[1] || v[2] - MIN_CODEX[2]) < 0) {
      plan.manual.push(`### Codex CLI hook\n\nNot changed: this Codex CLI is ${v.join('.')}, and hooks for file edits need ${MIN_CODEX.join('.')} or newer. Update Codex, then set up again.`);
      return plan;
    }
    let exclude: Change | undefined; // offered only once the hooks file itself passes every check below
    if (scope === 'repo') {
      if ((await git(repo!.root, 'ls-files', '--error-unmatch', '--', REPO_FILE)).ok) {
        return refuse('git tracks this file, so teammates would get the hook; choose "All projects" instead');
      }
      if (!(await git(repo!.root, 'check-ignore', '-q', '--', REPO_FILE)).ok) {
        const ex = await gitPath(repo!.root, 'info/exclude');
        const exBefore = await read(ex);
        exclude = { label: `Keep ${REPO_FILE} out of git (info/exclude, not committed)`, file: ex, before: exBefore, after: addLine(exBefore, '/' + REPO_FILE) };
      }
      if (await escapesRepo(repo!.root, file)) return refuse(symlinkWhy);
    }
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
      label: `Codex CLI hook in ${file}${real !== file ? ` (symlink to ${real})` : ''}`,
      file,
      before,
      after: JSON.stringify(data, null, indent) + '\n',
      mode: 0o600,
      root: scope === 'repo' ? repo!.root : undefined,
    });
    plan.manual.push(trustNote(scope));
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
    let command: string | undefined;
    try {
      const list = JSON.parse((await read(file)) ?? '').hooks?.PostToolUse;
      command = Array.isArray(list)
        ? list
            .flatMap((e: any) => (Array.isArray(e?.hooks) ? e.hooks : []))
            .map((h: any) => h?.command)
            .find((c: unknown): c is string => typeof c === 'string' && c.includes(MARK))
        : undefined;
    } catch {}
    if (command || detected) out.push(await entryStatus(id, label, command, form, mayRun)); // no Codex here and no hook: no row to show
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
  // Windows: no setup, so Codex stays a detected, not selectable row (#88). Nothing below is reached there.
  setup: win
    ? undefined
    : {
        files: codexFiles,
        hasHook: claudeHasHook, // same hooks.json shape: a PostToolUse entry whose command holds our marker
        choices: (repo) => [
          { label: 'All projects', description: codexFiles()[0], scope: 'user' },
          ...(repo
            ? [{ label: 'This repository only', description: join(basename(repo.root), REPO_FILE) + ' (not committed; Codex loads it only in a trusted project)', scope: 'repo' as Scope }]
            : []),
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
      },
};

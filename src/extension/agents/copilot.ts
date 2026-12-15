// GitHub Copilot's editor part (ADR 0017, 0029): display name, detection, setup of WhoPrompted's own hook file at three scopes (personal, local-only, committed), status and Remove.
// Every entry calls the per-machine launcher (a script on macOS and Linux, a one-line Node path file on Windows, ADR 0033), so no committed file holds a path or name from the user's machine (ADR 0029).
// No vscode import (dist/uninstall.js uses it). Its session is resumed with `copilot --resume=<id>` (ADR 0035).
import { accessSync, constants, existsSync } from 'node:fs';
import { chmod, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { copilotHome } from '../../hooks/agents/copilot';
import { UUID } from './claude-code';
import {
  type Change,
  type EditorAgent,
  escapesRepo,
  fence,
  fileThere,
  HOOK_HOME,
  isObj,
  type Item,
  keepOutOfGit,
  local,
  read,
  readHook,
  type Plan,
  type Repo,
  safeNode,
  type Scope,
  type Status,
  symlinkWhy,
  utf8Only,
  win,
} from '../setup';

export const LAUNCHER = join(HOOK_HOME, win ? 'copilot.node' : 'copilot.sh'); // Windows: ADR 0033 decision 3
export const LAUNCHER_MARK = 'Written by WhoPrompted';
const SHARED_FILE = '.github/hooks/whoprompted.json'; // committed
const LOCAL_FILE = '.github/hooks/whoprompted.local.json'; // kept out of git
// Assumption (AC1): Copilot reads every *.json under <home>/hooks for all projects, and under .github/hooks for a repository.
export const personalFile = () => join(copilotHome(), 'hooks', 'whoprompted.json');
export const copilotFiles = (repo?: Repo) => [personalFile(), ...(repo ? [join(repo.root, LOCAL_FILE), join(repo.root, SHARED_FILE)] : [])];

// The line every Copilot entry holds, at every scope: guarded, silent, never a failure, and nothing from this machine.
export const COPILOT_LINE = '[ -x "$HOME/.whoprompted/copilot.sh" ] && "$HOME/.whoprompted/copilot.sh" || true';

// Windows (ADR 0033 decision 2): no script file, so the default script policy cannot block it. Fixed text, nothing from the machine; it reads the Node path from copilot.node.
// It must keep: no $input and nothing piped into Node, no double quotes, no && or || (Windows PowerShell 5.1), and silence with exit code 0 on every failure.
export const COPILOT_PS_LINE = String.raw`$ErrorActionPreference = 'Stop'; try { if ($env:USERPROFILE) { $d = $env:USERPROFILE + '\.whoprompted'; $n = Get-Content -LiteralPath ($d + '\copilot.node') -Encoding UTF8 -TotalCount 1; if ((Test-Path -LiteralPath $n) -and (Test-Path -LiteralPath ($d + '\hook.js'))) { & $n ($d + '\hook.js') copilot } } } catch { }; exit 0`;

// The launcher: this machine's Node, guarded, then hook.js with the agent's name. Rewritten at start-up with the current Node.
// Windows: line 1 is the Node path, line 2 our mark.
export const launcher = (node: string) =>
  win
    ? `${node}\n${LAUNCHER_MARK}. WhoPrompted's capture for GitHub Copilot reads the Node.js path on line 1. Delete this file to stop capture.\n`
    : `#!/bin/sh\n# ${LAUNCHER_MARK}. Runs WhoPrompted's capture for GitHub Copilot with this machine's Node.js. Delete this file to stop capture.\n` +
      `[ -x "${node}" ] || exit 0\n[ -f "$HOME/.whoprompted/hook.js" ] || exit 0\nexec "${node}" "$HOME/.whoprompted/hook.js" copilot\n`;

// Both commands on every OS, so a committed file written anywhere works for teammates on Windows, macOS and Linux (ADR 0033 decision 1).
const entry = () => ({ type: 'command', bash: COPILOT_LINE, powershell: COPILOT_PS_LINE, timeoutSec: 10 });
const hasOurs = (e: any) => (typeof e?.bash === 'string' && e.bash.includes('.whoprompted/copilot.sh')) || (typeof e?.powershell === 'string' && e.powershell.includes('copilot.node'));
// Windows (ADR 0033): "set up" means the `powershell` field is exactly our line; elsewhere only the `bash` line counts (an older committed file stays as it is).
const current = (e: any) => (win ? e.powershell === COPILOT_PS_LINE : e.bash === COPILOT_LINE);
// A Windows path the launcher can hold: not a network or device path (a stat of one sends the user's NTLM credentials), no line break. `safeNode` is a shell-quoting rule and would refuse every backslash.
const nodeOk = (node: string) => (win ? !!local(node) && isAbsolute(node) && !/[\r\n]/.test(node) : safeNode(node));
const ours = (list: unknown) => Array.isArray(list) && list.some(hasOurs);

const fileOf = (scope: Scope, repo?: Repo) => (scope === 'user' ? personalFile() : join(repo!.root, scope === 'commit' ? SHARED_FILE : LOCAL_FILE));

const copilotManual = (file: string, why: string) =>
  `### GitHub Copilot hook\n\nNot changed automatically (${why}).\n\nCreate or merge into \`${file}\`:\n\n` + fence('json', JSON.stringify({ version: 1, hooks: { postToolUse: [entry()] } }, null, 2));

async function planCopilot(node: string, scope: Scope, repo?: Repo): Promise<Plan> {
  const plan: Plan = { changes: [], manual: [] };
  const file = fileOf(scope, repo);
  const refuse = (why: string) => ((plan.changes = []), plan.manual.push(copilotManual(file, why)), plan);
  try {
    if (!nodeOk(node)) return refuse(win ? 'the Node.js path is a network or device path' : 'the Node.js path has characters a shell line cannot hold safely');
    // Before the first read: a committed symlink to a network path must not be opened (AC10).
    if (scope !== 'user' && (await escapesRepo(repo!.root, file))) return refuse(symlinkWhy);
    await utf8Only(file); // a file that is not UTF-8 text is never rewritten: the catch below gives the manual step
    const before = await read(file);
    let data: any = { version: 1 };
    let indent: string | number = 2;
    if (before?.trim()) {
      try {
        data = JSON.parse(before);
      } catch {
        return refuse('the file is not plain JSON (comments, a syntax error or a byte order mark)');
      }
      if (!isObj(data)) return refuse('the file is not a JSON object');
      indent = /^[ \t]+(?=")/m.exec(before)?.[0] ?? 2;
    }
    if (data.hooks == null) data.hooks = {};
    if (!isObj(data.hooks) || (data.hooks.postToolUse != null && !Array.isArray(data.hooks.postToolUse))) return refuse('its "hooks" section has an unexpected shape');
    // The launcher first: it is the only thing a teammate with a pulled committed entry needs (AC8), and it changes no repository file.
    const have = await read(LAUNCHER);
    if (have !== launcher(node)) plan.changes.push({ label: `Copilot launcher ${LAUNCHER} (this machine only, never committed)`, file: LAUNCHER, before: have, after: launcher(node), mode: 0o755 });
    let exclude: Change | undefined;
    if (scope === 'repo') {
      const k = await keepOutOfGit(repo!, LOCAL_FILE, 'git tracks this file, so teammates would get the hook; choose another scope');
      if ('why' in k) return refuse(k.why);
      exclude = k.exclude;
    }
    if (exclude) plan.changes.push(exclude);
    const list: any[] = (data.hooks.postToolUse ??= []);
    if (list.some(hasOurs) && list.filter(hasOurs).every(current)) return plan; // already set up (a teammate's pulled entry: the launcher is all they need)
    // Windows, an older entry: only the `powershell` field is added, in place; `bash` and every other hook stay as they are (AC7).
    data.hooks.postToolUse = win && list.some(hasOurs) ? list.map((e) => (hasOurs(e) ? { ...e, powershell: COPILOT_PS_LINE } : e)) : [...list.filter((e) => !hasOurs(e)), entry()];
    plan.changes.push({
      label: scope === 'commit' ? `Copilot hook in ${file}: a file you will commit and share with your team` : `Copilot hook in ${file}`,
      file,
      before,
      after: JSON.stringify(data, null, indent) + '\n',
      mode: 0o644,
      commit: scope === 'commit' ? true : undefined,
      root: scope === 'user' ? undefined : repo!.root,
      needs: exclude,
    });
    if (scope === 'commit')
      plan.manual.push(
        '### Commit the Copilot hook file\n\n' +
          `\`${SHARED_FILE}\` holds no path or name from this machine. A teammate gets capture from it only after they set up Copilot in WhoPrompted on their own machine; for everyone else it does nothing.`,
      );
  } catch (e: any) {
    return refuse(`could not read it: ${e?.message ?? e}`);
  }
  return plan;
}

// Rewrites the launcher with the current Node when it is ours and the Node changed (start-up, like hook.js). Never creates it: only an approved setup does.
export async function syncLauncher(node: string): Promise<void> {
  if (!nodeOk(node)) return;
  const have = await read(LAUNCHER);
  if (have === undefined || !have.includes(LAUNCHER_MARK) || have === launcher(node)) return;
  const tmp = `${LAUNCHER}.${process.pid}.tmp`;
  await writeFile(tmp, launcher(node), { mode: 0o755 });
  await chmod(tmp, 0o755);
  await rename(tmp, LAUNCHER);
}

async function status(repo: Repo | undefined): Promise<Status[]> {
  const out: Status[] = [];
  const detected = existsSync(copilotHome());
  const files: [Item, string, string][] = [
    ['copilot-user', 'GitHub Copilot: all projects', copilotFiles()[0]],
    ...(repo
      ? [
          ['copilot-repo', 'GitHub Copilot: this repository (not committed)', copilotFiles(repo)[1]] as [Item, string, string],
          ['copilot-shared', 'GitHub Copilot: this repository (committed, shared)', copilotFiles(repo)[2]] as [Item, string, string],
        ]
      : []),
  ];
  const text = await read(LAUNCHER).catch(() => undefined);
  const node = text && (win ? local(text.split(/\r?\n/)[0]) : /^\[ -x "([^"]+)" \]/m.exec(text)?.[1]); // read from our own launcher, never from a repository file
  const why = !text
    ? 'no launcher on this machine yet (set up GitHub Copilot here)'
    : !node || !executable(node)
      ? `the Node.js the launcher points to${node ? ` (${node})` : ''} is gone`
      : !existsSync(join(HOOK_HOME, 'hook.js'))
        ? `${join(HOOK_HOME, 'hook.js')} is missing (open the editor again to restore it)`
        : undefined;
  for (const [id, label, file] of files) {
    let there = false;
    let noWin = false; // Windows: an entry without our exact `powershell` line runs nothing there (an older committed file)
    try {
      const list = JSON.parse((await readHook(file, id.endsWith('-user') ? undefined : repo?.root)) ?? '').hooks?.postToolUse;
      there = ours(list);
      noWin = win && there && !list.filter(hasOurs).every(current);
    } catch {}
    if (there || detected) {
      const form = 'hook file calling the per-machine launcher';
      const fix = id === 'copilot-shared' ? ' (you will commit the change)' : '';
      out.push(
        !there
          ? { id, label, state: 'not installed', detail: '' }
          : noWin
            ? { id, label, state: 'broken', detail: `${form}; it has no working Windows command, so Copilot on Windows runs nothing from it. Choose setup for this scope again to add it${fix}` }
            : why
              ? { id, label, state: 'broken', detail: `${form}; ${why}` }
              : { id, label, state: 'installed', detail: form },
      );
    }
  }
  return out;
}
const executable = (p: string) => {
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

// Our entry out of the file, the rest byte for byte as JSON.stringify keeps it. Undefined if there is none.
function strip(text: string): string | undefined {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const list = data?.hooks?.postToolUse;
  if (!isObj(data) || !Array.isArray(list) || !list.some(hasOurs)) return;
  const rest = list.filter((e) => !hasOurs(e));
  if (rest.length) data.hooks.postToolUse = rest;
  else delete data.hooks.postToolUse;
  if (!Object.keys(data.hooks).length) delete data.hooks;
  return JSON.stringify(data, null, /^[ \t]+(?=")/m.exec(text)?.[0] ?? 2) + '\n';
}

export const copilot: EditorAgent = {
  name: 'GitHub Copilot',
  slug: 'copilot',
  cli: 'copilot',
  ext: 'github.copilot-chat',
  resume: {
    id: UUID,
    lower: true,
    args: (id) => [`--resume=${id}`],
    pkg: '@github/copilot',
    where: () => join(copilotHome(), 'session-state'),
    // The folder alone is not enough: most hold no conversation. VS Code agent mode writes here too, but whether the CLI resumes it is unconfirmed (#127).
    exists: (id) => fileThere(join(copilotHome(), 'session-state', id, 'events.jsonl')),
  },
  setup: {
    files: copilotFiles,
    hasHook: (text) => !!text && text.includes(win ? 'copilot.node' : '.whoprompted/copilot.sh'), // Windows: an older committed file does not count (ADR 0033)
    choices: (repo) => [
      { label: 'All projects', description: personalFile(), scope: 'user' },
      ...(repo
        ? [
            { label: 'This repository only', description: join(basename(repo.root), LOCAL_FILE) + ' (not committed)', scope: 'repo' as Scope },
            { label: 'This repository, committed for your team', description: join(basename(repo.root), SHARED_FILE) + ' (you will commit and share this file)', scope: 'commit' as Scope },
          ]
        : []),
    ],
    plan: planCopilot,
    manual: () => '',
    removeManual: () => '',
    status,
    // A committed file's removal is a change the user will commit; uninstall never touches it (kindOf below).
    removes: (item, repo) =>
      item === 'copilot-user'
        ? { file: personalFile(), kind: 'copilot' }
        : item === 'copilot-repo' && repo
          ? { file: copilotFiles(repo)[1], kind: 'copilot', root: repo.root }
          : item === 'copilot-shared' && repo
            ? { file: copilotFiles(repo)[2], kind: 'copilot', root: repo.root, commit: true }
            : undefined,
    kind: 'copilot',
    // The committed file (under .github/hooks, fixed name) is skipped: harmless per AC8, and no teammate sees a git change when one person uninstalls.
    kindOf: (file) => {
      const b = basename(file);
      const inHooks = basename(dirname(file)) === 'hooks';
      if (b === 'whoprompted.local.json' && inHooks) return 'copilot';
      return b === 'whoprompted.json' && inHooks && basename(dirname(dirname(file))) !== '.github' ? 'copilot' : undefined;
    },
    strip,
    empty: (after) => {
      try {
        return Object.keys(JSON.parse(after)).every((k) => k === 'version');
      } catch {
        return false;
      }
    },
    whole: true,
    windows: true, // no shell and no git: the Windows command, the launcher file and the git-free check (ADR 0033)
  },
};

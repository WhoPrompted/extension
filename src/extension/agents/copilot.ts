// GitHub Copilot's editor part (ADR 0017, 0029): display name, detection, setup of WhoPrompted's own hook file at three scopes (personal, local-only, committed), status and Remove.
// macOS and Linux only. Every entry calls the per-machine launcher, so no committed file holds a path or name from the user's machine (ADR 0029).
// No vscode import (dist/uninstall.js uses it). Copilot keeps Copy session ID: no openCommand.
import { accessSync, constants, existsSync } from 'node:fs';
import { chmod, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { copilotHome } from '../../hooks/agents/copilot';
import {
  addLine,
  type Change,
  type EditorAgent,
  escapesRepo,
  fence,
  git,
  gitPath,
  HOOK_HOME,
  isObj,
  type Item,
  read,
  type Plan,
  type Repo,
  safeNode,
  type Scope,
  type Status,
  symlinkWhy,
  win,
} from '../setup';

export const LAUNCHER = join(HOOK_HOME, 'copilot.sh');
export const LAUNCHER_MARK = 'Written by WhoPrompted';
const SHARED_FILE = '.github/hooks/whoprompted.json'; // committed
const LOCAL_FILE = '.github/hooks/whoprompted.local.json'; // kept out of git
// Assumption (AC1): Copilot reads every *.json under <home>/hooks for all projects, and under .github/hooks for a repository.
export const personalFile = () => join(copilotHome(), 'hooks', 'whoprompted.json');
export const copilotFiles = (repo?: Repo) => [personalFile(), ...(repo ? [join(repo.root, LOCAL_FILE), join(repo.root, SHARED_FILE)] : [])];

// The line every Copilot entry holds, at every scope: guarded, silent, never a failure, and nothing from this machine.
export const COPILOT_LINE = '[ -x "$HOME/.whoprompted/copilot.sh" ] && "$HOME/.whoprompted/copilot.sh" || true';

// The launcher: this machine's Node, guarded, then hook.js with the agent's name. Rewritten at start-up with the current Node.
export const launcher = (node: string) =>
  `#!/bin/sh\n# ${LAUNCHER_MARK}. Runs WhoPrompted's capture for GitHub Copilot with this machine's Node.js. Delete this file to stop capture.\n` +
  `[ -x "${node}" ] || exit 0\n[ -f "$HOME/.whoprompted/hook.js" ] || exit 0\nexec "${node}" "$HOME/.whoprompted/hook.js" copilot\n`;

const entry = () => ({ type: 'command', bash: COPILOT_LINE, timeoutSec: 10 });
const hasOurs = (e: any) => typeof e?.bash === 'string' && e.bash.includes('.whoprompted/copilot.sh');
const ours = (list: unknown) => Array.isArray(list) && list.some(hasOurs);

const fileOf = (scope: Scope, repo?: Repo) => (scope === 'user' ? personalFile() : join(repo!.root, scope === 'commit' ? SHARED_FILE : LOCAL_FILE));

const copilotManual = (file: string, why: string) =>
  `### GitHub Copilot hook\n\nNot changed automatically (${why}).\n\nCreate or merge into \`${file}\`:\n\n` +
  fence('json', JSON.stringify({ version: 1, hooks: { postToolUse: [entry()] } }, null, 2));

async function planCopilot(node: string, scope: Scope, repo?: Repo): Promise<Plan> {
  const plan: Plan = { changes: [], manual: [] };
  const file = fileOf(scope, repo);
  const refuse = (why: string) => ((plan.changes = []), plan.manual.push(copilotManual(file, why)), plan);
  try {
    if (!safeNode(node)) return refuse('the Node.js path has characters a shell line cannot hold safely');
    const before = await read(file);
    let data: any = { version: 1 };
    let indent: string | number = 2;
    if (before?.trim()) {
      try {
        data = JSON.parse(before);
      } catch {
        return refuse('the file is not plain JSON (comments or a syntax error)');
      }
      if (!isObj(data)) return refuse('the file is not a JSON object');
      indent = /^[ \t]+(?=")/m.exec(before)?.[0] ?? 2;
    }
    if (data.hooks == null) data.hooks = {};
    if (!isObj(data.hooks) || (data.hooks.postToolUse != null && !Array.isArray(data.hooks.postToolUse))) return refuse('its "hooks" section has an unexpected shape');
    // The launcher first: it is the only thing a teammate with a pulled committed entry needs (AC8), and it changes no repository file.
    const have = await read(LAUNCHER);
    if (have !== launcher(node))
      plan.changes.push({ label: `Copilot launcher ${LAUNCHER} (this machine only, never committed)`, file: LAUNCHER, before: have, after: launcher(node), mode: 0o755 });
    let exclude: Change | undefined;
    if (scope === 'repo') {
      if ((await git(repo!.root, 'ls-files', '--error-unmatch', '--', LOCAL_FILE)).ok) return refuse('git tracks this file, so teammates would get the hook; choose another scope');
      if (!(await git(repo!.root, 'check-ignore', '-q', '--', LOCAL_FILE)).ok) {
        const ex = await gitPath(repo!.root, 'info/exclude');
        const exBefore = await read(ex);
        exclude = { label: `Keep ${LOCAL_FILE} out of git (info/exclude, not committed)`, file: ex, before: exBefore, after: addLine(exBefore, '/' + LOCAL_FILE) };
      }
    }
    if (scope !== 'user' && (await escapesRepo(repo!.root, file))) return refuse(symlinkWhy);
    if (exclude) plan.changes.push(exclude);
    const list: any[] = (data.hooks.postToolUse ??= []);
    if (list.some(hasOurs) && list.filter(hasOurs).every((e) => e.bash === COPILOT_LINE)) return plan; // already set up (a teammate's pulled entry: the launcher is all they need)
    data.hooks.postToolUse = [...list.filter((e) => !hasOurs(e)), entry()];
    plan.changes.push({
      label: scope === 'commit' ? `Copilot hook in ${file}: a file you will commit and share with your team` : `Copilot hook in ${file}`,
      file,
      before,
      after: JSON.stringify(data, null, indent) + '\n',
      mode: 0o644,
      commit: scope === 'commit' ? true : undefined,
      root: scope === 'user' ? undefined : repo!.root,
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
  if (win || !safeNode(node)) return;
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
  const node = text && /^\[ -x "([^"]+)" \]/m.exec(text)?.[1]; // read from our own launcher, never from a repository file
  const why = !text
    ? 'no launcher on this machine yet (set up GitHub Copilot here)'
    : !node || !executable(node)
      ? `the Node.js the launcher points to${node ? ` (${node})` : ''} is gone`
      : !existsSync(join(HOOK_HOME, 'hook.js'))
        ? `${join(HOOK_HOME, 'hook.js')} is missing (open the editor again to restore it)`
        : undefined;
  for (const [id, label, file] of files) {
    let there = false;
    try {
      there = ours(JSON.parse((await read(file)) ?? '').hooks?.postToolUse);
    } catch {}
    if (there || detected) {
      const form = 'hook file calling the per-machine launcher';
      out.push(!there ? { id, label, state: 'not installed', detail: '' } : why ? { id, label, state: 'broken', detail: `${form}; ${why}` } : { id, label, state: 'installed', detail: form });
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
  // Windows: no setup, so Copilot stays a detected, not selectable row (#95, #96 in v1.2). Nothing below is reached there.
  setup: win
    ? undefined
    : {
        files: copilotFiles,
        hasHook: (text) => !!text && text.includes('.whoprompted/copilot.sh'),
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
      },
};

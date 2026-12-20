// pi's editor part (ADR 0017, 0028; #90): display name, detection, setup of one small loader file in pi's extensions folder, status and Remove.
// The capture code is ~/.whoprompted/plugin.cjs (kept current by the extension); the loader never changes. Runs on Windows too (user scope): no shell, no git, no Node.
// No vscode import (dist/uninstall.js uses it). Its session is resumed with `pi --session <id>` (ADR 0035).
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { UUID } from './claude-code';
import {
  addLine,
  type Change,
  type EditorAgent,
  escapesRepo,
  fence,
  git,
  gitPath,
  hasFile,
  HOOK_HOME,
  type Item,
  read,
  readHook,
  type Plan,
  type Repo,
  type Scope,
  type Status,
  symlinkWhy,
  utf8Only,
  win,
} from '../setup';

export const LOADER_MARK = 'Written by WhoPrompted';
// pi loads every .ts or .js file in its extensions folder with jiti and calls the default export with its API. A native require of the CJS bundle works under
// Node and Bun; any failure leaves pi with no WhoPrompted extension and nothing else changed.
export const LOADER = `// ${LOADER_MARK}. It loads ~/.whoprompted/plugin.cjs, which the extension keeps current. Delete this file to remove it.
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

export default function (pi) {
  try {
    createRequire(join(homedir(), '.whoprompted', 'loader.cjs'))(join(homedir(), '.whoprompted', 'plugin.cjs')).pi?.(pi)
  } catch {}
}
`;

const REPO_FILE = '.pi/extensions/whoprompted.js';
// pi's config folder: $PI_CODING_AGENT_DIR, else ~/.pi/agent. (`--agent-dir` and a variable set only in pi's shell are not visible here.)
export const agentDir = () => process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent');
// Where pi keeps sessions: $PI_CODING_AGENT_SESSION_DIR, else <agent dir>/sessions. An override that is not absolute is not used (it would resolve against the current folder).
const abs = (v: string | undefined) => (v && isAbsolute(v) ? v : undefined);
const sessionsDir = () => abs(process.env.PI_CODING_AGENT_SESSION_DIR) ?? join(abs(process.env.PI_CODING_AGENT_DIR) ?? join(homedir(), '.pi', 'agent'), 'sessions');
export const piFiles = (repo?: Repo) => [join(agentDir(), 'extensions', 'whoprompted.js'), ...(repo ? [join(repo.root, REPO_FILE)] : [])];

const RELOAD = 'run /reload in pi or restart it';
const TRUST = 'pi asks to trust the project the first time it sees a .pi folder, and loads this file only once it is trusted';

async function planPi(_node: string, scope: Scope, repo?: Repo): Promise<Plan> {
  const plan: Plan = { changes: [], manual: [] };
  const file = piFiles(repo)[scope === 'user' ? 0 : 1];
  const refuse = (why: string) => (plan.manual.push(`### pi extension\n\nNot changed automatically (${why}).\n\nCreate \`${file}\` with this content:\n\n` + fence('js', LOADER)), plan);
  try {
    let exclude: Change | undefined; // offered only once the loader file itself passes every check below
    if (scope === 'repo') {
      if (win) return refuse('on Windows only "All projects" is offered, because the tracked-file check needs git'); // not offered by choices(); a guard
      if ((await git(repo!.root, 'ls-files', '--error-unmatch', '--', REPO_FILE)).ok) {
        return refuse('git tracks this file, so teammates would get the extension; choose "All projects" instead');
      }
      if (!(await git(repo!.root, 'check-ignore', '-q', '--', REPO_FILE)).ok) {
        const ex = await gitPath(repo!.root, 'info/exclude');
        await utf8Only(ex);
        const exBefore = await read(ex);
        exclude = { label: `Keep ${REPO_FILE} out of git (info/exclude, not committed)`, file: ex, before: exBefore, after: addLine(exBefore, '/' + REPO_FILE), adds: '/' + REPO_FILE };
      }
      if (await escapesRepo(repo!.root, file)) return refuse(symlinkWhy);
    }
    const before = await read(file);
    if (before !== undefined && !before.includes(LOADER_MARK)) return refuse('a file with this name is already there and WhoPrompted did not write it');
    if (exclude) plan.changes.push(exclude);
    if (before === LOADER) return plan; // already set up
    plan.changes.push({ label: `pi extension loader ${file}`, file, before, after: LOADER, mode: 0o644, root: scope === 'repo' ? repo!.root : undefined, needs: exclude });
  } catch (e: any) {
    plan.changes = [];
    plan.manual = [];
    return refuse(`could not read it: ${e?.message ?? e}`);
  }
  return plan;
}

// A row appears when the loader is ours, or (user scope) pi's folder is there. "Installed" needs the bundle too: the loader alone loads nothing.
async function status(repo: Repo | undefined): Promise<Status[]> {
  const out: Status[] = [];
  const files: [Item, string, string][] = [['pi-user', 'pi: all projects', piFiles()[0]], ...(repo ? [['pi-repo', 'pi: this repository', piFiles(repo)[1]] as [Item, string, string]] : [])];
  for (const [id, label, file] of files) {
    const ours = !!(await readHook(file, id.endsWith('-user') ? undefined : repo?.root).catch(() => undefined))?.includes(LOADER_MARK);
    if (!ours && !(id === 'pi-user' && existsSync(dirname(dirname(file))))) continue;
    const bundle = join(HOOK_HOME, 'plugin.cjs');
    out.push(
      !ours
        ? { id, label, state: 'not installed', detail: '' }
        : existsSync(bundle)
          ? { id, label, state: 'installed', detail: `extension loader at ${file}; ${RELOAD}${id === 'pi-repo' ? `; ${TRUST}` : ''}` }
          : { id, label, state: 'broken', detail: `extension loader at ${file}; ${bundle} is missing (open the editor again to restore it)` },
    );
  }
  return out;
}

export const pi: EditorAgent = {
  name: 'pi',
  slug: 'pi',
  cli: 'pi',
  dir: agentDir(),
  resume: {
    id: UUID,
    lower: true,
    args: (id) => ['--session', id], // not --session-id, which creates a missing session
    pkg: '@earendil-works/pi-coding-agent',
    where: sessionsDir,
    exists: (id) => hasFile(sessionsDir(), 1, (n) => n.endsWith(`_${id}.jsonl`)), // <sessions>/<folder>/<time>_<id>.jsonl
  },
  setup: {
    files: piFiles,
    hasHook: (text) => !!text?.includes(LOADER_MARK),
    choices: (repo) => [
      { label: 'All projects', description: `${piFiles()[0]} (${RELOAD})`, scope: 'user' },
      // Not on Windows: whether a repository file is tracked needs git, which onboarding never runs there.
      ...(repo && !win ? [{ label: 'This repository only', description: join(basename(repo.root), REPO_FILE) + ` (not committed; ${TRUST}; ${RELOAD})`, scope: 'repo' as Scope }] : []),
    ],
    plan: planPi,
    manual: () => '', // nothing is manual: setup writes the loader on every operating system
    removeManual: () => '',
    status,
    removes: (item, repo) => (item === 'pi-user' ? { file: piFiles()[0], kind: 'pi' } : item === 'pi-repo' && repo ? { file: piFiles(repo)[1], kind: 'pi', root: repo.root } : undefined),
    kind: 'pi',
    kindOf: (file) => (basename(file) === 'whoprompted.js' && basename(dirname(file)) === 'extensions' ? 'pi' : undefined),
    strip: (text) => (text.includes(LOADER_MARK) ? '' : undefined),
    empty: (after) => after === '',
    windows: true,
    whole: true,
  },
};

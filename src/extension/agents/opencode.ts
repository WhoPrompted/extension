// opencode's editor part (ADR 0017, 0028): display name, detection, setup of one small loader file in opencode's plugins folder, status and Remove.
// The capture code is ~/.whoprompted/plugin.cjs (kept current by the extension); the loader never changes. Runs on Windows too: no shell, no git, no Node.
// No vscode import (dist/uninstall.js uses it). Its session is resumed with `opencode --session <id>`, after asking opencode itself whether it has it (ADR 0035).
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { runTool } from '../node';
import {
  addLine,
  type Change,
  type EditorAgent,
  escapesRepo,
  fence,
  git,
  gitPath,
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
// Imports the bundle if it is there and returns its plugin; any failure leaves opencode with no WhoPrompted plugin and nothing else changed.
export const LOADER = `// ${LOADER_MARK}. It loads ~/.whoprompted/plugin.cjs, which the extension keeps current. Delete this file to remove it.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export default {
  id: 'whoprompted',
  async setup(ctx) {
    try {
      const m = await import(pathToFileURL(join(homedir(), '.whoprompted', 'plugin.cjs')).href)
      return await (m.setup ?? m.default?.setup)?.(ctx)
    } catch {}
  },
}
`;

const REPO_FILE = '.opencode/plugins/whoprompted.js';
// The pages of opencode's documentation read give ~/.config/opencode for every operating system, Windows included.
export const opencodeFiles = (repo?: Repo) => [join(homedir(), '.config', 'opencode', 'plugins', 'whoprompted.js'), ...(repo ? [join(repo.root, REPO_FILE)] : [])];

async function planOpencode(_node: string, scope: Scope, repo?: Repo): Promise<Plan> {
  const plan: Plan = { changes: [], manual: [] };
  const file = opencodeFiles(repo)[scope === 'user' ? 0 : 1];
  const refuse = (why: string) => (plan.manual.push(`### opencode plugin\n\nNot changed automatically (${why}).\n\nCreate \`${file}\` with this content:\n\n` + fence('js', LOADER)), plan);
  try {
    let exclude: Change | undefined; // offered only once the loader file itself passes every check below
    if (scope === 'repo') {
      if (win) return refuse('on Windows only "All projects" is offered, because the tracked-file check needs git'); // not offered by choices(); a guard
      if ((await git(repo!.root, 'ls-files', '--error-unmatch', '--', REPO_FILE)).ok) {
        return refuse('git tracks this file, so teammates would get the plugin; choose "All projects" instead');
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
    plan.changes.push({ label: `opencode plugin loader ${file}`, file, before, after: LOADER, mode: 0o644, root: scope === 'repo' ? repo!.root : undefined, needs: exclude });
  } catch (e: any) {
    plan.changes = [];
    plan.manual = [];
    return refuse(`could not read it: ${e?.message ?? e}`);
  }
  return plan;
}

// A row appears when the loader is ours, or (user scope) opencode's folder is there. "Installed" needs the bundle too: the loader alone loads nothing.
async function status(repo: Repo | undefined): Promise<Status[]> {
  const out: Status[] = [];
  const files: [Item, string, string][] = [
    ['opencode-user', 'opencode: all projects', opencodeFiles()[0]],
    ...(repo ? [['opencode-repo', 'opencode: this repository', opencodeFiles(repo)[1]] as [Item, string, string]] : []),
  ];
  for (const [id, label, file] of files) {
    const ours = !!(await readHook(file, id.endsWith('-user') ? undefined : repo?.root).catch(() => undefined))?.includes(LOADER_MARK);
    if (!ours && !(id === 'opencode-user' && existsSync(dirname(dirname(file))))) continue;
    const bundle = join(HOOK_HOME, 'plugin.cjs');
    out.push(
      !ours
        ? { id, label, state: 'not installed', detail: '' }
        : existsSync(bundle)
          ? { id, label, state: 'installed', detail: 'plugin loader; opencode 2.x loads it from its plugins folder without a restart' }
          : { id, label, state: 'broken', detail: `plugin loader; ${bundle} is missing (open the editor again to restore it)` },
    );
  }
  return out;
}

export const opencode: EditorAgent = {
  name: 'opencode',
  slug: 'opencode',
  cli: 'opencode',
  dir: join('.config', 'opencode'),
  resume: {
    id: /^ses_[0-9A-Za-z]{1,64}$/, // case-sensitive: never lower-cased
    args: (id) => ['--session', id], // opencode starts a new session with this ID if it has none
    pkg: '@opencode/cli',
    where: () => "opencode's own session store",
    // opencode keeps sessions in one database, so it is asked (2.x only; checked on 2.5.1): exit 0 is found, `HTTP 404` is not found, anything else could not check.
    // Run from the home folder, so no repository file is read; the output is only tested, never kept.
    async exists(id, tool) {
      if (!tool) return;
      const v = await runTool(tool, ['--version'], homedir(), 5000);
      if (v.code !== 0 || !(parseInt(/(\d+)\.\d+\.\d+/.exec(v.out)?.[1] ?? '', 10) >= 2)) return;
      const r = await runTool(tool, ['api', 'GET', `/api/session/${id}`], homedir(), 15_000);
      return r.code === 0 ? true : r.code === 1 && /\bHTTP 404\b/.test(r.out) ? false : undefined;
    },
  },
  setup: {
    files: opencodeFiles,
    hasHook: (text) => !!text?.includes(LOADER_MARK),
    choices: (repo) => [
      { label: 'All projects', description: opencodeFiles()[0], scope: 'user' },
      // Not on Windows: whether a repository file is tracked needs git, which onboarding never runs there.
      ...(repo && !win ? [{ label: 'This repository only', description: join(basename(repo.root), REPO_FILE) + ' (not committed)', scope: 'repo' as Scope }] : []),
    ],
    plan: planOpencode,
    manual: () => '', // nothing is manual: setup writes the loader on every operating system
    removeManual: () => '',
    status,
    removes: (item, repo) =>
      item === 'opencode-user' ? { file: opencodeFiles()[0], kind: 'opencode' } : item === 'opencode-repo' && repo ? { file: opencodeFiles(repo)[1], kind: 'opencode', root: repo.root } : undefined,
    kind: 'opencode',
    kindOf: (file) => (basename(file) === 'whoprompted.js' && basename(dirname(file)) === 'plugins' ? 'opencode' : undefined),
    strip: (text) => (text.includes(LOADER_MARK) ? '' : undefined),
    empty: (after) => after === '',
    windows: true,
    whole: true,
  },
};

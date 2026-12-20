// #53: the consent promise ("nothing is written until Apply") and the flows 1.1 added to it: the new-agent notice (#18) and Remove all data (#115).
// The `vscode` stub scripts the person's answers; the real onboarding code, the real install code and a temp HOME and temp repository do the rest.
// Each scenario compares a snapshot of every file in HOME and the repository before and after, so any write that was not approved shows up.
import './setup';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { AGENTS } from '../src/extension/agents';
import { applyChanges, BACKUPS, HOOK_HOME, planClaude, planSharing, repoInfo, type Change } from '../src/extension/install';
import { mayRun, registerOnboarding } from '../src/extension/onboarding';
import { OFFERED } from '../src/extension/offered';
import { git, put, repo, resetHome, tmp } from './helpers';
import { HOME } from './setup';
import { events, reset, state, ui, Uri, workspace, type UiCall } from './vscode-stub';

const ROOT = resolve(__dirname, '..');
const NODE = process.execPath;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => unknown, what: string, ms = 5000) {
  for (let t = 0; t < ms && !fn(); t += 10) await sleep(10);
  assert.ok(fn(), `timed out waiting for ${what}`);
}

// What the extension keeps current on every start (the README says so): not a write the person has to approve.
const OWN = new Set(['hook.js', 'version', 'package.json', 'plugin.cjs', 'editors.json']);
function snapshot(...roots: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if ((dir === HOOK_HOME && OWN.has(name)) || p.startsWith(OFFERED)) continue;
      const st = lstatSync(p);
      if (st.isSymbolicLink()) out.set(p, `link:${readlinkSync(p)}`);
      else if (st.isDirectory()) {
        if (p !== HOOK_HOME) out.set(p, 'dir'); // the folder holds the extension's own files from its first start
        walk(p);
      } else out.set(p, `${st.mode & 0o777}:${createHash('sha256').update(readFileSync(p)).digest('hex')}`);
    }
  };
  for (const r of roots) if (existsSync(r)) walk(r);
  return out;
}
// A snapshot once no git config preview copy is in flight. Start-up and a fired workspace event can each still be building the sharing
// preview, whose private copy lives in ~/.whoprompted/preview-* until git returns and is always removed then (gitConfigOnCopy, ADR 0036):
// a snapshot taken mid-copy saw that folder as a write and failed on slow runners.
async function settled(...roots: string[]): Promise<Map<string, string>> {
  await until(() => !existsSync(HOOK_HOME) || !readdirSync(HOOK_HOME).some((n) => n.startsWith('preview-')), 'the git config preview copy to be removed');
  return snapshot(...roots);
}
const changed = (a: Map<string, string>, b: Map<string, string>) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)).sort();

// ---- the person's answers ----

type Rule = [RegExp, (c: any) => unknown];
function respond(...rules: Rule[]) {
  ui.answer = (c: UiCall) => {
    const key = c.type === 'pick' ? c.title : c.type === 'info' || c.type === 'warning' || c.type === 'error' ? c.message : '';
    for (const [re, f] of rules) if (re.test(key)) return f(c);
  };
}
const MANAGE = /agent hooks/;
const AGENTS_LIST = /set up capture for which agents/;
const SCOPE = /where should capture run/;
const SHARING = /Share captured records/;
const APPLY = /apply \d+ change\(s\)/;
const REMOVE_LIST = /Remove which WhoPrompted hooks/;
const RESTORE_LIST = /Restore which backup/;
const REMOVE_ALL = /remove ALL data/;
const APPLIED = /change\(s\) applied|removed \d+ item/;
const act = (name: string): Rule => [MANAGE, (c) => c.items.find((i: any) => i.act === name)];
const claudeOnly: Rule = [AGENTS_LIST, (c) => c.items.filter((i: any) => i.agent?.slug === 'claude-code')];
const allProjects: Rule = [SCOPE, (c) => c.items.find((i: any) => i.scope === 'user')];
const sharing = (yes: boolean): Rule => [SHARING, (c) => c.items.find((i: any) => i.value === yes)];
const reply = (re: RegExp, answer: unknown): Rule => [re, () => answer];
const asked = (re: RegExp) => ui.log.some((c) => (c.type === 'pick' ? re.test(c.title) : 'message' in c && re.test(c.message)));
const docs = () => ui.log.filter((c): c is Extract<UiCall, { type: 'doc' }> => c.type === 'doc').map((c) => c.content);

// ---- the editor ----

function mkCtx(initial: Record<string, unknown> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    subscriptions: [] as any[],
    globalState: { get: (k: string, d?: unknown) => (store.has(k) ? store.get(k) : d), update: async (k: string, v: unknown) => void (v === undefined ? store.delete(k) : store.set(k, v)) },
    extension: { extensionPath: ROOT, packageJSON: { version: '1.1.0' } },
    store,
  };
}
const K_OFFERED = 'whoprompted.onboardingOffered';
const claimAll = () => {
  mkdirSync(OFFERED, { recursive: true });
  for (const a of AGENTS) if (a.slug) writeFileSync(join(OFFERED, a.slug), '');
};

/** Start the extension as VS Code does, wait for its start-up to go quiet, and return what a test needs. `pre` runs before activation. */
async function boot(o: { offered?: boolean; claimed?: boolean; folder?: string; pre?: () => void } = {}) {
  resetHome();
  reset();
  mkdirSync(join(HOME, '.claude'), { recursive: true }); // Claude Code is detected
  if (o.claimed !== false) claimAll();
  o.pre?.();
  if (o.folder) workspace.workspaceFolders = [{ uri: Uri.file(o.folder) }];
  const ctx = mkCtx(o.offered === false ? {} : { [K_OFFERED]: true });
  registerOnboarding(ctx as never);
  await until(() => ctx.subscriptions.length >= 3, 'start-up to find Node.js');
  await sleep(150);
  return { ctx, manage: () => state.commands.get('whoprompted.manageHooks')!() as Promise<void> };
}

// Install what onboarding would, without the UI, so Remove and Restore have something to work on.
async function install(root: string, seed?: string) {
  if (seed !== undefined) put(join(HOME, '.claude', 'settings.json'), seed);
  const info = (await repoInfo(root))!;
  const changes: Change[] = [...(await planClaude(NODE, 'user')).changes, ...(await planSharing(NODE, info)).changes];
  const r = await applyChanges(changes);
  assert.deepEqual(r.failed, []);
}

describe('consent: nothing is written until Apply (#53 AC1, AC4)', () => {
  beforeEach(() => {
    reset();
  });

  // Each scenario is a way to stop, or to be dismissed, at some step. The `reached` check makes sure the scenario really got that far.
  const scenarios: { name: string; rules: Rule[]; reached: RegExp; never?: RegExp[]; setup?: (root: string) => Promise<void> }[] = [
    { name: 'the Manage agent hooks menu is dismissed', rules: [], reached: MANAGE },
    { name: 'set up: the agents list is cancelled', rules: [act('install')], reached: AGENTS_LIST, never: [SCOPE, SHARING, APPLY] },
    {
      name: 'set up: the agents list is accepted with nothing checked, then sharing is declined',
      rules: [act('install'), [AGENTS_LIST, () => []], sharing(false)],
      reached: SHARING,
      never: [SCOPE, APPLY],
    },
    { name: 'set up: the scope list is cancelled', rules: [act('install'), claudeOnly], reached: SCOPE, never: [SHARING, APPLY] },
    { name: 'set up: the sharing question is dismissed', rules: [act('install'), claudeOnly, allProjects], reached: SHARING, never: [APPLY] },
    { name: 'set up: "Cancel" on the Apply prompt', rules: [act('install'), claudeOnly, allProjects, sharing(true), reply(APPLY, 'Cancel')], reached: APPLY, never: [APPLIED] },
    { name: 'set up: the Apply prompt is closed without a choice', rules: [act('install'), claudeOnly, allProjects, sharing(true)], reached: APPLY, never: [APPLIED] },
    { name: 'set up: an answer that is not "Apply"', rules: [act('install'), claudeOnly, allProjects, sharing(true), reply(APPLY, 'apply')], reached: APPLY, never: [APPLIED] },
    { name: 'remove: the list is cancelled', rules: [act('remove')], reached: REMOVE_LIST, never: [APPLY], setup: (root) => install(root, '{}\n') },
    { name: 'remove: the list is accepted with nothing checked', rules: [act('remove'), [REMOVE_LIST, () => []]], reached: REMOVE_LIST, never: [APPLY], setup: (root) => install(root, '{}\n') },
    {
      name: 'remove: "Cancel" on the Apply prompt',
      rules: [act('remove'), [REMOVE_LIST, (c) => c.items], reply(APPLY, 'Cancel')],
      reached: APPLY,
      never: [APPLIED],
      setup: (root) => install(root, '{}\n'),
    },
    { name: 'remove: the Apply prompt is closed', rules: [act('remove'), [REMOVE_LIST, (c) => c.items]], reached: APPLY, setup: (root) => install(root, '{}\n') },
    { name: 'restore: the list is cancelled', rules: [act('restore')], reached: RESTORE_LIST, never: [APPLY], setup: (root) => install(root, '{"mine":1}\n') },
    {
      name: 'restore: "Cancel" on the Apply prompt',
      rules: [act('restore'), [RESTORE_LIST, (c) => c.items.find((i: any) => i.entry.backup)], reply(APPLY, 'Cancel')],
      reached: APPLY,
      setup: (root) => install(root, '{"mine":1}\n'),
    },
    {
      name: 'restore: the Apply prompt is closed',
      rules: [act('restore'), [RESTORE_LIST, (c) => c.items.find((i: any) => i.entry.backup)]],
      reached: APPLY,
      setup: (root) => install(root, '{"mine":1}\n'),
    },
    { name: 'remove all data: "Cancel" on the confirmation', rules: [act('wipe'), reply(REMOVE_ALL, 'Cancel')], reached: REMOVE_ALL, setup: (root) => install(root, '{"mine":1}\n') },
    { name: 'remove all data: the confirmation is closed', rules: [act('wipe')], reached: REMOVE_ALL, setup: (root) => install(root, '{"mine":1}\n') },
  ];

  for (const s of scenarios)
    test(`${s.name}: nothing is written, no backup is made (#53 AC1)`, async () => {
      const root = repo();
      const { manage } = await boot({ folder: root, pre: () => mkdirSync(join(HOME, '.codex'), { recursive: true }) });
      await s.setup?.(root);
      const before = await settled(HOME, root);
      respond(...s.rules);
      await manage();
      assert.ok(asked(s.reached), `the scenario never reached ${s.reached}`);
      for (const n of s.never ?? []) assert.equal(asked(n), false, `${n} was asked after the person stopped`);
      assert.deepEqual(changed(before, await settled(HOME, root)), []);
    });

  test('the first-run offer: "Not now" and closing it write nothing but the extension own files and the offered claims (#53 AC1)', async () => {
    for (const answer of ['Not now', undefined]) {
      resetHome();
      reset();
      mkdirSync(join(HOME, '.claude'), { recursive: true });
      const root = repo();
      workspace.workspaceFolders = [{ uri: Uri.file(root) }];
      const before = await settled(HOME, root);
      respond(reply(/set up capture for your AI coding agents/, answer));
      const ctx = mkCtx();
      registerOnboarding(ctx as never);
      await until(() => asked(/set up capture for your AI/), 'the first-run offer');
      await sleep(150);
      assert.deepEqual(changed(before, await settled(HOME, root)), []);
      assert.ok(existsSync(join(OFFERED, 'claude-code')), 'the claim is the extension own note, allowed (ADR 0030)');
      assert.equal(asked(AGENTS_LIST), false);
    }
  });

  test('the new-agent notice: closing it, "Don\'t ask again", or cancelling the list after "Set up" write nothing (#18, #53 AC1)', async () => {
    for (const answer of [undefined, "Don't ask again", 'Set up']) {
      const root = repo();
      resetHome();
      reset();
      mkdirSync(join(HOME, '.claude'), { recursive: true });
      mkdirSync(join(HOME, '.codex'), { recursive: true });
      mkdirSync(OFFERED, { recursive: true });
      writeFileSync(join(OFFERED, 'claude-code'), ''); // Claude Code was offered; the machine is not on its first run (ADR 0039)
      workspace.workspaceFolders = [{ uri: Uri.file(root) }];
      const before = await settled(HOME, root);
      respond(reply(/can now capture edits/, answer)); // the agents list, when "Set up" opens it, is not answered: cancelled
      registerOnboarding(mkCtx() as never);
      await until(() => asked(/can now capture edits/), 'the notice');
      await sleep(200);
      assert.deepEqual(changed(before, await settled(HOME, root)), [], String(answer));
      if (answer === 'Set up') assert.ok(asked(AGENTS_LIST));
    }
  });

  test('the repository sharing offer: "No" and closing it write nothing, and it is not offered again (#53 AC1, AC4)', async () => {
    for (const answer of ['No', undefined]) {
      const root = repo();
      const { ctx } = await boot({ folder: root });
      const before = await settled(HOME, root);
      respond(reply(/share which agent wrote what/, answer));
      events.workspaceFolders.fire();
      await until(() => asked(/share which agent wrote what/), 'the sharing offer');
      await sleep(100);
      assert.deepEqual(changed(before, await settled(HOME, root)), [], String(answer));
      assert.equal((ctx.store.get('whoprompted.sharingOfferedRepos') as string[]).length, 1);
      const n = ui.log.length;
      events.workspaceFolders.fire();
      await sleep(150);
      assert.equal(ui.log.length, n, 'offered once');
    }
  });
});

describe('what Apply writes (#53 AC2, AC3)', () => {
  test('Apply makes exactly the changes the diff tabs showed, backs up each existing file first, and a second run has nothing to change', async () => {
    const root = repo();
    const settings = join(HOME, '.claude', 'settings.json');
    const original = JSON.stringify({ theme: 'dark', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] } }, null, 2) + '\n';
    const { manage } = await boot({ folder: root, pre: () => put(join(HOME, '.claude', 'settings.json'), original) });
    const before = await settled(HOME, root);
    respond(act('install'), claudeOnly, allProjects, sharing(true), reply(APPLY, 'Apply'));
    await manage();
    const diffs = ui.log.filter((c): c is Extract<UiCall, { type: 'diff' }> => c.type === 'diff');
    assert.ok(diffs.length >= 3, 'settings, ignore lines, git hook: ' + diffs.map((d) => d.title).join(' | '));
    const provider = ui.providers.get('whoprompted-preview')!;
    const shown = new Map(diffs.map((d) => [d.title, provider.provideTextDocumentContent(d.after)]));
    // Outside the extension's own folder, the files that changed are exactly those a diff tab showed.
    const after = snapshot(HOME, root);
    const touched = changed(before, after).filter((f) => !f.startsWith(HOOK_HOME));
    const gitHook = existsSync(join(root, '.git', 'hooks', 'pre-commit')) ? join(root, '.git', 'hooks', 'pre-commit') : join(root, '.git', 'config');
    assert.deepEqual(touched, [settings, join(root, '.gitattributes'), join(root, '.gitignore'), gitHook].sort());
    assert.equal(readFileSync(settings, 'utf8'), [...shown].find(([t]) => /Claude Code/.test(t))![1], 'a text file: byte for byte what the tab showed');
    assert.equal(readFileSync(join(root, '.gitignore'), 'utf8'), [...shown].find(([t]) => /\.gitignore/.test(t))![1]);
    assert.equal(readFileSync(join(root, '.gitattributes'), 'utf8'), [...shown].find(([t]) => /\.gitattributes/.test(t))![1]);
    const gitTab = [...shown].find(([t]) => /Git (config|pre-commit)/.test(t))!;
    if (/pre-commit/.test(gitTab[0])) assert.equal(readFileSync(gitHook, 'utf8'), gitTab[1]);
    else assert.match(git(root, 'config', '--local', '--get', 'hook.whoprompted.command'), /hook\.js.* share \|\| true$/); // a git config: judged by the values git reads back
    // the settings file was backed up first, byte for byte
    const index = JSON.parse(readFileSync(join(BACKUPS, 'index.json'), 'utf8')) as { original: string; backup?: string; created: boolean }[];
    const entry = index.find((e) => e.original === settings)!;
    assert.equal(readFileSync(entry.backup!, 'utf8'), original);
    assert.ok(
      index.filter((e) => e.created).every((e) => !e.backup),
      'a created file has no backup copy',
    );
    assert.equal(git(root, 'status', '--porcelain'), '?? .gitattributes\n?? .gitignore');

    // second run: nothing to change, no Apply prompt, nothing written
    const mid = await settled(HOME, root);
    ui.log.length = 0;
    await manage();
    assert.ok(asked(/already set up here\. Nothing to change/));
    assert.equal(asked(APPLY), false);
    assert.deepEqual(changed(mid, await settled(HOME, root)), []);
  });
});

describe('Remove all data (#115 AC2 to AC8, ADR 0031)', () => {
  const fixture = async (extra?: (root: string) => void) => {
    const root = repo({ 'a.ts': 'x\n' });
    put(join(root, '.agent-trace', 'old.jsonl'), '{"version":"0.1"}\n');
    git(root, 'add', '-f', '.agent-trace/old.jsonl');
    git(root, 'commit', '-q', '-m', 'a committed pack');
    const b = await boot({ folder: root, pre: () => put(join(HOME, '.claude', 'settings.json'), '{"mine":1}\n') });
    await install(root);
    put(join(root, '.git', 'whoprompted', 'pending', 'x.json'), '{}');
    put(join(root, '.git', 'whoprompted', 'person', 'p.json'), '{}');
    extra?.(root);
    return { root, ...b };
  };

  test('it lists what goes and what stays before anything is deleted; the confirmation says backups go too and other editors lose their hooks (AC2 to AC4)', async () => {
    const { root, manage } = await fixture();
    let during: Record<string, boolean> | undefined;
    respond(act('wipe'), [
      REMOVE_ALL,
      (c) => {
        during = { home: existsSync(HOOK_HOME), spool: existsSync(join(root, '.git', 'whoprompted')), hook: /whoprompted/.test(readFileSync(join(HOME, '.claude', 'settings.json'), 'utf8')) };
        assert.match(c.message, /backups included, so Restore can no longer undo anything/);
        assert.match(c.message, /Other editors with WhoPrompted lose their hooks too/);
        assert.match(c.message, /Cannot be undone/);
        return 'Cancel';
      },
    ]);
    await manage();
    assert.deepEqual(during, { home: true, spool: true, hook: true }, 'nothing is deleted while the confirmation is open');
    const list = docs()[0];
    assert.match(list, /Will be deleted/);
    assert.ok(list.includes(join(HOME, '.claude', 'settings.json')), 'the recorded hook');
    assert.ok(list.includes(join(root, '.git', 'whoprompted')), 'the spool');
    assert.ok(list.includes(HOOK_HOME), "WhoPrompted's home folder, by name");
    assert.match(list, /all backups/);
    assert.match(list, /Stays/);
    assert.match(list, /Committed `\.agent-trace\/` records, committed hook files/);
    assert.match(list, /Hooks you added by hand/);
    assert.match(list, /Uncommitted records in clones WhoPrompted never set up sharing in/);
    assert.match(list, /Other editors' saved state/);
    assert.match(list, /Backups are deleted too/);
    assert.ok(existsSync(HOOK_HOME) && existsSync(join(root, '.git', 'whoprompted')));
  });

  test('confirmed: hooks out, spools gone, home folder gone last, saved state cleared; a committed pack and git status are unchanged; the result says to uninstall before reloading (AC5, AC7, AC8)', async () => {
    const { root, ctx, manage } = await fixture();
    ctx.store.set('whoprompted.sharingOfferedRepos', ['x']);
    const pack = readFileSync(join(root, '.agent-trace', 'old.jsonl'), 'utf8');
    const status = git(root, 'status', '--porcelain');
    respond(act('wipe'), reply(APPLY, 'Apply'), reply(REMOVE_ALL, 'Apply'));
    await manage();
    assert.equal(existsSync(HOOK_HOME), false, 'the home folder, with every backup');
    assert.equal(existsSync(join(root, '.git', 'whoprompted')), false);
    assert.equal(existsSync(join(HOME, '.claude', 'settings.json')), true, "the user's own settings file stays");
    assert.equal(readFileSync(join(HOME, '.claude', 'settings.json'), 'utf8').includes('whoprompted'), false);
    assert.equal(readFileSync(join(root, '.agent-trace', 'old.jsonl'), 'utf8'), pack);
    assert.equal(git(root, 'status', '--porcelain'), status);
    assert.equal(ctx.store.size, 0, 'saved state cleared');
    const result = docs().find((d) => /Remove all data: result/.test(d))!;
    assert.ok(result.indexOf(join(root, '.git', 'whoprompted')) < result.indexOf(HOOK_HOME), 'the home folder is removed last');
    const last = ui.log.filter((c) => c.type === 'info' || c.type === 'warning').pop() as Extract<UiCall, { message: string }>;
    assert.match(last.message, /Uninstall the extension now, before reloading/);
    assert.match(last.message, /offers setup again/);
  });

  test('a symlinked home folder, a symlinked spool and a path that cannot be deleted are named, never reported as removed (AC6)', async () => {
    const keep = tmp('keep');
    put(join(keep, 'pending', 'x.json'), '{}');
    const { root, manage } = await fixture((r) => {
      rmSync(join(r, '.git', 'whoprompted'), { recursive: true });
      symlinkSync(keep, join(r, '.git', 'whoprompted')); // the spool is a link
    });
    // WhoPrompted's home folder becomes a link to a folder holding a file
    const real = tmp('realhome');
    put(join(real, 'precious.txt'), 'mine');
    rmSync(HOOK_HOME, { recursive: true });
    symlinkSync(real, HOOK_HOME);
    respond(act('wipe'), reply(REMOVE_ALL, 'Apply'));
    await manage();
    const result = docs().find((d) => /Remove all data: result/.test(d))!;
    assert.match(result, /Skipped \(left in place\)/);
    assert.ok(result.includes(`${HOOK_HOME} (a symlink)`));
    assert.ok(result.includes(join(root, '.git', 'whoprompted')));
    const removed = result.split('**Skipped')[0];
    assert.ok(!removed.includes(HOOK_HOME) && !removed.includes(join(root, '.git', 'whoprompted')), 'a skipped path is never listed as removed');
    assert.equal(readFileSync(join(real, 'precious.txt'), 'utf8'), 'mine');
    assert.ok(existsSync(join(keep, 'pending', 'x.json')));
    const warn = ui.log.filter((c) => c.type === 'warning').pop() as Extract<UiCall, { message: string }>;
    assert.match(warn.message, /skipped 2/);
  });

  test('a spool that cannot be deleted is reported as NOT removed, and the rest still goes', { skip: process.getuid?.() === 0 }, async () => {
    const { root, manage } = await fixture();
    const locked = join(root, '.git', 'whoprompted', 'pending');
    chmodSync(locked, 0o500);
    try {
      respond(act('wipe'), reply(REMOVE_ALL, 'Apply'));
      await manage();
    } finally {
      chmodSync(locked, 0o700);
    }
    const result = docs().find((d) => /Remove all data: result/.test(d))!;
    assert.match(result, /NOT removed \(failed\)/);
    assert.ok(result.split('NOT removed (failed)')[1].includes(join(root, '.git', 'whoprompted')));
    assert.equal(existsSync(HOOK_HOME), false, 'the rest still goes');
    const warn = ui.log.filter((c) => c.type === 'warning').pop() as Extract<UiCall, { message: string }>;
    assert.match(warn.message, /NOT removed/);
  });
});

describe('the new-agent notice (#18, ADR 0030)', () => {
  const named = () => (ui.log.find((c) => c.type === 'info' && /can now capture edits/.test(c.message)) as Extract<UiCall, { message: string }> | undefined)?.message;

  test('Claude Code is no longer claimed for a 1.0 flag (ADR 0039 removes ADR 0030 decision 4): the machine is on its first run and gets the one offer; a second start is quiet', async () => {
    resetHome();
    reset();
    mkdirSync(join(HOME, '.claude'), { recursive: true });
    mkdirSync(join(HOME, '.codex'), { recursive: true });
    respond(reply(/set up capture for your AI coding agents/, 'Not now'));
    registerOnboarding(mkCtx({ [K_OFFERED]: true }) as never); // offered by 1.0.x on another machine: the flag no longer decides anything
    await until(() => asked(/set up capture for your AI/), 'the offer');
    await sleep(200);
    assert.equal(named(), undefined, 'the offer and the notice never both appear');
    assert.ok(existsSync(join(OFFERED, 'claude-code')) && existsSync(join(OFFERED, 'codex')) && existsSync(join(OFFERED, '.setup')));
    ui.log.length = 0;
    registerOnboarding(mkCtx({ [K_OFFERED]: true }) as never);
    await sleep(400);
    assert.equal(named(), undefined, 'once per agent per machine');
    assert.equal(asked(/set up capture for your AI/), false);
  });

  test('an agent whose hook is already set up is claimed silently, so a later Remove stays quiet', async () => {
    resetHome();
    reset();
    mkdirSync(join(HOME, '.claude'), { recursive: true });
    put(
      join(HOME, '.codex', 'hooks.json'),
      JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'apply_patch', hooks: [{ type: 'command', command: '"/x/node" "$HOME/.whoprompted/hook.js" codex' }] }] } }),
    );
    respond(reply(/can now capture edits/, "Don't ask again"));
    registerOnboarding(mkCtx({ [K_OFFERED]: true }) as never);
    await until(() => existsSync(join(OFFERED, 'codex')), 'the claim');
    await sleep(300);
    assert.ok(!named() || !named()!.includes('Codex CLI'));
  });

  test('"Set up" opens the agents list limited to the agents the notice named, and does not ask about repository sharing', async () => {
    const root = repo();
    resetHome();
    reset();
    mkdirSync(join(HOME, '.claude'), { recursive: true });
    mkdirSync(join(HOME, '.codex'), { recursive: true });
    mkdirSync(OFFERED, { recursive: true });
    writeFileSync(join(OFFERED, 'claude-code'), '');
    workspace.workspaceFolders = [{ uri: Uri.file(root) }];
    respond(reply(/can now capture edits/, 'Set up'));
    registerOnboarding(mkCtx() as never);
    await until(() => asked(AGENTS_LIST), 'the agents list');
    const list = ui.log.find((c) => c.type === 'pick' && AGENTS_LIST.test(c.title)) as Extract<UiCall, { type: 'pick' }>;
    const slugs = list.items.map((i: any) => i.agent?.slug).filter(Boolean);
    assert.ok(slugs.includes('codex'));
    assert.ok(!slugs.includes('claude-code'), 'Claude Code was already offered here, not named');
    await sleep(200);
    assert.equal(asked(SHARING), false);
  });

  test('a first-run user gets the one offer, and the agents found then are claimed so no second notice follows (ADR 0030 decision 3)', async () => {
    resetHome();
    reset();
    mkdirSync(join(HOME, '.claude'), { recursive: true });
    mkdirSync(join(HOME, '.codex'), { recursive: true });
    respond(reply(/set up capture for your AI coding agents/, 'Not now'));
    registerOnboarding(mkCtx() as never);
    await until(() => asked(/set up capture for your AI/), 'the offer');
    await sleep(200);
    assert.ok(existsSync(join(OFFERED, 'claude-code')) && existsSync(join(OFFERED, 'codex')));
    assert.equal(named(), undefined);
  });
});

describe('containment is judged by device and inode (#33, ADR 0018)', () => {
  test('a folder spelled another way (letter case on a case-insensitive disk) is still the workspace folder', (t) => {
    reset();
    const ws = tmp('ws');
    const alt = ws.toUpperCase();
    if (alt === ws || !existsSync(alt)) return t.skip('this file system tells letter case apart');
    const node = join(tmp('outside'), 'node');
    put(node, '');
    workspace.workspaceFolders = [{ uri: Uri.file(ws) }];
    const may = mayRun(undefined);
    assert.equal(may(node), true);
    assert.equal(may(join(ws, 'node')), false);
    assert.equal(may(join(alt, 'node')), false, 'the text differs, the folder is the same one');
    assert.equal(may(join(alt, 'nested', 'deeper', 'node')), false);
  });

  test('a folder that cannot be looked at counts as outside only when nothing else says it is inside; relative paths and Restricted Mode never run (#33)', () => {
    reset();
    const ws = tmp('ws');
    workspace.workspaceFolders = [{ uri: Uri.file(ws) }];
    const may = mayRun({ root: join(ws, 'no-such-repo'), commonDir: join(ws, 'no-such-repo', '.git') });
    assert.equal(may(join(ws, 'no-such-repo', 'bin', 'node')), false, 'inside the workspace although it does not exist');
    assert.equal(may('./node'), false);
    workspace.isTrusted = false;
    assert.equal(mayRun(undefined)(process.execPath), false);
  });
});

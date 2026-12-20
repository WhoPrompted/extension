// #59, ADR 0039: setup is offered once per machine. `~/.whoprompted/offered/` on the machine the extension runs on is the only "offered" state;
// the editor's saved state (`globalState`) belongs to the user's computer and says nothing about a remote. A remote window is simulated with `env.remoteName`.
import './setup';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { AGENTS } from '../src/extension/agents';
import { HOOK_HOME } from '../src/extension/install';
import { find, findNode } from '../src/extension/node';
import { registerOnboarding } from '../src/extension/onboarding';
import { OFFERED } from '../src/extension/offered';
import { put, repo, resetHome } from './helpers';
import { HOME } from './setup';
import { env, reset, state, ui, Uri, workspace, type UiCall } from './vscode-stub';

const ROOT = resolve(__dirname, '..');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => unknown, what: string, ms = 5000) {
  for (let t = 0; t < ms && !fn(); t += 10) await sleep(10);
  assert.ok(fn(), `timed out waiting for ${what}`);
}
const mkCtx = (initial: Record<string, unknown> = {}) => {
  const store = new Map(Object.entries(initial));
  return {
    subscriptions: [] as any[],
    globalState: { get: (k: string, d?: unknown) => (store.has(k) ? store.get(k) : d), update: async (k: string, v: unknown) => void (v === undefined ? store.delete(k) : store.set(k, v)) },
    extension: { extensionPath: ROOT, packageJSON: { version: '1.2.0' } },
    store,
  };
};
const OFFER = /set up capture for your AI coding agents/;
const NOTICE = /can now capture edits/;
const AGENTS_LIST = /set up capture for which agents/;
const SHARING = /Share captured records/;
const messages = (re: RegExp) => ui.log.filter((c) => 'message' in c && re.test(c.message));
const asked = (re: RegExp) => ui.log.some((c) => (c.type === 'pick' ? re.test(c.title) : 'message' in c && re.test(c.message)));
const shown = () => ui.log.filter((c) => c.type === 'info' || c.type === 'warning' || c.type === 'error');
const claimed = (...slugs: string[]) => {
  mkdirSync(OFFERED, { recursive: true });
  for (const s of slugs) writeFileSync(join(OFFERED, s), '');
};
const claimAll = () => claimed(...AGENTS.flatMap((a) => (a.slug ? [a.slug] : [])));
const claude = () => mkdirSync(join(HOME, '.claude'), { recursive: true });
const codex = () => mkdirSync(join(HOME, '.codex'), { recursive: true });
// Claude Code's hook as setup writes it, spelled the same on every OS so the test does not depend on how this machine quotes a Node path.
const claudeHooked = () =>
  put(
    join(HOME, '.claude', 'settings.json'),
    JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: '"/x/node" "$HOME/.whoprompted/hook.js" claude-code' }] }] } }),
  );
const remote = () => void (env.remoteName = 'ssh-remote');
const answer = (offer: string | undefined = 'Not now') => {
  ui.answer = (c: UiCall) => ('message' in c && OFFER.test(c.message) ? offer : 'message' in c && NOTICE.test(c.message) ? "Don't ask again" : undefined);
};

/** One window: start the extension as VS Code does and let start-up go quiet. A shared `store` is the editor's saved state across windows and machines. */
async function load(store: Record<string, unknown> = {}) {
  const ctx = mkCtx(store);
  registerOnboarding(ctx as never);
  await until(() => ctx.subscriptions.length >= 3, 'start-up to find Node.js');
  await sleep(300);
  return ctx;
}

describe('setup is offered once per machine (#59, ADR 0039)', () => {
  const savedPath = process.env.PATH;
  const git = find('git');
  beforeEach(() => {
    process.env.PATH = [dirname(process.execPath), ...(git ? [dirname(git)] : [])].join(delimiter); // an agent installed on the developer's machine must not count as detected
    resetHome();
    reset();
    claude();
    answer();
  });
  afterEach(() => void (process.env.PATH = savedPath));

  test('AC1, AC4: a remote that 1.1 already reached (a claude-code claim and no hook, no .setup) gets the offer although this editor offered before', async () => {
    remote();
    claimed('claude-code'); // what 1.1 decision 4 left there
    await load({ 'whoprompted.onboardingOffered': true });
    assert.equal(messages(OFFER).length, 1);
    assert.equal(messages(NOTICE).length, 0, 'the offer and the notice never both appear');
    assert.ok(existsSync(join(OFFERED, '.setup')));
  });

  test('AC1: a fresh remote offers at the first load, whatever the editor offered elsewhere', async () => {
    remote();
    await load({ 'whoprompted.onboardingOffered': true });
    assert.equal(messages(OFFER).length, 1);
  });

  test('AC2: it covers every detected agent including Claude Code', async () => {
    remote();
    codex();
    const root = repo();
    workspace.workspaceFolders = [{ uri: Uri.file(root) }];
    answer('Set up');
    await load({ 'whoprompted.onboardingOffered': true });
    await until(() => asked(AGENTS_LIST), 'the agents list');
    const list = ui.log.find((c) => c.type === 'pick' && AGENTS_LIST.test(c.title)) as Extract<UiCall, { type: 'pick' }>;
    const slugs = list.items.map((i: any) => i.agent?.slug).filter(Boolean);
    assert.ok(slugs.includes('claude-code') && slugs.includes('codex'));
    assert.ok(existsSync(join(OFFERED, 'claude-code')) && existsSync(join(OFFERED, 'codex')));
  });

  test('AC2: the first-run path asks the sharing question for the open repository', async () => {
    remote();
    const root = repo();
    workspace.workspaceFolders = [{ uri: Uri.file(root) }];
    ui.answer = (c: UiCall) =>
      'message' in c && OFFER.test(c.message)
        ? 'Set up'
        : c.type === 'pick' && AGENTS_LIST.test(c.title)
          ? c.items.filter((i: any) => i.agent)
          : c.type === 'pick' && /where should capture run/.test(c.title)
            ? c.items[0]
            : undefined;
    await load();
    await until(() => asked(SHARING), 'the sharing question');
  });

  test('AC3: a rebuilt container (home folder gone) behaves as a fresh machine; the next load after that is quiet', async () => {
    remote();
    const store = { 'whoprompted.onboardingOffered': true };
    await load(store);
    assert.equal(messages(OFFER).length, 1);
    ui.log.length = 0;
    await load(store);
    assert.equal(messages(OFFER).length, 0, 'AC5: not again on this machine');
    rmSync(HOOK_HOME, { recursive: true, force: true });
    ui.log.length = 0;
    await load(store);
    assert.equal(messages(OFFER).length, 1);
  });

  test('AC5: not again in later loads, other windows or other editors on the machine (a new editor has empty saved state); Manage agent hooks still sets up', async () => {
    await load();
    assert.equal(messages(OFFER).length, 1);
    for (const store of [{}, { 'whoprompted.onboardingOffered': true }]) {
      ui.log.length = 0;
      await load(store);
      assert.deepEqual(shown(), []);
    }
    remote();
    ui.log.length = 0;
    await load();
    assert.deepEqual(shown(), [], 'a remote that has the marker');
    ui.answer = (c: UiCall) => (c.type === 'pick' && /agent hooks/.test(c.title) ? c.items.find((i: any) => i.act === 'install') : undefined);
    await state.commands.get('whoprompted.manageHooks')!();
    assert.ok(asked(AGENTS_LIST));
  });

  test('AC5: two windows racing on a fresh machine show exactly one offer', async () => {
    for (const r of [false, true]) {
      resetHome();
      reset();
      claude();
      answer();
      if (r) remote();
      await Promise.all([load(), load(), load()]);
      assert.equal(messages(OFFER).length, 1, r ? 'remote' : 'local');
      // Accepted race (ADR 0030, ADR 0039): a window that starts between the winner's .setup and its agent claims may show one notice for an agent the winner's offer also covers. Never a second offer.
      assert.ok(messages(NOTICE).length <= 1);
      assert.ok(existsSync(join(OFFERED, '.setup')));
      ui.log.length = 0;
      await load();
      assert.deepEqual(shown(), [], 'quiet afterwards');
    }
  });

  test('AC6: an agent whose hook is installed is not offered and is claimed silently; with every detected agent set up nothing is shown, no .setup is spent', async () => {
    remote();
    claudeHooked();
    await load();
    assert.deepEqual(shown(), []);
    assert.ok(existsSync(join(OFFERED, 'claude-code')));
    assert.equal(existsSync(join(OFFERED, '.setup')), false);
  });

  test('AC6: one agent set up and another not: the offer is shown for the machine', async () => {
    remote();
    codex();
    claudeHooked();
    await load();
    assert.equal(messages(OFFER).length, 1);
  });

  test('AC7: no supported agent: nothing is shown and the machine does not count as offered; the offer comes at the first load where one is found', async () => {
    rmSync(join(HOME, '.claude'), { recursive: true, force: true });
    await load({ 'whoprompted.onboardingOffered': false });
    assert.deepEqual(shown(), []);
    assert.equal(existsSync(OFFERED), false);
    claude();
    await load();
    assert.equal(messages(OFFER).length, 1);
    // a remote too
    resetHome();
    reset();
    answer();
    remote();
    await load();
    assert.deepEqual(shown(), []);
    assert.equal(existsSync(OFFERED), false);
  });

  test('AC8: without Node.js nothing is offered; the first load with Node.js offers', async (t) => {
    process.env.PATH = join(HOME, 'no-such-folder');
    const store = new Map<string, unknown>();
    let skip = false;
    try {
      if (await findNode()) skip = true;
      else {
        const ctx = mkCtx();
        registerOnboarding(ctx as never);
        await until(() => ui.log.some((c) => c.type === 'error'), 'the Node.js error');
        assert.equal(messages(OFFER).length, 0);
        assert.equal(existsSync(OFFERED), false);
        for (const [k, v] of ctx.store) store.set(k, v);
      }
    } finally {
      process.env.PATH = savedPath;
    }
    if (skip) return t.skip('a real Node.js 18+ is in a fixed install folder on this machine');
    ui.log.length = 0;
    await load(Object.fromEntries(store));
    assert.equal(messages(OFFER).length, 1);
  });

  test('AC9: a local machine already offered under 1.1 (offered/, no .setup, even with the old flag unset) is not offered again; .setup is written silently', async () => {
    claimAll();
    await load({ 'whoprompted.onboardingOffered': true });
    assert.deepEqual(shown(), []);
    assert.ok(existsSync(join(OFFERED, '.setup')));
    ui.log.length = 0;
    resetHome();
    reset();
    claude();
    claimAll();
    await load();
    assert.deepEqual(shown(), []);
  });

  test('AC9: the new-agent notice still names an agent once per machine, and never in the same load as the offer', async () => {
    claimed('claude-code', '.setup');
    codex();
    await load();
    assert.equal(messages(NOTICE).length, 1);
    assert.equal(messages(OFFER).length, 0);
    assert.ok(!(messages(NOTICE)[0] as { message: string }).message.includes('Claude Code'));
    ui.log.length = 0;
    await load();
    assert.deepEqual(shown(), []);
  });

  test('a first run local install still claims every agent it covers, so no notice follows', async () => {
    codex();
    await load();
    assert.equal(messages(OFFER).length, 1);
    assert.equal(messages(NOTICE).length, 0);
    assert.ok(existsSync(join(OFFERED, 'codex')) && existsSync(join(OFFERED, '.setup')));
  });

  test('a home that cannot be written to shows nothing (no claim, no offer)', async () => {
    rmSync(HOOK_HOME, { recursive: true, force: true });
    put(OFFERED, 'a file where the folder should be'); // mkdir of the claim fails
    remote();
    await load();
    assert.equal(messages(OFFER).length, 0);
  });

  const nodeBack = { 'whoprompted.nodeMissing': true }; // what a load without Node.js leaves; CI has a Node.js in a fixed folder, and findNode has no seam to hide it

  test('AC8, AC7: Node.js returns with no agent detected: nothing is shown, .setup is not spent, and the offer comes once an agent is found', async () => {
    rmSync(join(HOME, '.claude'), { recursive: true, force: true });
    const ctx = await load({ ...nodeBack });
    assert.deepEqual(shown(), []);
    assert.equal(existsSync(join(OFFERED, '.setup')), false);
    assert.equal(ctx.store.get('whoprompted.nodeMissing'), true, 'still owed an offer');
    claude();
    await load(Object.fromEntries(ctx.store));
    assert.equal(messages(OFFER).length, 1);
    assert.ok(existsSync(join(OFFERED, '.setup')));
  });

  test('AC8, AC6: Node.js returns with every agent hooked: nothing is shown, .setup is not spent, and a later unhooked agent gets the offer on a remote', async () => {
    remote();
    claudeHooked();
    const ctx = await load({ ...nodeBack });
    assert.deepEqual(shown(), []);
    assert.equal(existsSync(join(OFFERED, '.setup')), false);
    assert.equal(ctx.store.get('whoprompted.nodeMissing'), false);
    codex();
    await load(Object.fromEntries(ctx.store));
    assert.equal(messages(OFFER).length, 1);
  });

  test('AC6: after a load where every agent was hooked, a newly installed agent gets the notice on a local machine and the offer on a remote', async () => {
    for (const r of [false, true]) {
      resetHome();
      reset();
      answer();
      claude();
      claudeHooked();
      if (r) remote();
      await load();
      assert.deepEqual(shown(), []);
      codex();
      await load();
      if (r) {
        assert.equal(messages(OFFER).length, 1, 'remote');
        assert.equal(messages(NOTICE).length, 0);
      } else {
        assert.equal(messages(OFFER).length, 0, 'local');
        assert.equal(messages(NOTICE).length, 1);
        assert.ok((messages(NOTICE)[0] as { message: string }).message.includes('Codex CLI'));
      }
    }
  });

  test('AC9: a local machine with offered/ and no .setup whose .setup cannot be written is not offered again', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
    claimAll();
    chmodSync(OFFERED, 0o500);
    try {
      await load({ 'whoprompted.onboardingOffered': true });
      assert.deepEqual(shown(), []);
      assert.equal(existsSync(join(OFFERED, '.setup')), false);
    } finally {
      chmodSync(OFFERED, 0o700);
    }
  });

  test('Remove all data, then a real reload: setup is offered again (README)', async () => {
    await load();
    assert.equal(messages(OFFER).length, 1);
    ui.log.length = 0;
    ui.answer = (c: UiCall) =>
      c.type === 'pick' && /agent hooks/.test(c.title) ? c.items.find((i: any) => i.act === 'wipe') : 'message' in c && /remove ALL data/.test(c.message) ? 'Apply' : undefined;
    await state.commands.get('whoprompted.manageHooks')!();
    assert.equal(existsSync(HOOK_HOME), false);
    answer();
    ui.log.length = 0;
    await load(); // the editor's saved state was cleared too
    assert.equal(messages(OFFER).length, 1);
  });
});

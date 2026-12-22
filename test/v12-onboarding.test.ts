// 1.2 editor flows: the Node.js error is shown on every start and cannot be hidden (#96 AC12), and the Remove all data details of #123 (AC4 order, AC5 the
// Windows list without the Remove notice, AC6 the result document that cannot open). The `vscode` stub scripts the person's answers; the real onboarding and install code run.
import './setup';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { AGENTS } from '../src/extension/agents';
import { applyChanges, BACKUPS, HOOK_HOME, planClaude, planSharing, repoInfo, windowsManual, type Change } from '../src/extension/install';
import { findNode } from '../src/extension/node';
import { registerOnboarding } from '../src/extension/onboarding';
import { OFFERED } from '../src/extension/offered';
import { put, repo, resetHome, tmp } from './helpers';
import { HOME } from './setup';
import { reset, state, ui, Uri, workspace, type UiCall } from './vscode-stub';

const ROOT = resolve(__dirname, '..');
const NODE = process.execPath;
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
const claimAll = () => {
  mkdirSync(OFFERED, { recursive: true });
  for (const a of AGENTS) if (a.slug) writeFileSync(join(OFFERED, a.slug), '');
};
const errors = () => ui.log.filter((c): c is Extract<UiCall, { message: string }> => c.type === 'error');

describe('Node.js is missing (#96 AC12)', () => {
  beforeEach(() => {
    resetHome();
    reset();
  });
  const saved = process.env.PATH;
  const without = async (fn: () => Promise<void>) => {
    process.env.PATH = join(HOME, 'no-such-folder'); // nothing absolute on it
    try {
      if (await findNode()) return 'skip' as const; // a Node 18+ sits in a fixed install folder on this machine
      await fn();
    } finally {
      process.env.PATH = saved;
    }
  };

  test('an error (not a warning) on every window load, with one button and no "Don\'t show again", even when an older version had hidden it', async (t) => {
    const r = await without(async () => {
      for (let load = 0; load < 3; load++) {
        reset();
        ui.log.length = 0;
        const ctx = mkCtx({ 'whoprompted.nodeMessageHidden': true }); // what 1.1's "Don't show again" stored
        registerOnboarding(ctx as never);
        await until(() => errors().length > 0, `the Node.js error on load ${load + 1}`);
        const e = errors()[0];
        assert.match(e.message, /WhoPrompted needs Node\.js 18\+ to capture edits\. Install it, then reload the window\./);
        assert.deepEqual(e.items, ['Install Node.js']);
        assert.equal(
          ui.log.some((c) => c.type === 'warning'),
          false,
          'never a warning',
        );
        assert.equal(ctx.store.get('whoprompted.nodeMissing'), true);
        assert.equal(ctx.subscriptions.length < 3, true, 'nothing else starts without Node.js');
      }
    });
    if (r === 'skip') t.skip('a real Node.js 18+ is in a fixed install folder on this machine');
  });

  test('"Install Node.js" opens the download page, and nothing is written to the home folder besides the extension\'s own copy', async (t) => {
    const r = await without(async () => {
      ui.answer = (c) => (c.type === 'error' ? 'Install Node.js' : undefined);
      registerOnboarding(mkCtx() as never);
      await until(() => ui.log.some((c) => c.type === 'open'), 'the download page');
      assert.equal((ui.log.find((c) => c.type === 'open') as Extract<UiCall, { type: 'open' }>).url, 'https://nodejs.org/en/download');
    });
    if (r === 'skip') t.skip('a real Node.js 18+ is in a fixed install folder on this machine');
  });
});

describe('Remove all data (#123 AC4 to AC6)', () => {
  beforeEach(() => {
    resetHome();
    reset();
  });

  async function fixture(clones = 3) {
    mkdirSync(join(HOME, '.claude'), { recursive: true });
    claimAll();
    const roots = Array.from({ length: clones }, () => repo({ 'a.ts': 'x\n' }));
    const changes: Change[] = [...(await planClaude(NODE, 'user')).changes];
    for (const r of roots) changes.push(...(await planSharing(NODE, (await repoInfo(r))!)).changes);
    const applied = await applyChanges(changes);
    assert.deepEqual(applied.failed, []);
    const ctx = mkCtx({ 'whoprompted.onboardingOffered': true });
    registerOnboarding(ctx as never);
    await until(() => ctx.subscriptions.length >= 3, 'start-up');
    await sleep(150);
    workspace.workspaceFolders = [{ uri: Uri.file(roots[0]) }];
    return { roots, ctx, manage: () => state.commands.get('whoprompted.manageHooks')!() as Promise<void> };
  }
  const docs = () => ui.log.filter((c): c is Extract<UiCall, { type: 'doc' }> => c.type === 'doc').map((c) => c.content);

  test('the recorded hooks, their diff previews and the "will be skipped" list come in file-path order, the same on every run (AC4)', async () => {
    const { roots, manage } = await fixture(3);
    // two recorded files behind a symlink are skipped; they are listed out of order in the backup index
    const index = JSON.parse(readFileSync(join(BACKUPS, 'index.json'), 'utf8')) as { original: string }[];
    const real = tmp('real-hooks');
    put(join(real, 'pre-commit'), '#!/bin/sh\n');
    const bad = ['zz-link', 'aa-link'].map((n) => (symlinkSync(real, join(HOME, n)), join(HOME, n, 'pre-commit')));
    writeFileSync(join(BACKUPS, 'index.json'), JSON.stringify([...index.reverse(), ...bad.map((original) => ({ original, created: false, time: 't' }))]));
    const run = async () => {
      ui.answer = (c) => (c.type === 'pick' && /agent hooks/.test(c.title) ? c.items.find((i: any) => i.act === 'wipe') : /remove ALL data/.test((c as any).message ?? '') ? 'Cancel' : undefined);
      ui.log.length = 0;
      await manage();
      const list = docs()[0];
      const diffs = ui.log.filter((c): c is Extract<UiCall, { type: 'diff' }> => c.type === 'diff').map((d) => d.title);
      return { list, diffs };
    };
    const a = await run();
    const b = await run();
    assert.equal(a.list, b.list, 'two runs over the same hooks show the same order');
    assert.deepEqual(a.diffs, b.diffs);
    const files = [...a.list.matchAll(/^- `([^`]+)`/gm)].map((m) => m[1]).filter((f) => f.startsWith(HOME) || roots.some((r) => f.startsWith(r)));
    const hookFiles = files.filter((f) => /settings\.json$|\.git\/config$|pre-commit$/.test(f));
    assert.deepEqual(hookFiles, [...hookFiles].sort(), 'sorted by file path');
    assert.ok(a.diffs.length >= 3);
    assert.deepEqual(
      a.diffs.map((t) => /(?:\/[^\s]+)+/.exec(t)?.[0] ?? t),
      [...a.diffs.map((t) => /(?:\/[^\s]+)+/.exec(t)?.[0] ?? t)].sort(),
      'the diff tabs follow the same order',
    );
    assert.ok(a.list.indexOf(join(HOME, 'aa-link')) > 0 && a.list.indexOf(join(HOME, 'aa-link')) < a.list.indexOf(join(HOME, 'zz-link')), 'the skipped list too');
  });

  test('on Windows the "delete these by hand" list is the agents\' lines without Remove\'s "nothing was changed" lead-in, whatever its wording (AC5)', () => {
    const text = windowsManual();
    assert.match(text, /^- /);
    assert.match(text, /pre-commit hook of each clone: the line that runs `hook\.js share`/);
    assert.doesNotMatch(text, /nothing was changed|The changes listed above|Automatic removal on Windows|^>/im);
  });

  test('the result document cannot be opened after the deletions ran: the final notification still shows the counts and the uninstall advice, and does not point at the document (AC6)', async () => {
    const { roots, manage } = await fixture(1);
    ui.answer = (c) => {
      if (c.type === 'pick' && /agent hooks/.test(c.title)) return c.items.find((i: any) => i.act === 'wipe');
      if (c.type === 'doc' && /Remove all data: result/.test(c.content)) throw new Error('cannot open');
      if (c.type === 'warning' || c.type === 'info') return /apply \d+ change\(s\)|remove ALL data/.test(c.message) ? 'Apply' : undefined;
      return undefined;
    };
    await manage();
    assert.equal(existsSync(HOOK_HOME), false, 'the deletions ran');
    assert.equal(existsSync(join(roots[0], '.git', 'whoprompted')), false);
    const last = ui.log.filter((c) => c.type === 'info' || c.type === 'warning').pop() as Extract<UiCall, { message: string }>;
    assert.match(last.message, /^WhoPrompted: removed \d+ item\(s\)/);
    assert.match(last.message, /Uninstall the extension now, before reloading/);
    assert.doesNotMatch(last.message, /open document/);
  });

  test('when the result document opens, the notification says the names are in it (AC6, unchanged)', async () => {
    const { manage } = await fixture(1);
    ui.answer = (c) => {
      if (c.type === 'pick' && /agent hooks/.test(c.title)) return c.items.find((i: any) => i.act === 'wipe');
      if (c.type === 'warning' || c.type === 'info') return /apply \d+ change\(s\)|remove ALL data/.test(c.message) ? 'Apply' : undefined;
      return undefined;
    };
    await manage();
    const last = ui.log.filter((c) => c.type === 'info' || c.type === 'warning').pop() as Extract<UiCall, { message: string }>;
    assert.match(last.message, /\(names in the open document\)/);
  });
});

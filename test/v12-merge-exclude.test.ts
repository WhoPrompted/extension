// #136: several repository-only agents in one run share one edit of info/exclude. The merge step on its own, then real applies on a real repository.
import './setup';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { agentFor } from '../src/extension/agents';
import { applyChanges, repoInfo, type Change, type Plan, type Repo } from '../src/extension/install';
import { OFFERED } from '../src/extension/offered';
import { registerOnboarding } from '../src/extension/onboarding';
import { mergeAdds } from '../src/extension/setup';
import { git, repo, resetHome } from './helpers';
import { HOME } from './setup';
import { reset, state, ui, Uri, workspace, type UiCall } from './vscode-stub';

const NODE = process.execPath;
const SLUGS = ['claude-code', 'codex', 'copilot', 'opencode', 'pi'] as const;
const EXCLUDE = (root: string) => join(root, '.git', 'info', 'exclude');
const at = (root: string) => (c: Change) => resolve(c.file) === resolve(EXCLUDE(root)); // git prints forward slashes
const text = (f: string) => readFileSync(f, 'utf8');
const info = async (root: string): Promise<Repo> => (await repoInfo(root))!;
const plansOf = async (root: string, slugs: readonly string[]): Promise<Plan[]> => {
  const r = await info(root);
  return Promise.all(slugs.map((s) => agentFor(s)!.setup!.plan(NODE, 'repo', r)));
};
const add = (file: string, before: string | undefined, line: string): Change => ({ label: line, file, before, after: (before ?? '') + line + '\n', adds: line });
const hook = (file: string, needs: Change): Change => ({ label: file, file, before: undefined, after: '{}', needs });

describe('one edit of info/exclude for every repository-only agent in a run (#136)', () => {
  beforeEach(resetHome);

  test('the merge step: one change is returned as it is; two and three become one change with every line, where the first was, and every hook needs it (AC3, AC7)', () => {
    const a = add('/x/exclude', 'keep\n', '/a');
    const ha = hook('/r/a', a);
    assert.deepEqual(mergeAdds([a, ha]), [a, ha]);
    assert.equal(mergeAdds([a, ha])[0], a, 'a group of one is not copied');

    const b = add('/x/exclude', 'keep\n', '/b');
    const c = add('/x/exclude', 'keep\n', '/c');
    const [hb, hc] = [hook('/r/b', b), hook('/r/c', c)];
    const two = mergeAdds([a, ha, b, hb]);
    assert.equal(two.length, 3);
    assert.equal(two[0].after, 'keep\n/a\n/b\n');
    assert.deepEqual(
      two.slice(1).map((x) => x.needs),
      [two[0], two[0]],
    );
    const three = mergeAdds([a, ha, b, hb, c, hc]);
    assert.equal(three.length, 4);
    assert.equal(three[0].after, 'keep\n/a\n/b\n/c\n');
    assert.deepEqual(
      three.slice(1).map((x) => x.file),
      ['/r/a', '/r/b', '/r/c'],
    );
    assert.ok(three.slice(1).every((x) => x.needs === three[0]));
    assert.equal(three[0].before, 'keep\n');
  });

  test('changes made from different starting text, or for another file, are not merged (the second is still refused as before) (AC5)', () => {
    const a = add('/x/exclude', 'one\n', '/a');
    const b = add('/x/exclude', 'two\n', '/b');
    const c = add('/y/exclude', 'one\n', '/c');
    const d = add('/x/new', undefined, '/d');
    const e = add('/x/new', undefined, '/e');
    const out = mergeAdds([a, b, c, d, e]);
    assert.equal(out.length, 4);
    assert.deepEqual(out.slice(0, 3), [a, b, c]);
    assert.equal(out[3].after, '/d\n/e\n', 'two missing files are one text: both create it');
  });

  test('a line already present is not added again, a repeated line is added once, and the file keeps everything else (AC6)', () => {
    const before = 'x\n# note\n/a\nlast';
    const a = add('/x/exclude', before, '/a');
    const b = add('/x/exclude', before, '/b');
    const c = add('/x/exclude', before, '/b');
    const [m] = mergeAdds([a, b, c]);
    assert.equal(m.after, 'x\n# note\n/a\nlast\n/b\n');
  });

  test('two agents: both hook files are written, both lines are in the file once, git status is clean, and the preview holds one entry for the file (AC1, AC3, AC4)', async () => {
    const root = repo();
    writeFileSync(EXCLUDE(root), '# mine\n');
    const plans = await plansOf(root, ['claude-code', 'codex']);
    const raw = plans.flatMap((p) => p.changes);
    assert.equal(raw.filter(at(root)).length, 2, 'planned separately, one each');
    const merged = mergeAdds(raw);
    assert.equal(merged.filter(at(root)).length, 1);
    const r = await applyChanges(merged);
    assert.deepEqual(r.failed, []);
    assert.equal(text(EXCLUDE(root)), '# mine\n/.claude/settings.local.json\n/.codex/hooks.json\n');
    assert.ok(existsSync(join(root, '.claude', 'settings.local.json')) && existsSync(join(root, '.codex', 'hooks.json')));
    assert.equal(git(root, 'status', '--porcelain'), '');
  });

  test('without the merge the second agent is refused, as the issue reports', async () => {
    const root = repo();
    const r = await applyChanges((await plansOf(root, ['claude-code', 'codex'])).flatMap((p) => p.changes));
    assert.equal(r.failed.length, 2, 'the second exclude edit, and the hook that needs it');
    assert.match(r.failed[0].error, /changed since the preview/);
  });

  test('all five agents: every hook file is written, every line is listed once, git status is clean (AC2)', async () => {
    const root = repo();
    const merged = mergeAdds((await plansOf(root, SLUGS)).flatMap((p) => p.changes));
    assert.equal(merged.filter(at(root)).length, 1);
    const r = await applyChanges(merged);
    assert.deepEqual(r.failed, []);
    const lines = text(EXCLUDE(root)).split('\n');
    for (const f of ['.claude/settings.local.json', '.codex/hooks.json', '.github/hooks/whoprompted.local.json', '.opencode/plugins/whoprompted.js', '.pi/extensions/whoprompted.js'])
      assert.equal(lines.filter((l) => l === '/' + f).length, 1, f);
    assert.equal(git(root, 'status', '--porcelain'), '');
  });

  test('an outside edit of the file between preview and write: the file and every hook that depended on it are refused, nothing leaks (AC5)', async () => {
    const root = repo();
    const merged = mergeAdds((await plansOf(root, ['claude-code', 'codex', 'copilot'])).flatMap((p) => p.changes));
    writeFileSync(EXCLUDE(root), '# someone else\n');
    const r = await applyChanges(merged);
    assert.match(r.failed.find((f) => at(root)(f.change))!.error, /changed since the preview/);
    for (const f of ['.claude/settings.local.json', '.codex/hooks.json', '.github/hooks/whoprompted.local.json']) assert.equal(existsSync(join(root, f)), false, f);
    assert.equal(text(EXCLUDE(root)), '# someone else\n');
  });

  test('a single agent plans exactly what it planned before (AC7)', async () => {
    const root = repo();
    const [p] = await plansOf(root, ['codex']);
    assert.equal(mergeAdds(p.changes).length, 2);
    assert.deepEqual(mergeAdds(p.changes), p.changes);
  });
});

// The real flow through the editor stub: the call in onboarding.ts that combines the plans is covered only here.
describe('onboarding shows and writes the one combined edit (#136 AC1, AC3, AC4)', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn: () => unknown, what: string) => {
    for (let t = 0; t < 5000 && !fn(); t += 10) await sleep(10);
    assert.ok(fn(), `timed out waiting for ${what}`);
  };

  test('two agents, "this repository only", Apply: both hook files and both lines are written, the file is one diff tab, no "changed since the preview"', async () => {
    resetHome();
    reset();
    const root = repo();
    mkdirSync(join(HOME, '.claude'), { recursive: true }); // detected
    mkdirSync(join(HOME, '.codex'), { recursive: true });
    mkdirSync(OFFERED, { recursive: true }); // no new-agent notice
    for (const a of ['claude-code', 'codex']) writeFileSync(join(OFFERED, a), '');
    workspace.workspaceFolders = [{ uri: Uri.file(root) }];
    const store = new Map<string, unknown>([['whoprompted.onboardingOffered', true]]);
    const ctx = {
      subscriptions: [] as unknown[],
      globalState: { get: (k: string, d?: unknown) => (store.has(k) ? store.get(k) : d), update: async (k: string, v: unknown) => void store.set(k, v) },
      extension: { extensionPath: resolve(__dirname, '..'), packageJSON: { version: '1.1.0' } },
    };
    registerOnboarding(ctx as never);
    await until(() => ctx.subscriptions.length >= 3, 'start-up to find Node.js');
    await sleep(150);
    ui.answer = (c: UiCall) => {
      const key = c.type === 'pick' ? c.title : 'message' in c ? c.message : '';
      if (/agent hooks/.test(key) && c.type === 'pick') return c.items.find((i: any) => i.act === 'install');
      if (/set up capture for which agents/.test(key) && c.type === 'pick') return c.items.filter((i: any) => ['claude-code', 'codex'].includes(i.agent?.slug));
      if (/where should capture run/.test(key) && c.type === 'pick') return c.items.find((i: any) => i.scope === 'repo');
      if (/Share captured records/.test(key) && c.type === 'pick') return c.items.find((i: any) => i.value === false);
      if (/apply \d+ change\(s\)/.test(key)) return 'Apply';
    };
    await state.commands.get('whoprompted.manageHooks')!();
    const diffs = ui.log.filter((c): c is Extract<UiCall, { type: 'diff' }> => c.type === 'diff');
    assert.equal(diffs.filter((d) => /info\/exclude/.test(d.title)).length, 1, diffs.map((d) => d.title).join(' | '));
    assert.ok(!ui.log.some((c) => 'message' in c && /changed since the preview|not changed:/.test(c.message)), 'no warning');
    assert.ok(existsSync(join(root, '.claude', 'settings.local.json')) && existsSync(join(root, '.codex', 'hooks.json')));
    const lines = readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8').split('\n');
    for (const f of ['/.claude/settings.local.json', '/.codex/hooks.json']) assert.equal(lines.filter((l) => l === f).length, 1, f);
    assert.equal(git(root, 'status', '--porcelain'), '');
  });
});

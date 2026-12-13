// The read model since 1.0.1: caps on untrusted packs (#32, ADR 0021), reload only what changed and release (#55, ADR 0026), and other agents' spool records (#88, #92).
import './setup';
import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Repo, Store, type Entry } from '../src/extension/store';
import { lineHash } from '../src/hooks/spool';
import { repo as mkRepo, put } from './helpers';
import { reset, state, workspace, Uri } from './vscode-stub';

const rec = (id: string, ms: number, file = 'a.ts', ranges: unknown[] = [{ start_line: 1, end_line: 1 }], hashes?: string[][]) => ({
  version: '0.1',
  id,
  timestamp: new Date(ms).toISOString(),
  tool: { name: 'claude-code' },
  files: [{ path: file, conversations: [{ contributor: { type: 'ai' }, ranges }] }],
  metadata: { 'io.github.whoprompted': { session_id: 's', ...(hashes ? { line_hashes: hashes } : {}) } },
});
const jsonl = (...recs: unknown[]) => recs.map((r) => JSON.stringify(r)).join('\n') + '\n';

function open(root: string) {
  reset();
  let wake: () => void = () => {};
  const next = () => new Promise<void>((r) => (wake = r));
  const first = next();
  const r = new Repo(root, join(root, '.git'), () => wake());
  return { r, first, next };
}
async function load(root: string) {
  const { r, first } = open(root);
  await first;
  r.dispose();
  return r.index;
}

test('a pack over 16 MB, and a pack that is not a regular file, are skipped whole while the others load (#32 AC1, ADR 0021)', async () => {
  const root = mkRepo();
  put(join(root, '.agent-trace', 'a-good.jsonl'), jsonl(rec('good', 1_000_000)));
  writeFileSync(join(root, '.agent-trace', 'b-huge.jsonl'), jsonl(rec('huge', 2_000_000)) + ' '.repeat(16 * 1024 * 1024));
  symlinkSync('/dev/zero', join(root, '.agent-trace', 'c-zero.jsonl')); // reports size 0 and never ends if read
  const t = performance.now();
  const list = (await load(root)).get('a.ts')!;
  assert.ok(performance.now() - t < 10_000);
  assert.deepEqual(
    list.map((e) => e.ms),
    [1_000_000],
  );
});

test('a file keeps at most 50,000 ranges, the newest; the oldest are the ones dropped (#32 AC2, ADR 0021)', async () => {
  const root = mkRepo();
  const ranges = Array.from({ length: 1000 }, () => ({ start_line: 1, end_line: 1 }));
  const lines = Array.from({ length: 52 }, (_, i) => JSON.stringify(rec(`r${i}`, 1_000_000 + i * 1000, 'a.ts', ranges))); // 52,000 ranges
  put(join(root, '.agent-trace', 'big.jsonl'), lines.join('\n') + '\n');
  const list = (await load(root)).get('a.ts')!;
  assert.equal(list.length, 50_000);
  const times = new Set(list.map((e) => e.ms));
  assert.ok(times.has(1_000_000 + 51 * 1000), 'the newest record is kept');
  assert.ok(!times.has(1_000_000), 'the oldest record is dropped');
  assert.ok(!times.has(1_000_000 + 1000), 'and the next oldest');
});

test('a file keeps at most 500,000 line hashes: past that, the oldest ranges go and a kept range is never older than a dropped one (#32 AC3)', async () => {
  const root = mkRepo();
  const h = lineHash('x');
  const ranges = Array.from({ length: 30 }, () => ({ start_line: 1, end_line: 1000 }));
  const hashes = ranges.map(() => Array.from({ length: 1000 }, () => h));
  const lines = Array.from({ length: 20 }, (_, i) => JSON.stringify(rec(`h${i}`, 1_000_000 + i * 1000, 'a.ts', ranges, hashes))); // 600,000 hashes
  put(join(root, '.agent-trace', 'hashes.jsonl'), lines.join('\n') + '\n');
  const list = (await load(root)).get('a.ts')!;
  assert.equal(list.length, 500);
  const oldestKept = Math.min(...list.map((e) => e.ms));
  assert.ok(oldestKept >= 1_000_000 + 3 * 1000, 'whole older records fall off first');
  assert.equal(list[0].ms, 1_000_000 + 19 * 1000);
});

test('a reload keeps the list of every file that did not change, and a deleted pack drops its records (#55, ADR 0026)', async () => {
  const root = mkRepo();
  put(join(root, '.agent-trace', 'one.jsonl'), jsonl(rec('a1', 1_000_000, 'a.ts'), rec('b1', 1_000_000, 'b.ts')));
  const { r, first, next } = open(root);
  await first;
  const [a, b] = [r.index.get('a.ts')!, r.index.get('b.ts')!];
  assert.equal(a.length, 1);
  // a second pack adds a record to b.ts only
  put(join(root, '.agent-trace', 'two.jsonl'), jsonl(rec('b2', 2_000_000, 'b.ts')));
  let done = next();
  state.watchers[0].fire('create');
  await done;
  assert.strictEqual(r.index.get('a.ts'), a, 'a.ts: the same array, so nothing downstream recomputes');
  assert.notStrictEqual(r.index.get('b.ts'), b);
  assert.equal(r.index.get('b.ts')!.length, 2);
  // a deleted pack drops its records
  rmSync(join(root, '.agent-trace', 'two.jsonl'));
  done = next();
  state.watchers[0].fire('delete');
  await done;
  assert.equal(r.index.get('b.ts')!.length, 1);
  r.dispose();
});

test('Store.release disposes a repository with no workspace folder and no open document in it, and keeps one that has either (#55, ADR 0026)', async () => {
  reset();
  const root = mkRepo({ 'a.ts': 'x\n' });
  const store = new Store();
  const first = store.repoFor(join(root, 'a.ts'))!;
  workspace.workspaceFolders = [{ uri: Uri.file(root) }];
  store.release();
  assert.strictEqual(store.repoFor(join(root, 'a.ts')), first, 'a workspace folder holds it');
  workspace.workspaceFolders = undefined;
  workspace.textDocuments = [{ uri: Uri.file(join(root, 'a.ts')) }];
  store.release();
  assert.strictEqual(store.repoFor(join(root, 'a.ts')), first, 'an open document holds it');
  store.release({ uri: Uri.file(join(root, 'a.ts')) } as never); // that document is closing
  const again = store.repoFor(join(root, 'a.ts'))!;
  assert.notStrictEqual(again, first, 'released, and loaded again on the next file');
  workspace.textDocuments = [];
  store.dispose();
});

test("other agents' local records are kept with the model only their own part can read; a record with a bad model field is kept without it (#88, #89, #92, #54)", async () => {
  const root = mkRepo();
  const dir = (n: string) => join(root, '.git', 'whoprompted', 'pending', n);
  const base = { timestamp: '2026-12-02T10:00:00Z', session_id: 's', ranges: [{ start_line: 1, end_line: 1 }], line_hashes: [[lineHash('z')]] };
  put(dir('c.json'), JSON.stringify({ ...base, id: 'c', file: 'codex.ts', tool: { name: 'codex' }, model: 'gpt-5' }));
  put(dir('c2.json'), JSON.stringify({ ...base, id: 'c2', file: 'codex2.ts', tool: { name: 'codex' }, model: 7 }));
  put(dir('o.json'), JSON.stringify({ ...base, id: 'o', file: 'oc.ts', tool: { name: 'opencode' }, model: 'anthropic/claude-x' }));
  put(dir('p.json'), JSON.stringify({ ...base, id: 'p', file: 'copilot.ts', tool: { name: 'copilot' }, model: '', call: 'tc-1' }));
  put(dir('u.json'), JSON.stringify({ ...base, id: 'u', file: 'unknown.ts', tool: { name: 'someagent' }, model: 'x' })); // no part: no model lookup
  const index = await load(root);
  const one = (f: string): Entry => index.get(f)![0];
  assert.equal(one('codex.ts').tool, 'codex');
  assert.equal((one('codex.ts').pending as any).model, 'gpt-5');
  assert.equal(one('codex2.ts').pending, undefined, 'the part says the record cannot be read for its model');
  assert.equal(one('codex2.ts').ai, true);
  assert.equal(one('oc.ts').tool, 'opencode');
  assert.ok(one('copilot.ts').pending, 'copilot looks again later');
  assert.equal(one('unknown.ts').pending, undefined);
  assert.equal(one('unknown.ts').tool, 'someagent');
});

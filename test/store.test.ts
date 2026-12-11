import './setup';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { Repo, Store, type Entry } from '../src/extension/store';
import { lineHash } from '../src/hooks/spool';
import { repo as mkRepo, put } from './helpers';
import { state, reset } from './vscode-stub';

const H = (s: string) => lineHash(s);
const pack = (o: any) => ({
  version: '0.1',
  id: 'r1',
  timestamp: '2026-12-01T10:00:00Z',
  tool: { name: 'claude-code', version: '2.1.0' },
  files: [{ path: 'a.ts', conversations: [{ contributor: { type: 'ai', model_id: 'anthropic/claude-opus-5-5' }, ranges: [{ start_line: 1, end_line: 2, content_hash: 'sha256:abc' }] }] }],
  metadata: { 'io.github.whoprompted': { session_id: 'sess-1', line_hashes: [[H('x'), H('y')]] } },
  ...o,
});
const pending = (o: any = {}) => ({
  id: 'p1',
  timestamp: '2026-12-02T10:00:00Z',
  session_id: 'sess-2',
  tool_use_id: 'toolu_1',
  transcript_path: '/t.jsonl',
  file: 'a.ts',
  ranges: [{ start_line: 3, end_line: 3, content_hash: 'sha256:def' }],
  line_hashes: [[H('z')]],
  ...o,
});
const jsonl = (...recs: unknown[]) => recs.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n';

/** Load a Repo once and return its index. */
async function load(root: string): Promise<Map<string, Entry[]>> {
  reset();
  const r = await new Promise<Repo>((resolve) => {
    const x: Repo = new Repo(root, join(root, '.git'), () => resolve(x));
  });
  r.dispose();
  return r.index;
}

test('a pack record becomes entries with per-line hashes, model and session (#3 AC1, #5)', async () => {
  const root = mkRepo();
  put(join(root, '.agent-trace', 'p.jsonl'), jsonl(pack({})));
  const e = (await load(root)).get('a.ts')![0];
  assert.deepEqual([e.start, e.end, e.hash, e.ai, e.tool, e.model, e.session], [1, 2, 'sha256:abc', true, 'claude-code', 'anthropic/claude-opus-5-5', 'sess-1']);
  assert.deepEqual(e.lines, [H('x'), H('y')]);
  assert.equal(e.ms, Date.parse('2026-12-01T10:00:00Z'));
});

test('pack content is untrusted: bad versions, ids, times, ranges and hashes are dropped, strings are capped (ADR 0006)', async () => {
  const root = mkRepo();
  const bad = [
    pack({ id: 'v', version: '9.9' }),
    pack({ id: undefined }),
    pack({ id: 'nt', timestamp: 'yesterday' }),
    pack({ id: 'nf', files: 'x' }),
    pack({
      id: 'zero',
      files: [
        {
          path: 'z.ts',
          conversations: [
            { contributor: { type: 'ai' }, ranges: [{ start_line: 0, end_line: 1 }, { start_line: 5, end_line: 2 }, { start_line: 1.5, end_line: 2 }, { start_line: '1', end_line: 2 }, null] },
          ],
        },
      ],
    }),
    '{broken json',
    JSON.stringify(pack({ id: 'huge', pad: 'x'.repeat(1_000_000) })), // valid JSON, but longer than any record the store will parse
    pack({ id: 'nopath', files: [{ conversations: [] }] }),
  ];
  put(join(root, '.agent-trace', 'p.jsonl'), jsonl(...bad));
  assert.equal((await load(root)).size, 0);

  const long = 'L'.repeat(500);
  put(
    join(root, '.agent-trace', 'q.jsonl'),
    jsonl(
      pack({
        id: 'caps',
        tool: { name: long },
        files: [
          {
            path: 'c.ts',
            conversations: [
              { contributor: { type: 'human' }, ranges: [{ start_line: 1, end_line: 3 }] },
              { contributor: { type: 'ai', model_id: long }, ranges: [{ start_line: 4, end_line: 4 }] },
            ],
          },
        ],
        metadata: {
          'io.github.whoprompted': {
            session_id: long,
            line_hashes: [
              [H('a'), 'not-a-hash', H('c')],
              [H('d'), H('e')],
            ],
          },
        },
      }),
    ),
  );
  const [human, ai] = (await load(root)).get('c.ts')!;
  assert.equal(human.ai, false);
  assert.equal(human.lines, undefined); // one malformed hash voids that range's hashes
  assert.equal(human.tool.length, 200);
  assert.equal(human.session!.length, 200);
  assert.equal(ai.model!.length, 200);
  assert.deepEqual(ai.lines, [H('d')]); // more hashes than the range has lines: cut to its length
});

test('version 0.1.0 packs are read; a duplicate id is read once; a committed pack beats the spool copy (#3 AC12, ADR 0006)', async () => {
  const root = mkRepo();
  put(join(root, '.agent-trace', 'a.jsonl'), jsonl(pack({ id: 'dup', version: '0.1.0' }), pack({ id: 'dup' })));
  put(join(root, '.git', 'whoprompted', 'pending', 'x.json'), JSON.stringify(pending({ id: 'dup' })));
  const list = (await load(root)).get('a.ts')!;
  assert.equal(list.length, 1);
  assert.equal(list[0].session, 'sess-1');
});

test('spool records in pending/ and inflight/<pack>/ are read; dotfiles, tmp and non-json are not (#3 AC3, AC9)', async () => {
  const root = mkRepo();
  const sp = (...p: string[]) => join(root, '.git', 'whoprompted', ...p);
  put(sp('pending', 'a.json'), JSON.stringify(pending({ id: 'a' })));
  put(sp('inflight', 'pk', 'b.json'), JSON.stringify(pending({ id: 'b' })));
  put(sp('pending', '.c.json'), JSON.stringify(pending({ id: 'c' })));
  put(sp('pending', 'd.tmp'), JSON.stringify(pending({ id: 'd' })));
  put(sp('pending', 'e.json'), JSON.stringify(pending({ id: 'e', transcript_path: 5 })));
  put(sp('pending', 'f.json'), '{nope');
  const list = (await load(root)).get('a.ts')!;
  assert.deepEqual(list.map((e) => e.pending?.id ?? 'no-pending').sort(), ['a', 'b', 'no-pending']);
  assert.ok(list.every((e) => e.ai && e.tool === 'claude-code'));
});

test('a local record names its agent in tool.name: absent is Claude Code, any valid slug is shown, anything else is unknown (#51 AC1-AC4, ADR 0015)', async () => {
  const root = mkRepo();
  const sp = (n: string) => join(root, '.git', 'whoprompted', 'pending', `${n}.json`);
  const cases: [string, unknown, string][] = [
    ['absent', undefined, 'claude-code'],
    ['claude', { name: 'claude-code' }, 'claude-code'],
    ['codex', { name: 'codex' }, 'codex'],
    ['future', { name: 'amp-2' }, 'amp-2'], // no allow-list: an agent added later shows without an update
    ['max', { name: 'a'.repeat(32) }, 'a'.repeat(32)],
    ['null', null, 'unknown'],
    ['string', 'codex', 'unknown'],
    ['number', 7, 'unknown'],
    ['array', ['codex'], 'unknown'],
    ['nameless', {}, 'unknown'],
    ['empty', { name: '' }, 'unknown'],
    ['wrong type', { name: 5 }, 'unknown'],
    ['long', { name: 'a'.repeat(33) }, 'unknown'],
    ['upper', { name: 'Codex' }, 'unknown'],
    ['dash first', { name: '-codex' }, 'unknown'],
    ['chars', { name: 'co dex' }, 'unknown'],
    ['markup', { name: '[x](command:evil)' }, 'unknown'],
  ];
  // one file per case, so each record is read back on its own
  cases.forEach(([n, tool], i) => put(sp(n), JSON.stringify(pending({ id: `p${i}`, file: `f${i}.ts`, ...(tool === undefined ? {} : { tool }) }))));
  const index = await load(root);
  cases.forEach(([n, , want], i) => {
    const e = index.get(`f${i}.ts`)?.[0]; // a malformed tool never drops the record or throws
    assert.ok(e, `${n}: record kept`);
    assert.equal(e.tool, want, n);
    assert.equal(e.ai, true, n);
    assert.equal(!!e.pending, want === 'claude-code', `${n}: the Claude Code model lookup only for Claude Code`);
  });
  // AC6: a committed record keeps the 1.0 rule (any string, capped), the slug check is for local records only
  put(join(root, '.agent-trace', 'c.jsonl'), jsonl(pack({ id: 'c1', tool: { name: 'Some Agent' } })));
  assert.equal((await load(root)).get('a.ts')![0].tool, 'Some Agent');
});

test('a file watcher event reloads the index and notifies (#3 AC9)', async () => {
  const root = mkRepo();
  reset();
  let calls = 0;
  let wake: () => void = () => {};
  const next = () => new Promise<void>((r) => (wake = r));
  const first = next();
  const r = new Repo(root, join(root, '.git'), () => (calls++, wake()));
  await first;
  assert.equal(r.index.size, 0);
  assert.equal(state.watchers.length, 2);
  put(join(root, '.agent-trace', 'late.jsonl'), jsonl(pack({ id: 'late' })));
  const second = next();
  state.watchers[0].fire('create');
  state.watchers[0].fire('change'); // debounced into one reload
  await second;
  assert.equal(r.index.get('a.ts')!.length, 1);
  assert.equal(calls, 2);
  r.dispose();
});

test('Store: one Repo per repository, none outside a repository, change events pass through (#3 AC11)', async () => {
  reset();
  const root = mkRepo({ 'a.ts': 'x\n' });
  const store = new Store();
  assert.equal(store.repoFor(join(root, 'nope', '..', 'x')), store.repoFor(join(root, 'a.ts')));
  assert.equal(store.repoFor(join(root, 'a.ts'))?.root, root);
  assert.equal(store.repoFor(join('/', 'definitely-not-a-repo', 'x')), undefined);
  let fired = 0;
  store.onDidChange(() => fired++);
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(fired >= 1);
  store.dispose();
});

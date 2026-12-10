import './setup';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { capture, MAX_HASHED_LINES } from '../src/hooks/capture';
import { gitPath, share } from '../src/hooks/share';
import { META_KEY } from '../src/hooks/spool';
import { resolveTurn } from '../src/hooks/transcript';
import { event, git, put, repo, tmp } from './helpers';

const spoolOf = (root: string, sub: string) => (existsSync(join(root, '.git', 'whoprompted', sub)) ? readdirSync(join(root, '.git', 'whoprompted', sub)) : []);
const packs = (root: string) => (existsSync(join(root, '.agent-trace')) ? readdirSync(join(root, '.agent-trace')).filter((n) => n.endsWith('.jsonl')) : []);
const packRecords = (root: string) =>
  packs(root).flatMap((n) =>
    readFileSync(join(root, '.agent-trace', n), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l)),
  );

/** share() runs git in the process cwd, like the pre-commit hook does. */
function inRepo<T>(root: string, fn: () => T): T {
  const old = process.cwd();
  process.chdir(root);
  try {
    return fn();
  } finally {
    process.chdir(old);
  }
}

let seq = 0;
function edit(root: string, name: string, text: string, extra: Partial<Parameters<typeof event>[0]> = {}) {
  const file = join(root, name);
  put(file, text);
  capture(event({ tool: 'Write', file, create: true, content: text, toolUseId: `toolu_auto${++seq}`, ...extra }));
}

const assistant = (id: string, model: string, version = '2.1.0') => JSON.stringify({ type: 'assistant', version, message: { model, content: [{ type: 'tool_use', id, name: 'Edit', input: {} }] } });

test('share packs the records of staged files, stages the pack, and moves the spool aside (#2 AC6, AC11)', () => {
  const root = repo();
  edit(root, 'a.ts', 'alpha\n', { toolUseId: 'toolu_a' });
  edit(root, 'b.ts', 'beta\n', { toolUseId: 'toolu_b' });
  git(root, 'add', 'a.ts'); // b.ts stays unstaged
  inRepo(root, share);

  assert.equal(packs(root).length, 1);
  const recs = packRecords(root);
  assert.equal(recs.length, 1);
  const r = recs[0];
  assert.equal(r.version, '0.1');
  assert.equal(r.tool.name, 'claude-code');
  assert.equal(r.tool.version, 'unknown');
  assert.equal(r.files[0].path, 'a.ts');
  assert.equal(r.files[0].conversations[0].contributor.type, 'ai');
  assert.equal(r.files[0].conversations[0].contributor.model_id, undefined); // no transcript: never a guess (#2 AC5)
  assert.equal(r.metadata[META_KEY].session_id, '11111111-2222-3333-4444-555555555555');
  assert.equal(r.metadata[META_KEY].line_hashes.length, 1);
  const raw = readFileSync(join(root, '.agent-trace', packs(root)[0]), 'utf8');
  for (const local of ['toolu_a', 'transcript_path', root]) assert.ok(!raw.includes(local), `pack must not contain ${local}`);
  assert.ok(git(root, 'ls-files', '--cached', '--', '.agent-trace').includes('.jsonl')); // staged (added with -f)
  assert.equal(spoolOf(root, 'pending').length, 1); // b.ts record
  assert.equal(spoolOf(root, 'inflight').length, 1);
});

test('after the commit holds the pack, the in-flight records are dropped on the next run (#2 AC10)', () => {
  const root = repo();
  edit(root, 'a.ts', 'alpha\n');
  git(root, 'add', 'a.ts');
  inRepo(root, share);
  git(root, 'commit', '-q', '-m', 'with pack');
  inRepo(root, share);
  assert.equal(spoolOf(root, 'inflight').length, 0);
  assert.equal(spoolOf(root, 'pending').length, 0);
  assert.equal(packs(root).length, 1);
});

test('an aborted commit (reset) returns the records to the spool and removes the unused pack (#2 AC10)', () => {
  const root = repo();
  edit(root, 'a.ts', 'alpha\n');
  git(root, 'add', 'a.ts');
  inRepo(root, share);
  git(root, 'reset', '-q'); // the commit never happened: pack unstaged, a.ts unstaged
  inRepo(root, share);
  assert.equal(spoolOf(root, 'inflight').length, 0);
  assert.equal(spoolOf(root, 'pending').length, 1);
  assert.equal(packs(root).length, 0);
  // and a later commit of the file shares it
  git(root, 'add', 'a.ts');
  inRepo(root, share);
  assert.equal(packRecords(root).length, 1);
});

test('a staged pack whose commit is still to come is kept, not duplicated', () => {
  const root = repo();
  edit(root, 'a.ts', 'alpha\n');
  git(root, 'add', 'a.ts');
  inRepo(root, share);
  inRepo(root, share); // second pre-commit run before the commit finished
  assert.equal(packs(root).length, 1);
  assert.equal(spoolOf(root, 'inflight').length, 1);
});

test('share never throws or prints outside a repository, with a malformed record, or with nothing to do (#2 AC9)', () => {
  const loose = tmp('loose');
  inRepo(loose, share);
  const root = repo();
  mkdirSync(join(root, '.git', 'whoprompted', 'pending'), { recursive: true });
  writeFileSync(join(root, '.git', 'whoprompted', 'pending', 'bad.json'), '{not json');
  git(root, 'add', '-A');
  inRepo(root, share);
  assert.equal(packs(root).length, 0);
  assert.equal(spoolOf(root, 'pending').length, 1); // left alone
});

test('the model comes from the session transcript of that tool_use; a synthetic model is dropped (#2 AC5, ADR 0004)', () => {
  const root = repo();
  const dir = tmp('claude');
  const transcript = join(dir, 'sess.jsonl');
  writeFileSync(transcript, [assistant('toolu_real', 'claude-opus-5-5'), assistant('toolu_syn', '<synthetic>')].join('\n') + '\n');
  edit(root, 'a.ts', 'alpha\n', { toolUseId: 'toolu_real', transcript });
  edit(root, 'b.ts', 'beta\n', { toolUseId: 'toolu_syn', transcript });
  edit(root, 'c.ts', 'gamma\n', { toolUseId: 'toolu_other', transcript });
  git(root, 'add', '-A');
  inRepo(root, share);
  const by = Object.fromEntries(packRecords(root).map((r) => [r.files[0].path, r]));
  assert.equal(by['a.ts'].files[0].conversations[0].contributor.model_id, 'anthropic/claude-opus-5-5');
  assert.equal(by['a.ts'].tool.version, '2.1.0');
  assert.equal(by['b.ts'].files[0].conversations[0].contributor.model_id, undefined);
  assert.equal(by['c.ts'].files[0].conversations[0].contributor.model_id, undefined);
});

test('a subagent edit reads its model from the subagent transcript, not the main one (#2 AC5)', () => {
  const dir = tmp('claude');
  const main = join(dir, 'sess.jsonl');
  mkdirSync(join(dir, 'sess', 'subagents'), { recursive: true });
  writeFileSync(main, assistant('toolu_x', 'main-model') + '\n');
  writeFileSync(join(dir, 'sess', 'subagents', 'agent-ag1.jsonl'), assistant('toolu_x', 'sub-model') + '\n');
  const base = { id: 'i', timestamp: '', session_id: 's', tool_use_id: 'toolu_x', transcript_path: main, file: 'f', ranges: [] };
  assert.equal(resolveTurn(base).model, 'main-model');
  assert.equal(resolveTurn({ ...base, agent_id: 'ag1' }).model, 'sub-model');
  assert.deepEqual(resolveTurn({ ...base, agent_id: 'nope' }), {});
});

test('transcript lookups: unreadable, malformed lines, non-assistant echoes; the cache follows the file mtime', () => {
  const dir = tmp('claude');
  const t = join(dir, 's.jsonl');
  const p = { id: 'i', timestamp: '', session_id: 's', tool_use_id: 'toolu_1', transcript_path: t, file: 'f', ranges: [] };
  assert.deepEqual(resolveTurn(p), {}); // missing file
  writeFileSync(t, ['{"type":"user","message":{"content":[{"type":"tool_use","id":"toolu_1"}]}}', '{"tool_use" broken', assistant('toolu_1', 'm1')].join('\n'));
  utimesSync(t, new Date(1_000_000), new Date(1_000_000));
  assert.equal(resolveTurn(p).model, 'm1');
  writeFileSync(t, assistant('toolu_1', 'm2'));
  utimesSync(t, new Date(2_000_000), new Date(2_000_000)); // transcripts grow during a session
  assert.equal(resolveTurn(p).model, 'm2');
  assert.deepEqual(resolveTurn({ ...p, tool_use_id: '' }), {});
});

test('two branches that each added a pack merge without conflict and keep both (#2 AC7)', () => {
  const root = repo();
  git(root, 'checkout', '-q', '-b', 'one');
  edit(root, 'a.ts', 'alpha\n');
  git(root, 'add', 'a.ts');
  inRepo(root, share);
  git(root, 'commit', '-q', '-m', 'one');
  git(root, 'checkout', '-q', 'main');
  git(root, 'checkout', '-q', '-b', 'two');
  edit(root, 'b.ts', 'beta\n');
  git(root, 'add', 'b.ts');
  inRepo(root, share);
  git(root, 'commit', '-q', '-m', 'two');
  git(root, 'merge', '-q', '--no-edit', 'one');
  assert.equal(packRecords(root).length, 2);
});

// The store skips a pack line of 1,000,000 characters or more (store.ts MAX_LINE). Measured 2026-12-10: see #26.
const packLineSize = (root: string) => Math.max(...readdirSync(join(root, '.agent-trace')).map((n) => readFileSync(join(root, '.agent-trace', n), 'utf8').trim().length));

test('a record of MAX_HASHED_LINES contiguous lines stays well under the store line cap (#5)', () => {
  const root = repo();
  const text = Array.from({ length: MAX_HASHED_LINES }, (_, i) => `const value_${i} = compute(${i});`).join('\n') + '\n';
  edit(root, 'big.ts', text);
  git(root, 'add', 'big.ts');
  inRepo(root, share);
  assert.ok(packLineSize(root) < 500_000, `${packLineSize(root)} bytes`);
});

test('a record of thousands of separate ranges stays under the store line cap (#26)', { todo: 'bug #26: about 146 bytes per range, the cap breaks near 6,850 ranges' }, () => {
  const root = repo();
  const n = 14_000; // every other line changed: 7,000 separate ranges
  const file = join(root, 'scattered.ts');
  put(file, Array.from({ length: n }, (_, i) => `line_${i}();`).join('\n') + '\n');
  const hunk = { newStart: 1, lines: Array.from({ length: n }, (_, i) => (i % 2 ? '+x' : ' x')) };
  capture(event({ tool: 'Edit', file, patch: [hunk], toolUseId: 'toolu_scattered' }));
  git(root, 'add', 'scattered.ts');
  inRepo(root, share);
  assert.ok(packLineSize(root) < 1_000_000, `${packLineSize(root)} bytes`);
});

test('gitPath: bare git off Windows; on Windows only an absolute PATH entry, never the current folder (#36)', () => {
  const saved = process.env.PATH;
  try {
    assert.equal(gitPath(false), 'git');
    const planted = tmp('planted');
    put(join(planted, 'git'), '');
    process.env.PATH = ['.', '', 'relative/bin'].join(':');
    const cwd = process.cwd();
    process.chdir(planted); // a git sitting in the current folder, as in a hostile repo root
    try {
      const found = gitPath(true); // fixed install folders may hold a real git on this machine
      assert.ok(found === undefined || (isAbsolute(found) && !found.startsWith(planted)));
    } finally {
      process.chdir(cwd);
    }
    const good = tmp('good');
    put(join(good, 'git'), '');
    process.env.PATH = good;
    assert.equal(gitPath(true), join(good, 'git'));
  } finally {
    process.env.PATH = saved;
  }
});

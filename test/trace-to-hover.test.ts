// Capture -> store -> attribution with the real pieces (#45): dist/hook.js writes the record, the store reads it
// (from the spool, then from the committed pack), and the hover provider answers for the file's text on disk.
import './setup';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { register } from '../src/extension/attribution';
import { Repo } from '../src/extension/store';
import { event, git, node, put, repo } from './helpers';
import { EventEmitter, Position, reset, state } from './vscode-stub';

const HOOK = resolve(__dirname, '..', 'dist', 'hook.js');
assert.ok(existsSync(HOOK), 'dist/hook.js is missing: run `npm run build` first (npm test does)');

const AGENT = ['alphaOperation();', 'betaOperation();', 'gammaOperation();'];
const HEAD = Array.from({ length: 9 }, (_, i) => `head ${i + 1};`);
const PATCH = { newStart: 9, lines: [' head 9;', ...AGENT.map((l) => '+' + l), ' tail;'] }; // the agent wrote lines 10-12

/** The 1-based lines of `text` that the hover provider attributes to the agent, reading the repo's records the way the extension does. */
async function attributed(root: string, text: string[]): Promise<number[]> {
  reset();
  const r = await new Promise<Repo>((resolve) => {
    const x: Repo = new Repo(root, join(root, '.git'), () => resolve(x));
  });
  r.dispose();
  const ctx = { subscriptions: [] as { dispose(): void }[] };
  register({ repoFor: () => r, onDidChange: new EventEmitter<void>().event } as never, ctx as never);
  const doc = {
    uri: { scheme: 'file', fsPath: join(root, 'a.ts') },
    version: 1,
    lineCount: text.length,
    getText: () => text.join('\n'),
    lineAt: (i: number) => ({ text: text[i], range: { end: new Position(i, text[i].length) } }),
  };
  const hit = text.flatMap((_, i) => (state.hoverProviders[0].provideHover(doc, new Position(i, 0))?.contents.value.startsWith('changed since') === false ? [i + 1] : []));
  ctx.subscriptions.forEach((s) => s.dispose());
  return hit;
}

/** Capture an Edit of lines 10-12 against `text` as the file on disk, then check the spool and the committed pack give the same answer. */
async function flow(text: string[], want: number[]) {
  const root = repo();
  const hook = join(root, '.git', 'hooks', 'pre-commit');
  put(hook, `#!/bin/sh\n"${process.execPath}" "${HOOK}" share || true\n`);
  chmodSync(hook, 0o755);
  put(join(root, 'a.ts'), text.join('\n') + '\n');
  const r = node(HOOK, [], { cwd: root, input: JSON.stringify(event({ tool: 'Edit', file: join(root, 'a.ts'), patch: [PATCH] })) });
  assert.equal(r.status, 0);
  assert.deepEqual(await attributed(root, text), want, 'from the spool');
  git(root, 'add', 'a.ts');
  git(root, 'commit', '-q', '-m', 'edit');
  const pack = git(root, 'ls-tree', '-r', '--name-only', 'HEAD', '--', '.agent-trace');
  assert.match(pack, /\.jsonl$/);
  assert.ok(readFileSync(join(root, pack), 'utf8').includes('line_hashes'));
  assert.deepEqual(await attributed(root, text), want, 'from the committed pack');
}

test('untouched edit: exactly the agent lines are attributed (#45 AC6)', () => flow([...HEAD, ...AGENT, 'tail;'], [10, 11, 12]));

test('3 lines inserted above before capture: the agent lines at 13-15 are attributed, old 7-9 are not (#45 AC3)', () => flow(['new 1;', 'new 2;', 'new 3;', ...HEAD, ...AGENT, 'tail;'], [13, 14, 15]));

test('a formatter re-indented the agent lines: still attributed (#45 AC4)', () => flow([...HEAD, ...AGENT.map((l) => '    ' + l), 'tail;'], [10, 11, 12]));

test('a formatter rewrote one line beyond whitespace: that line is not credited to the agent (#80 labels it changed), its neighbours are, nothing else is (#45 AC4)', () =>
  flow([...HEAD, 'alphaOperation();', 'betaOperation(1);', 'gammaOperation();', 'tail;'], [10, 12]));

// #26 AC1, AC2 (ADR 0038): one Edit of N separate one-line changes, the issue's repro shapes. Before the fix such a record was over the
// reader's line cap and every changed line showed nothing. Now capture writes several records, and every changed line is attributed,
// from the spool and from the committed pack; no unchanged line is (AC3). 20,000 is the MAX_HASHED_LINES boundary, so its records carry line_hashes.
async function wide(n: number) {
  const root = repo();
  const hook = join(root, '.git', 'hooks', 'pre-commit');
  put(hook, `#!/bin/sh\n"${process.execPath}" "${HOOK}" share || true\n`);
  chmodSync(hook, 0o755);
  const text = Array.from({ length: 2 * n }, (_, j) => (j % 2 === 0 ? `agentOperation${j}();` : `keepLine${j};`));
  put(join(root, 'a.ts'), text.join('\n') + '\n');
  const patch = Array.from({ length: n }, (_, i) => ({ newStart: 2 * i + 1, lines: [`+agentOperation${2 * i}();`] }));
  const r = node(HOOK, [], { cwd: root, input: JSON.stringify(event({ tool: 'Edit', file: join(root, 'a.ts'), patch })) });
  assert.equal(r.status, 0);
  const pending = readdirSync(join(root, '.git', 'whoprompted', 'pending')).filter((f) => f.endsWith('.json'));
  assert.ok(pending.length > 1, `split into several records: ${pending.length}`);
  const want = Array.from({ length: n }, (_, i) => 2 * i + 1);
  assert.deepEqual(await attributed(root, text), want, 'from the spool');
  git(root, 'add', 'a.ts');
  git(root, 'commit', '-q', '-m', 'edit');
  const pack = git(root, 'ls-tree', '-r', '--name-only', 'HEAD', '--', '.agent-trace');
  const lines = readFileSync(join(root, pack), 'utf8').trim().split('\n');
  assert.ok(lines.length >= pending.length, 'every record is in the pack');
  assert.ok(
    lines.every((l) => l.length < 1_000_000),
    'every pack line is under the reader cap',
  );
  if (n <= 20_000) assert.ok(lines.some((l) => l.includes('line_hashes')));
  assert.deepEqual(await attributed(root, text), want, 'from the committed pack');
}

for (const n of [7_000, 10_000, 20_000]) test(`a wide edit of ${n.toLocaleString('en')} separate changes is attributed line for line, before and after commit (#26 AC1)`, () => wide(n));

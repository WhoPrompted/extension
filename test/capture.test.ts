import './setup';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { capture, MAX_HASHED_LINES, MAX_RECORD_BYTES } from '../src/hooks/capture';
import { findRepo } from '../src/hooks/repo';
import { hash, isStrong, lineHash } from '../src/hooks/spool';
import { event, git, put, repo, tmp } from './helpers';

const pendingDir = (root: string) => join(root, '.git', 'whoprompted', 'pending');
const records = (root: string) =>
  (existsSync(pendingDir(root)) ? readdirSync(pendingDir(root)) : []).filter((n) => n.endsWith('.json')).map((n) => JSON.parse(readFileSync(join(pendingDir(root), n), 'utf8')));

// #2 AC2, AC3: ranges are the lines the agent added or changed, numbered as in the file after the edit, with hashes of the real lines.
test('Edit with two separate hunks records each place, with content and per-line hashes (#2 AC2, AC3)', () => {
  const root = repo();
  const file = join(root, 'a.ts');
  const text = ['one', 'TWO', 'three', 'four', 'five', 'SIX', 'SEVEN', 'eight'].join('\n') + '\n';
  put(file, text);
  capture(
    event({
      tool: 'Edit',
      file,
      patch: [
        { newStart: 1, lines: [' one', '-two', '+TWO', ' three'] },
        { newStart: 5, lines: [' five', '-six', '-seven', '+SIX', '+SEVEN', ' eight'] },
      ],
    }),
  );
  const [r] = records(root);
  assert.equal(records(root).length, 1);
  assert.deepEqual(
    r.ranges.map((x: any) => [x.start_line, x.end_line]),
    [
      [2, 2],
      [6, 7],
    ],
  );
  assert.equal(r.ranges[0].content_hash, hash(['TWO']));
  assert.equal(r.ranges[1].content_hash, hash(['SIX', 'SEVEN']));
  assert.deepEqual(r.line_hashes, [['TWO'].map(lineHash), ['SIX', 'SEVEN'].map(lineHash)]);
  assert.equal(r.file, 'a.ts');
  assert.equal(r.session_id, '11111111-2222-3333-4444-555555555555');
});

test('unchanged context lines between additions split the range; adjacent additions merge', () => {
  const root = repo();
  const file = join(root, 'a.ts');
  put(file, 'a\nB\nc\nD\nE\n');
  capture(event({ tool: 'Edit', file, patch: [{ newStart: 1, lines: [' a', '+B', ' c', '+D', '+E'] }] }));
  assert.deepEqual(
    records(root)[0].ranges.map((x: any) => [x.start_line, x.end_line]),
    [
      [2, 2],
      [4, 5],
    ],
  );
});

test('Write that creates a file records the whole file; the trailing newline is not a line (#2 AC1)', () => {
  const root = repo();
  const file = join(root, 'new.ts');
  put(file, 'x\ny\nz\n');
  capture(event({ tool: 'Write', file, create: true, content: 'x\ny\nz\n' }));
  const [r] = records(root);
  assert.deepEqual([r.ranges[0].start_line, r.ranges[0].end_line], [1, 3]);
  assert.equal(r.ranges[0].content_hash, hash(['x', 'y', 'z']));
});

test('a CRLF file: content hash ignores the carriage return, line hashes ignore all whitespace (ADR 0003, 0008)', () => {
  const root = repo();
  const file = join(root, 'w.txt');
  put(file, 'a\r\nb\r\n');
  capture(event({ tool: 'Write', file, create: true, content: 'a\r\nb\r\n' }));
  const [r] = records(root);
  assert.equal(r.ranges[0].content_hash, hash(['a', 'b']));
  assert.deepEqual(r.line_hashes[0], [lineHash('a'), lineHash('b')]);
});

test('nothing is recorded for deletions, other tools, other events, outside a repository, or garbage (#2 AC1, AC9)', () => {
  const root = repo();
  const file = join(root, 'a.ts');
  put(file, 'keep\n');
  capture(event({ tool: 'Edit', file, patch: [{ newStart: 1, lines: [' keep', '-gone'] }] })); // delete-only
  capture({ ...event({ tool: 'Edit', file, patch: [{ newStart: 1, lines: ['+keep'] }] }), tool_name: 'Bash' });
  capture({ ...event({ tool: 'Edit', file, patch: [{ newStart: 1, lines: ['+keep'] }] }), hook_event_name: 'PreToolUse' });
  capture({ ...event({ tool: 'Edit', file, patch: [{ newStart: 1, lines: ['+keep'] }] }), tool_response: undefined });
  capture({ ...event({ tool: 'Edit', file: 'x', patch: [{ newStart: 1, lines: ['+k'] }] }), tool_input: {}, tool_response: { structuredPatch: [] } });
  capture(null);
  capture('text');
  assert.equal(records(root).length, 0);

  const loose = tmp('loose');
  put(join(loose, 'f.ts'), 'q\n');
  capture(event({ tool: 'Write', file: join(loose, 'f.ts'), create: true, content: 'q\n' }));
  assert.equal(existsSync(join(loose, '.git')), false);
});

test('lines that moved or a missing file: the range is kept, content_hash is left out, line hashes still come from the agent (#45, ADR 0013)', () => {
  const root = repo();
  const file = join(root, 'short.ts');
  put(file, 'only one line\n'); // two lines after split, the patch claims line 5
  capture(event({ tool: 'Edit', file, toolUseId: 'toolu_moved', patch: [{ newStart: 5, lines: ['+x'] }] }));
  capture(event({ tool: 'Edit', file: join(root, 'missing.ts'), toolUseId: 'toolu_gone', patch: [{ newStart: 1, lines: ['+x'] }] }));
  const recs = records(root);
  assert.equal(recs.length, 2);
  for (const r of recs) {
    assert.equal(r.ranges[0].content_hash, undefined);
    assert.deepEqual(r.line_hashes, [[lineHash('x')]]);
  }
});

// #45: a formatter hook runs in parallel with capture, so the file may already differ from what the agent wrote.
const AGENT = ['alpha();', 'beta();', 'gamma();'];
const HEAD = Array.from({ length: 9 }, (_, i) => `head ${i + 1};`);
const patchAt10 = { newStart: 9, lines: [' head 9;', ...AGENT.map((l) => '+' + l), ' tail;'] };
const only = (root: string) => {
  assert.equal(records(root).length, 1);
  return records(root)[0];
};

test("lines inserted above before capture: line hashes are the agent's lines, content_hash is omitted (#45 AC10)", () => {
  const root = repo();
  const file = join(root, 'a.ts');
  // the patch says lines 10-12; a formatter added 3 lines above first, so those positions now hold head 7..9
  put(file, ['new 1;', 'new 2;', 'new 3;', ...HEAD, ...AGENT, 'tail;'].join('\n') + '\n');
  capture(event({ tool: 'Edit', file, patch: [patchAt10] }));
  const r = only(root);
  assert.deepEqual([r.ranges[0].start_line, r.ranges[0].end_line], [10, 12]);
  assert.equal(r.ranges[0].content_hash, undefined);
  assert.deepEqual(r.line_hashes, [AGENT.map(lineHash)]);
});

test("a formatter that re-indented the lines: still the agent's hashes, content_hash is the file's exact hash (#45 AC10)", () => {
  const root = repo();
  const file = join(root, 'a.ts');
  const indented = AGENT.map((l) => '    ' + l);
  put(file, [...HEAD, ...indented, 'tail;'].join('\n') + '\n');
  capture(event({ tool: 'Edit', file, patch: [patchAt10] }));
  const r = only(root);
  assert.deepEqual(r.line_hashes, [AGENT.map(lineHash)]);
  assert.equal(r.ranges[0].content_hash, hash(indented));
});

test("a formatter that rewrote one line: the agent's hashes stay, so that line matches nothing; content_hash is omitted (#45 AC10)", () => {
  const root = repo();
  const file = join(root, 'a.ts');
  put(file, [...HEAD, 'alpha();', 'beta(1);', 'gamma();', 'tail;'].join('\n') + '\n');
  capture(event({ tool: 'Edit', file, patch: [patchAt10] }));
  const r = only(root);
  assert.deepEqual(r.line_hashes, [AGENT.map(lineHash)]);
  assert.ok(!r.line_hashes[0].includes(lineHash('beta(1);')));
  assert.equal(r.ranges[0].content_hash, undefined);
});

test("an untouched tab-indented edit: the patch shows spaces, content_hash is still the file's exact hash (#45 AC10, ADR 0005)", () => {
  const root = repo();
  const file = join(root, 'tabs.go');
  put(file, 'func f() {\n\treturn 1\n}\n');
  capture(event({ tool: 'Edit', file, patch: [{ newStart: 1, lines: [' func f() {', '+  return 1', ' }'] }] }));
  const r = only(root);
  assert.equal(r.ranges[0].content_hash, hash(['\treturn 1']));
  assert.deepEqual(r.line_hashes, [[lineHash('\treturn 1')]]);
});

test('line hashes are written up to MAX_HASHED_LINES and left out above it, content_hash stays (#5)', () => {
  const root = repo();
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n') + '\n';
  for (const [n, name] of [
    [MAX_HASHED_LINES, 'at'],
    [MAX_HASHED_LINES + 1, 'over'],
  ] as const) {
    const file = join(root, `${name}.txt`);
    put(file, lines(n));
    capture(event({ tool: 'Write', file, create: true, content: lines(n), toolUseId: `toolu_${name}` }));
  }
  const byFile = Object.fromEntries(records(root).map((r) => [r.file, r]));
  assert.equal(byFile['at.txt'].line_hashes[0].length, MAX_HASHED_LINES);
  assert.equal(byFile['over.txt'].line_hashes, undefined);
  assert.match(byFile['over.txt'].ranges[0].content_hash, /^sha256:[0-9a-f]{64}$/);
});

test('above MAX_HASHED_LINES content_hash still follows the file: kept for a re-indent, omitted for a rewritten line (#45 AC8)', () => {
  const root = repo();
  const n = MAX_HASHED_LINES + 1;
  const agent = Array.from({ length: n }, (_, i) => `line ${i}`);
  const run = (name: string, fileLines: string[]) => {
    const file = join(root, `${name}.txt`);
    put(file, fileLines.join('\n') + '\n');
    capture(event({ tool: 'Write', file, create: true, content: agent.join('\n') + '\n', toolUseId: `toolu_${name}` }));
    return records(root).find((r) => r.file === `${name}.txt`);
  };
  const same = run('same', agent);
  const indented = run(
    'indented',
    agent.map((l) => '  ' + l),
  );
  const rewritten = run(
    'rewritten',
    agent.map((l, i) => (i === n - 1 ? 'changed' : l)),
  );
  assert.equal(same.line_hashes, undefined);
  assert.equal(same.ranges[0].content_hash, hash(agent));
  assert.equal(indented.line_hashes, undefined);
  assert.equal(indented.ranges[0].content_hash, hash(agent.map((l) => '  ' + l)));
  assert.equal(rewritten.ranges[0].content_hash, undefined);
});

test('record holds no source text and no absolute path (#2 AC11); a hostile tool_use_id stays inside the spool folder', () => {
  const root = repo();
  const file = join(root, 'src', 'secret.ts');
  put(file, 'const TOP_SECRET_TOKEN = 1;\n');
  capture(event({ tool: 'Write', file, create: true, content: 'const TOP_SECRET_TOKEN = 1;\n', toolUseId: '../../../escape', transcript: '/home/someone/.claude/x.jsonl', agent: 'agent-7' }));
  const names = readdirSync(pendingDir(root));
  assert.equal(names.length, 1);
  assert.ok(!names[0].includes('/'));
  const raw = readFileSync(join(pendingDir(root), names[0]), 'utf8');
  assert.ok(!raw.includes('TOP_SECRET_TOKEN'));
  const r = JSON.parse(raw);
  assert.equal(r.file, 'src/secret.ts');
  assert.equal(r.agent_id, 'agent-7');
  assert.equal(existsSync(join(root, '..', 'escape.json')), false);
});

test('parallel edits with distinct tool_use_ids all keep their record; no temp file is left behind (#2 AC10)', () => {
  const root = repo();
  const file = join(root, 'p.ts');
  put(file, 'a\nb\nc\n');
  for (let i = 0; i < 5; i++) capture(event({ tool: 'Edit', file, toolUseId: `toolu_${i}`, patch: [{ newStart: 1, lines: ['+a'] }] }));
  assert.equal(records(root).length, 5);
  assert.equal(readdirSync(pendingDir(root)).filter((n) => n.endsWith('.tmp')).length, 0);
});

test('a symlinked repository path writes to the real git dir, so share finds it (realpath, ADR 0003)', () => {
  const root = repo();
  const link = join(tmp('links'), 'via-link');
  symlinkSync(root, link);
  put(join(root, 'l.ts'), 'z\n');
  capture(event({ tool: 'Write', file: join(link, 'l.ts'), create: true, content: 'z\n' }));
  assert.equal(records(root).length, 1);
});

test('findRepo handles a linked worktree, where .git is a file', () => {
  const root = repo();
  const wt = join(tmp('wt'), 'tree');
  git(root, 'worktree', 'add', '-q', '-b', 'side', wt);
  const found = findRepo(join(wt, 'README.md'));
  assert.equal(found?.root, wt);
  assert.match(found?.gitDir ?? '', /worktrees/);
  assert.equal(findRepo(join(tmp('nowhere'), 'x')), undefined);
});

test('isStrong: letters and digits are strong, punctuation and blanks are weak (ADR 0008)', () => {
  assert.equal(isStrong('}'), false);
  assert.equal(isStrong('   '), false);
  assert.equal(isStrong('x = 1'), true);
  assert.equal(isStrong('名前'), true);
});

// #26 (ADR 0038): a wide edit becomes several ordinary records, each far under the reader's 1,000,000-character line cap.
const wide = (ranges: number, toolUseId: string) => {
  const root = repo();
  const file = join(root, 'wide.txt');
  const text = Array.from({ length: ranges * 2 }, (_, i) => `line number ${i}`).join('\n') + '\n';
  put(file, text);
  const patch = Array.from({ length: ranges }, (_, i) => ({ newStart: 2 * i + 1, lines: [`+line number ${2 * i}`] }));
  capture(event({ tool: 'Edit', file, patch, toolUseId }));
  const files = readdirSync(pendingDir(root)).filter((n) => n.endsWith('.json'));
  return { files, recs: files.map((n) => JSON.parse(readFileSync(join(pendingDir(root), n), 'utf8'))), raw: files.map((n) => readFileSync(join(pendingDir(root), n), 'utf8')) };
};

test('an edit of 5,000 separate ranges becomes two records that keep every range, hash and order (#26 AC1, AC5)', () => {
  const { files, recs, raw } = wide(5000, 'toolu_five');
  assert.equal(recs.length, 2);
  assert.ok(files.includes('toolu_five.json') && files.includes('toolu_five-c1.json'));
  assert.ok(raw.every((s) => s.length < 1_000_000));
  assert.equal(new Set(recs.map((r) => r.id)).size, 2);
  assert.equal(new Set(recs.map((r) => r.timestamp)).size, 1);
  assert.equal(new Set(recs.map((r) => r.session_id)).size, 1);
  const ordered = [...recs].sort((a, b) => a.ranges[0].start_line - b.ranges[0].start_line);
  const all = ordered.flatMap((r) => r.ranges);
  assert.deepEqual(
    all.map((x: any) => x.start_line),
    Array.from({ length: 5000 }, (_, i) => 2 * i + 1),
  );
  for (const r of ordered) {
    assert.equal(r.line_hashes.length, r.ranges.length);
    assert.ok(JSON.stringify(r.ranges).length + JSON.stringify(r.line_hashes).length <= MAX_RECORD_BYTES);
  }
  assert.deepEqual(
    ordered.flatMap((r) => r.line_hashes),
    Array.from({ length: 5000 }, (_, i) => [lineHash(`line number ${2 * i}`)]),
  );
});

test('an edit of 40,000 separate ranges loads as records under the cap; none has line_hashes above the per-edit rule (#26 AC2)', () => {
  const { recs, raw } = wide(40_000, 'toolu_forty');
  assert.ok(recs.length > 1);
  assert.ok(raw.every((s) => s.length < 1_000_000));
  assert.equal(
    recs.reduce((n, r) => n + r.ranges.length, 0),
    40_000,
  );
  assert.ok(recs.every((r) => r.line_hashes === undefined));
});

test("an edit that fits one chunk keeps today's single record and file name (#26 AC4)", () => {
  const { files, recs } = wide(10, 'toolu_small');
  assert.deepEqual(files, ['toolu_small.json']);
  assert.equal(recs.length, 1);
});

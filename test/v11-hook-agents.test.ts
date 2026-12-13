// 1.1 hook side, one file for the agents added since 1.0.1: Codex CLI (#88), opencode (#89), pi (#90), GitHub Copilot (#92, #113), the plugin bundle's memory cap (#107)
// and the adapter layer's rules (#54). They run the real capture and share code against a temp repository and a temp HOME.
import './setup';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { capture } from '../src/hooks/capture';
import { copilot, modelOf, type CopilotPending } from '../src/hooks/agents/copilot';
import { codex } from '../src/hooks/agents/codex';
import { budget, charge, MAX_HELD_BYTES, pi as piPlugin, setup as opencodePlugin } from '../src/hooks/plugin';
import { share } from '../src/hooks/share';
import { lineHash } from '../src/hooks/spool';
import { git, put, repo, tmp } from './helpers';

const pendingDir = (root: string) => join(root, '.git', 'whoprompted', 'pending');
const records = (root: string) =>
  existsSync(pendingDir(root))
    ? readdirSync(pendingDir(root))
        .filter((n) => n.endsWith('.json') && !n.startsWith('.'))
        .sort()
        .map((n) => ({ name: n, rec: JSON.parse(readFileSync(join(pendingDir(root), n), 'utf8')) }))
    : [];
const ranges = (r: any) => r.ranges.map((x: any) => [x.start_line, x.end_line]);

function inRepo<T>(root: string, fn: () => T): T {
  const old = process.cwd();
  process.chdir(root);
  try {
    return fn();
  } finally {
    process.chdir(old);
  }
}
const packOf = (root: string) =>
  readdirSync(join(root, '.agent-trace'))
    .filter((n) => n.endsWith('.jsonl'))
    .flatMap((n) =>
      readFileSync(join(root, '.agent-trace', n), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l)),
    );

// ---- Codex CLI (#88) ----

describe('Codex CLI hook part (#88)', () => {
  const FILE = ['first line of the file', 'second line of the file', 'a brand new line the agent added', 'fourth line of the file'];
  const patch = (...body: string[]) => ['*** Begin Patch', ...body, '*** End Patch'].join('\n');
  const ev = (cwd: string, p: string, o: Record<string, unknown> = {}) => ({
    hook_event_name: 'PostToolUse',
    tool_name: 'apply_patch',
    tool_use_id: 'call_1',
    session_id: 'sess-cx',
    model: 'gpt-5-codex',
    cwd,
    tool_input: { command: p },
    ...o,
  });

  test('a change, a created file and a move each get a record that names codex, its session and its model, with the added lines at their place (#88 AC3, AC4, AC5)', () => {
    const root = repo({ 'a.ts': FILE.join('\n') + '\n' });
    put(join(root, 'b.ts'), 'created line number one\ncreated line number two\n');
    put(join(root, 'new', 'c.ts'), 'moved file with a changed line here\nsecond\n');
    capture(
      ev(
        root,
        patch(
          '*** Update File: a.ts',
          '@@',
          ' second line of the file',
          '+a brand new line the agent added',
          ' fourth line of the file',
          '*** Add File: b.ts',
          '+created line number one',
          '+created line number two',
          '*** Update File: old/c.ts',
          '*** Move to: new/c.ts',
          '@@',
          '-an old line',
          '+moved file with a changed line here',
        ),
      ),
      'codex',
    );
    const got = records(root);
    assert.equal(got.length, 3, 'one record per file');
    const byFile = Object.fromEntries(got.map((g) => [g.rec.file, g.rec]));
    assert.deepEqual(Object.keys(byFile).sort(), ['a.ts', 'b.ts', 'new/c.ts']);
    assert.deepEqual(ranges(byFile['a.ts']), [[3, 3]]); // only the added line, not its context
    assert.deepEqual(ranges(byFile['b.ts']), [[1, 2]]);
    assert.deepEqual(byFile['a.ts'].line_hashes, [[lineHash('a brand new line the agent added')]]);
    assert.ok(byFile['a.ts'].ranges[0].content_hash, 'the file still holds those lines: exact hash');
    for (const r of got.map((g) => g.rec)) {
      assert.deepEqual(r.tool, { name: 'codex' });
      assert.equal(r.session_id, 'sess-cx');
      assert.equal(r.model, 'gpt-5-codex'); // local only; the version is never written
      assert.ok(!('transcript_path' in r) && !('tool_use_id' in r));
    }
  });

  test('a file Codex deletes, another tool, another event, a remote target, a missing cwd and an empty patch write nothing (#88 AC3, AC9)', () => {
    const root = repo({ 'a.ts': FILE.join('\n') + '\n' });
    for (const e of [
      ev(root, patch('*** Delete File: a.ts')),
      ev(root, patch('*** Update File: a.ts', '@@', '+x'), { tool_name: 'shell' }),
      ev(root, patch('*** Update File: a.ts', '@@', '+x'), { hook_event_name: 'PreToolUse' }),
      ev(root, patch('*** Update File: a.ts', '@@', '+x'), { tool_target_is_remote: true }),
      { ...ev(root, patch('*** Update File: a.ts', '@@', '+x')), cwd: undefined },
      ev(root, ''),
      ev(root, patch()),
      { ...ev(root, ''), tool_input: {} },
      null,
      'text',
    ])
      capture(e, 'codex');
    assert.equal(records(root).length, 0);
  });

  test('a path outside the project and a FIFO credit nothing, and nothing lands in another clone (#119)', { skip: process.platform === 'win32' }, () => {
    const root = repo({ 'a.ts': FILE.join('\n') + '\n' });
    const other = repo({ 'f.txt': 'one\ntwo\n' });
    execFileSync('mkfifo', [join(root, 'pipe')]);
    capture(ev(root, patch(`*** Update File: ${join(other, 'f.txt')}`, '@@', '+an injected line here'), { tool_use_id: 'c1' }), 'codex');
    capture(ev(root, patch(`*** Add File: ${join(other, 'g.txt')}`, '+an injected line here'), { tool_use_id: 'c2' }), 'codex');
    capture(ev(root, patch('*** Update File: pipe', '@@', '+an injected line here'), { tool_use_id: 'c3' }), 'codex'); // would hang on a read
    capture(ev(root, patch('*** Update File: ../x', '@@', '+an injected line here'), { tool_use_id: 'c4' }), 'codex');
    assert.equal(records(root).length, 0);
    assert.equal(records(other).length, 0);
  });

  test('model: provider openai, from the record; none when the record has none or a bad one (#88 AC5)', () => {
    const p = (model: unknown) => ({ id: 'x', timestamp: '', session_id: 's', file: 'a', ranges: [], model }) as any;
    assert.deepEqual(codex.model!(p('gpt-5-codex')), { model_id: 'openai/gpt-5-codex' });
    assert.deepEqual(codex.model!(p('')), {});
    assert.deepEqual(codex.model!(p(7)), {});
    assert.equal(codex.valid!(p(7)), false);
  });

  test('committed: the pack names codex with the event model and an unknown version, never Claude Code (#88 AC6, #54 AC3)', () => {
    const root = repo();
    put(join(root, 'a.ts'), FILE.join('\n') + '\n');
    capture(ev(root, patch('*** Update File: a.ts', '@@', ' second line of the file', '+a brand new line the agent added', ' fourth line of the file')), 'codex');
    git(root, 'add', 'a.ts');
    inRepo(root, () => share());
    const [r] = packOf(root);
    assert.deepEqual(r.tool, { name: 'codex', version: 'unknown' });
    assert.equal(r.files[0].conversations[0].contributor.model_id, 'openai/gpt-5-codex');
  });
});

// ---- opencode and pi through the shared before/after comparison (#89, #90) ----

describe('opencode and pi hook parts (#89, #90)', () => {
  const OLD = ['keep this first long line', 'keep this second long line', 'replace this old long line'];
  const call = (root: string, files: { path: string; before?: string[] }[], o: Record<string, unknown> = {}) => ({
    callID: 'call-1',
    sessionID: 'sess-oc',
    model: 'anthropic/claude-x',
    roots: [root],
    files,
    ...o,
  });

  test('only the lines the edit changed are credited; a created file credits every line; the model is a local field (#89 AC3, AC4, AC5)', () => {
    const root = repo({ 'a.ts': OLD.join('\n') + '\n' });
    writeFileSync(join(root, 'a.ts'), [...OLD.slice(0, 2), 'a rewritten third long line', 'and one appended long line'].join('\n') + '\n');
    put(join(root, 'n.ts'), 'created long line one\ncreated long line two\n');
    capture(call(root, [{ path: join(root, 'a.ts'), before: OLD }, { path: join(root, 'n.ts') }]), 'opencode');
    const got = Object.fromEntries(records(root).map((g) => [g.rec.file, g.rec]));
    assert.deepEqual(ranges(got['a.ts']), [[3, 4]]);
    assert.deepEqual(ranges(got['n.ts']), [[1, 2]]);
    assert.deepEqual(got['a.ts'].tool, { name: 'opencode' });
    assert.equal(got['a.ts'].model, 'anthropic/claude-x');
    assert.equal(got['a.ts'].session_id, 'sess-oc');
  });

  test('a whole-file write of the same text, a deleted file, a file outside the project, a symlink out and a directory credit nothing (#89 AC4)', () => {
    const root = repo({ 'a.ts': OLD.join('\n') + '\n' });
    const outside = tmp('outside');
    put(join(outside, 'secret.ts'), 'a line outside the project\n');
    symlinkSync(outside, join(root, 'link'));
    mkdirSync(join(root, 'dir'));
    capture(
      call(root, [
        { path: join(root, 'a.ts'), before: OLD }, // unchanged
        { path: join(root, 'gone.ts'), before: OLD }, // deleted
        { path: join(outside, 'secret.ts') }, // outside every root
        { path: join(root, 'link', 'secret.ts') }, // through a symlink
        { path: join(root, 'dir') },
        { path: '//host/share/x.ts' },
      ]),
      'opencode',
    );
    assert.equal(records(root).length, 0);
  });

  test('a malformed event writes nothing; missing fields are ignored one by one (#89 AC9)', () => {
    const root = repo({ 'a.ts': 'one long line here\n' });
    for (const e of [null, {}, { callID: 1 }, call(root, [], { sessionID: 5 }), call(root, [], { roots: 'x' }), call(root, [{ path: 3 as any }])]) capture(e, 'opencode');
    assert.equal(records(root).length, 0);
  });

  test('opencode names the spool file by call ID, pi by session and call ID, so a reused pi call ID never overwrites another record (#90)', () => {
    const root = repo({ 'a.ts': 'old long line here\n' });
    const send = (agent: string, session: string) => {
      writeFileSync(join(root, 'a.ts'), `edited by ${session} long line\n`);
      capture(call(root, [{ path: join(root, 'a.ts'), before: ['old long line here'] }], { sessionID: session, callID: 'same-call' }), agent);
    };
    send('pi', 'sess-a');
    send('pi', 'sess-b');
    assert.equal(records(root).length, 2);
    for (const { name } of records(root)) rmSync(join(pendingDir(root), name));
    send('opencode', 'sess-a');
    send('opencode', 'sess-b');
    assert.equal(records(root).length, 1, 'the call ID alone names it');
  });
});

// ---- the plugin bundle inside opencode and pi (#89, #90, #107) ----

describe('plugin bundle (ADR 0028)', () => {
  afterEach(() => assert.equal(budget.used, 0, 'every test gives its held bytes back'));

  function opencode(dir: string) {
    const h = new Map<string, (e: any) => void>();
    const hook = async (name: string, f: (e: any) => void) => (h.set(name, f), { dispose: () => h.delete(name) });
    const ctx = { location: { directory: dir }, session: { hook }, tool: { hook } };
    return { ctx, send: (name: string, e: any) => h.get(name)!(e), h };
  }
  const edit = (id: string, path: string) => ({ id, tool: 'edit', input: { path } });

  test('opencode: snapshot before, the changed lines after; the model comes from the session; a failed tool records nothing (#89 AC3, AC5)', async () => {
    const root = repo({ 'a.ts': 'first long line of a\nsecond long line of a\n' });
    const o = opencode(root);
    const dispose = await opencodePlugin(o.ctx);
    o.send('model.request', { sessionID: 's1', model: { providerID: 'anthropic', id: 'claude-x' } });
    o.send('execute.before', edit('c1', 'a.ts'));
    writeFileSync(join(root, 'a.ts'), 'first long line of a\nsecond long line REWRITTEN\n');
    o.send('execute.after', { id: 'c1', sessionID: 's1', status: 'completed' });
    o.send('execute.before', edit('c2', 'a.ts'));
    writeFileSync(join(root, 'a.ts'), 'a different long line\nsecond long line REWRITTEN\n');
    o.send('execute.after', { id: 'c2', sessionID: 's1', status: 'error' });
    o.send('execute.before', edit('c3', 'a.ts'));
    writeFileSync(join(root, 'a.ts'), 'yet another long first line\nsecond long line REWRITTEN\n');
    o.send('execute.after', { id: 'c3', sessionID: 'unseen', status: 'completed' });
    const got = records(root);
    assert.equal(got.length, 2);
    const first = got.find((g) => g.name === 'c1.json')!.rec;
    assert.deepEqual(ranges(first), [[2, 2]]);
    assert.equal(first.model, 'anthropic/claude-x');
    assert.equal(first.tool.name, 'opencode');
    assert.equal(got.find((g) => g.name === 'c3.json')!.rec.model, '', 'a session the plugin never saw: model unknown, never guessed');
    await dispose();
  });

  test('opencode: patch tool names its files in the patch text, a new file has no before; a file over 4 MB is not snapshotted (#89 AC3)', async () => {
    const root = repo({ 'a.ts': 'first long line of a\nsecond long line of a\n', 'big.ts': 'x'.repeat(4_000_001) + '\n' });
    const o = opencode(root);
    const dispose = await opencodePlugin(o.ctx);
    o.send('execute.before', { id: 'p1', tool: 'patch', input: { patchText: '*** Begin Patch\n*** Update File: a.ts\n@@\n+x\n*** Add File: sub/new.ts\n+y\n*** End Patch' } });
    writeFileSync(join(root, 'a.ts'), 'first long line of a\nsecond long line of a\nthird long line added\n');
    put(join(root, 'sub', 'new.ts'), 'a created long line\n');
    o.send('execute.after', { id: 'p1', sessionID: 's1', status: 'completed' });
    o.send('execute.before', edit('big', 'big.ts'));
    writeFileSync(join(root, 'big.ts'), 'changed\n');
    o.send('execute.after', { id: 'big', sessionID: 's1', status: 'completed' });
    const files = Object.fromEntries(records(root).map((g) => [g.rec.file, ranges(g.rec)]));
    assert.deepEqual(files, { 'a.ts': [[3, 3]], 'sub/new.ts': [[1, 1]] });
    await dispose();
  });

  test('opencode: a path outside the project is never read (#89 AC9)', async () => {
    const root = repo();
    const outside = tmp('outside');
    put(join(outside, 'x.ts'), 'a long line outside\n');
    const o = opencode(root);
    const dispose = await opencodePlugin(o.ctx);
    o.send('execute.before', edit('c1', join(outside, 'x.ts')));
    o.send('execute.before', edit('c2', '../' + outside.split('/').pop() + '/x.ts'));
    assert.equal(budget.used, 0);
    await dispose();
  });

  test('#107: held text is charged at 2 bytes per character; the oldest waiting edit is evicted to make room, from any instance; an oversize call keeps nothing', () => {
    assert.equal(charge('abcd'), 8);
    const dropped: string[] = [];
    const held = (name: string, bytes: number) => ({ bytes, drop: () => void dropped.push(name) });
    const a = held('a', MAX_HELD_BYTES - 10);
    const b = held('b', 100);
    const c = held('c', MAX_HELD_BYTES + 1);
    assert.equal(budget.take(a), true);
    assert.equal(budget.take(c), false, 'over the cap alone: refused');
    assert.deepEqual(dropped, [], 'refusing it evicts nothing');
    assert.equal(budget.take(b), true);
    assert.deepEqual(dropped, ['a']);
    assert.equal(budget.used, 100);
    budget.release(b);
    budget.release(b); // twice is harmless
    assert.equal(budget.used, 0);
  });

  test('#107: waiting edits past the 32 MB budget lose the oldest, not the newest: its edit is a missing record, never a wrong one', async () => {
    const root = repo();
    const text = 'x'.repeat(3_900_000);
    for (let i = 1; i <= 5; i++) put(join(root, `f${i}.ts`), text + '\n');
    const o = opencode(root);
    const dispose = await opencodePlugin(o.ctx);
    for (let i = 1; i <= 5; i++) o.send('execute.before', edit(`c${i}`, `f${i}.ts`)); // 5 x 7.8 MB charged: the first is evicted
    assert.ok(budget.used <= MAX_HELD_BYTES);
    for (let i = 1; i <= 5; i++) {
      writeFileSync(join(root, `f${i}.ts`), 'a changed line\n');
      o.send('execute.after', { id: `c${i}`, sessionID: 's', status: 'completed' });
    }
    assert.deepEqual(
      records(root).map((g) => g.name),
      ['c2.json', 'c3.json', 'c4.json', 'c5.json'],
    );
    await dispose();
  });

  test('#107: at most 64 edits wait at once; disposing the instance gives every held byte back (#89 AC9)', async () => {
    const root = repo({ 'a.ts': 'a long enough line here\n' });
    const o = opencode(root);
    const dispose = await opencodePlugin(o.ctx);
    for (let i = 0; i < 65; i++) o.send('execute.before', edit(`c${i}`, 'a.ts'));
    writeFileSync(join(root, 'a.ts'), 'changed long enough line\n');
    o.send('execute.after', { id: 'c0', sessionID: 's', status: 'completed' });
    assert.equal(records(root).length, 0, 'the 65th evicted the first');
    o.send('execute.after', { id: 'c64', sessionID: 's', status: 'completed' });
    assert.equal(records(root).length, 1);
    assert.ok(budget.used > 0);
    await dispose();
    assert.equal(budget.used, 0);
  });

  function piApi() {
    const h = new Map<string, (e: any, c: any) => void>();
    return { api: { on: (n: string, f: (e: any, c: any) => void) => h.set(n, f) }, fire: (n: string, e: any, c: any) => h.get(n)!(e, c) };
  }
  const piCtx = (cwd: string, session = 'ps1', model: any = { provider: 'openai', id: 'gpt-5' }) => ({ cwd, model, sessionManager: { getSessionId: () => session } });

  test('pi: tool_call snapshot, tool_result record; the model is the context model; edit and write only; an error result records nothing (#90)', () => {
    const root = repo({ 'a.ts': 'first long line of a\nsecond long line of a\n' });
    const p = piApi();
    piPlugin(p.api);
    const c = piCtx(root);
    p.fire('tool_call', { toolName: 'read', toolCallId: 'r1', input: { path: 'a.ts' } }, c);
    assert.equal(budget.used, 0, 'a read is not an edit');
    p.fire('tool_call', { toolName: 'edit', toolCallId: 't1', input: { path: '@a.ts' } }, c); // pi drops a leading @
    writeFileSync(join(root, 'a.ts'), 'first long line of a\nsecond long line CHANGED\n');
    p.fire('tool_result', { toolCallId: 't1', isError: false }, c);
    p.fire('tool_call', { toolName: 'write', toolCallId: 't2', input: { path: 'a.ts' } }, c);
    writeFileSync(join(root, 'a.ts'), 'something else entirely long\n');
    p.fire('tool_result', { toolCallId: 't2', isError: true }, c);
    const got = records(root);
    assert.equal(got.length, 1);
    assert.equal(got[0].name, 'ps1-t1.json');
    assert.deepEqual(ranges(got[0].rec), [[2, 2]]);
    assert.equal(got[0].rec.model, 'openai/gpt-5');
    assert.deepEqual(got[0].rec.tool, { name: 'pi' });
  });

  test('pi: a context with no model gives "model unknown"; a path outside the project is not snapshotted; session_shutdown releases the held bytes (#90)', () => {
    const root = repo({ 'a.ts': 'first long line of a\n' });
    const outside = tmp('outside');
    put(join(outside, 'x.ts'), 'a long line outside\n');
    const p = piApi();
    piPlugin(p.api);
    const c = piCtx(root, 'ps2', null);
    p.fire('tool_call', { toolName: 'edit', toolCallId: 'o1', input: { path: join(outside, 'x.ts') } }, c);
    assert.equal(budget.used, 0);
    p.fire('tool_call', { toolName: 'edit', toolCallId: 'a1', input: { path: 'a.ts' } }, c);
    assert.ok(budget.used > 0);
    p.fire('session_shutdown', {}, c);
    assert.equal(budget.used, 0);
    p.fire('tool_call', { toolName: 'edit', toolCallId: 'a2', input: { path: 'a.ts' } }, c);
    writeFileSync(join(root, 'a.ts'), 'first long line changed\n');
    p.fire('tool_result', { toolCallId: 'a2', isError: false }, c);
    assert.equal(records(root)[0].rec.model, '');
  });

  test('a handler that throws never reaches the host: garbage events return quietly (#89 AC9, #90)', async () => {
    const root = repo();
    const o = opencode(root);
    const dispose = await opencodePlugin(o.ctx);
    for (const n of ['model.request', 'execute.before', 'execute.after']) for (const e of [undefined, null, {}, { id: {}, input: 3 }]) assert.doesNotThrow(() => o.send(n, e));
    const p = piApi();
    piPlugin(p.api);
    for (const n of ['tool_call', 'tool_result']) assert.doesNotThrow(() => p.fire(n, undefined, undefined));
    assert.doesNotThrow(() => piPlugin(undefined));
    await dispose();
  });
});

// ---- GitHub Copilot (#92, #113) ----

describe('GitHub Copilot hook part (#92, #113)', () => {
  const HOME_ = tmp('copilot-home');
  before(() => (process.env.COPILOT_HOME = HOME_));
  after(() => delete process.env.COPILOT_HOME);
  const log = (session: string, ...lines: unknown[]) => {
    mkdirSync(join(HOME_, 'session-state', session), { recursive: true });
    appendFileSync(join(HOME_, 'session-state', session, 'events.jsonl'), lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  };
  const start = (call: string, model: string) => ({ type: 'tool.execution_start', data: { toolCallId: call, model } });
  const ev = (root: string, toolName: string, toolArgs: unknown, o: Record<string, unknown> = {}) => ({
    toolName,
    toolArgs: JSON.stringify(toolArgs),
    cwd: root,
    sessionId: 'cs-1',
    toolCallId: 'tc-1',
    ...o,
  });
  const FILE = 'first long line of the file\nthe replacement long line\nthird long line of the file\n';

  test('a string replace is placed where the new text now is; the model comes from the session log; the record names copilot and the call (#92)', () => {
    const root = repo({ 'a.ts': FILE });
    log('cs-1', start('tc-1', 'gpt-5'));
    capture(ev(root, 'str_replace_editor', { command: 'str_replace', path: 'a.ts', old_str: 'the original long line', new_str: 'the replacement long line' }), 'copilot');
    const [g] = records(root);
    assert.deepEqual(ranges(g.rec), [[2, 2]]);
    assert.deepEqual(g.rec.tool, { name: 'copilot' });
    assert.equal(g.rec.model, 'gpt-5');
    assert.equal(g.rec.call, 'tc-1');
    assert.equal(g.rec.session_id, 'cs-1');
  });

  test('a path outside the project, a FIFO and a failed or denied call credit nothing (#119)', { skip: process.platform === 'win32' }, () => {
    const root = repo({ 'a.ts': FILE });
    const other = repo({ 'f.txt': 'one\ntwo\n' });
    execFileSync('mkfifo', [join(root, 'pipe')]);
    const edit = { command: 'str_replace', old_str: 'the original long line', new_str: 'the replacement long line' };
    capture(ev(root, 'str_replace_editor', { ...edit, path: join(other, 'f.txt') }, { toolCallId: 'c1' }), 'copilot');
    capture(ev(root, 'create', { path: join(other, 'g.txt'), file_text: 'an injected line here' }, { toolCallId: 'c2' }), 'copilot');
    capture(ev(root, 'str_replace_editor', { replacements: [{ ...edit, path: join(other, 'f.txt') }] }, { toolCallId: 'c3' }), 'copilot');
    capture(ev(root, 'create', { path: 'pipe', file_text: 'an injected line here' }, { toolCallId: 'c4' }), 'copilot'); // would hang on a read
    for (const resultType of ['failure', 'denied']) capture(ev(root, 'str_replace_editor', { ...edit, path: 'a.ts' }, { toolCallId: 'c5', toolResult: { resultType } }), 'copilot');
    assert.equal(records(root).length, 0);
    assert.equal(records(other).length, 0);
    capture(ev(root, 'str_replace_editor', { ...edit, path: 'a.ts' }, { toolCallId: 'c6', toolResult: { resultType: 'success' } }), 'copilot');
    assert.equal(records(root).length, 1);
  });

  test('a created file credits every line; an apply_patch body credits its added lines; both event casings are read (#92)', () => {
    const root = repo({ 'a.ts': FILE });
    put(join(root, 'n.ts'), 'created long line one\ncreated long line two\n');
    capture(ev(root, 'create', { path: 'n.ts', file_text: 'created long line one\ncreated long line two' }, { toolCallId: 'tc-2' }), 'copilot');
    capture(
      {
        tool_name: 'apply_patch',
        tool_input: { input: '*** Begin Patch\n*** Update File: a.ts\n@@\n first long line of the file\n+the replacement long line\n third long line of the file\n*** End Patch' },
        cwd: root,
        session_id: 'cs-1',
        tool_use_id: 'tc-3',
      },
      'copilot',
    );
    const by = Object.fromEntries(records(root).map((g) => [g.rec.call, [g.rec.file, ranges(g.rec)]]));
    assert.deepEqual(by, { 'tc-2': ['n.ts', [[1, 2]]], 'tc-3': ['a.ts', [[2, 2]]] });
  });

  test('a shape it does not recognise credits nothing, never the wrong place: a read tool, text not in the file, bad args, no cwd (#92)', () => {
    const root = repo({ 'a.ts': FILE });
    for (const e of [
      ev(root, 'view', { path: 'a.ts' }),
      ev(root, 'str_replace_editor', { path: 'a.ts', old_str: 'x', new_str: 'text that is not anywhere in the file' }), // not found: not placed
      ev(root, 'edit', { path: 'a.ts', something: 'else' }),
      ev(root, 'edit', 'not json at all'),
      { ...ev(root, 'edit', {}), cwd: undefined },
      null,
    ])
      capture(e, 'copilot');
    assert.equal(records(root).length, 0);
  });

  test('modelOf: the last start event for the call wins; a bad model string, a session id with a slash and a call ID with a quote find nothing (#92, ADR 0029)', () => {
    log('cs-2', start('c9', 'old-model'), 'not json c9', start('other', 'zzz'), start('c9', 'new-model'), start('c9', 'bad model/with space'));
    assert.equal(modelOf('cs-2', 'c9'), 'new-model');
    assert.equal(modelOf('../cs-2', 'c9'), '');
    assert.equal(modelOf('cs-2', 'c"9'), '');
    assert.equal(modelOf('cs-2', ''), '');
    assert.equal(modelOf('missing', 'c9'), '');
  });

  test('modelOf reads only the last 2 MB of the log (ADR 0029)', () => {
    log('cs-3', start('early', 'seen?'), 'x'.repeat(2.5 * 1024 * 1024), start('late', 'seen'));
    assert.equal(modelOf('cs-3', 'late'), 'seen');
    assert.equal(modelOf('cs-3', 'early'), '');
  });

  describe('lookup again later, in the hover only (#113)', () => {
    const rec = (o: Partial<CopilotPending> = {}): CopilotPending =>
      ({ id: 'i', timestamp: 't', session_id: 'cs-late', file: 'a.ts', ranges: [], model: '', call: 'tc-late', ...o }) as unknown as CopilotPending;

    test('a recorded model is used as is; a record with no call ID (older) stays unknown and reads nothing (#113)', () => {
      log('cs-late', start('tc-late', 'from-the-log'));
      assert.deepEqual(copilot.model!(rec({ model: 'kept' }), true), { model_id: 'copilot/kept' });
      assert.deepEqual(copilot.model!(rec({ call: undefined }), true), {});
      assert.deepEqual(copilot.model!(rec({ call: undefined }), false), {});
      assert.deepEqual(copilot.model!(rec({ model: 5 as any }), true), {});
    });

    test('share (not the hover) reads the log at once, every time (#113)', () => {
      log('cs-share', start('tc-s', 'shared-model'));
      assert.deepEqual(copilot.model!(rec({ session_id: 'cs-share', call: 'tc-s' }), false), { model_id: 'copilot/shared-model' });
    });

    test('the hover never waits: the first call answers unknown, the read happens off its path, a later call has the answer, and it is then kept (#113, ADR 0026)', async () => {
      log('cs-bg', start('tc-bg', 'bg-model'));
      const p = rec({ session_id: 'cs-bg', call: 'tc-bg' });
      assert.deepEqual(copilot.model!(p, true), {});
      await new Promise((r) => setImmediate(r));
      assert.deepEqual(copilot.model!(p, true), { model_id: 'copilot/bg-model' });
      rmSync(join(HOME_, 'session-state', 'cs-bg'), { recursive: true });
      assert.deepEqual(copilot.model!(p, true), { model_id: 'copilot/bg-model' }, 'cached: the log is not read again');
    });

    test('a miss is looked up again no sooner than 5 seconds later, then the model shows once the log has it (#113)', async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
      const p = rec({ session_id: 'cs-miss', call: 'tc-miss' });
      assert.deepEqual(copilot.model!(p, true), {}); // schedules a read: the log has nothing yet
      await new Promise((r) => setImmediate(r));
      log('cs-miss', start('tc-miss', 'late-model')); // Copilot writes the start event a little later
      assert.deepEqual(copilot.model!(p, true), {}, 'inside the 5 s window: no new read');
      await new Promise((r) => setImmediate(r));
      assert.deepEqual(copilot.model!(p, true), {}, 'still no read scheduled');
      t.mock.timers.tick(5000);
      assert.deepEqual(copilot.model!(p, true), {}, 'this call schedules the read; the answer comes after it');
      await new Promise((r) => setImmediate(r));
      assert.deepEqual(copilot.model!(p, true), { model_id: 'copilot/late-model' });
    });
  });
});

// ---- the adapter layer's rules (#54 AC3) ----

describe('adapter layer (#54)', () => {
  const local = (root: string, o: Record<string, unknown>) => {
    put(join(root, 'a.ts'), 'changed\n');
    put(
      join(pendingDir(root), 'r1.json'),
      JSON.stringify({
        id: 'r1',
        timestamp: '2026-12-01T10:00:00Z',
        session_id: 's1',
        file: 'a.ts',
        ranges: [{ start_line: 1, end_line: 1 }],
        transcript_path: '/nonexistent/t.jsonl',
        tool_use_id: 'toolu_1',
        ...o,
      }),
    );
    git(root, 'add', 'a.ts');
    inRepo(root, () => share());
    return packOf(root)[0];
  };

  test('a record naming another agent is committed under that name with version unknown and no model, never looked up in a Claude Code transcript (#54 AC3)', () => {
    const root = repo({ 'a.ts': 'x\n' });
    const transcript = join(tmp('t'), 't.jsonl');
    writeFileSync(transcript, JSON.stringify({ type: 'assistant', version: '9.9.9', message: { model: 'claude-should-not-be-used', content: [{ type: 'tool_use', id: 'toolu_1' }] } }) + '\n');
    const r = local(root, { tool: { name: 'someagent' }, transcript_path: transcript });
    assert.deepEqual(r.tool, { name: 'someagent', version: 'unknown' });
    assert.equal(r.files[0].conversations[0].contributor.model_id, undefined);
  });

  test('a malformed agent field is committed as unknown, never as Claude Code (#54 AC3)', () => {
    for (const tool of [{ name: 'Bad Name' }, { name: 5 }, 'claude-code', null, { name: 'x'.repeat(40) }]) {
      const root = repo({ 'a.ts': 'x\n' });
      const r = local(root, { tool });
      assert.deepEqual(r.tool, { name: 'unknown', version: 'unknown' }, JSON.stringify(tool));
      assert.equal(r.files[0].conversations[0].contributor.model_id, undefined);
    }
  });

  test('a slug that is an inherited object member finds no part (Map lookup)', () => {
    const root = repo({ 'a.ts': 'x\n' });
    for (const slug of ['constructor', '__proto__', 'toString']) {
      capture({ callID: 'c', sessionID: 's', roots: [root], files: [] }, slug);
      assert.doesNotThrow(() => local(repo({ 'a.ts': 'x\n' }), { tool: { name: slug } }));
    }
    assert.equal(records(root).length, 0);
  });
});

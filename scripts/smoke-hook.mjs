// Smoke test of the built hook (dist/hook.js) under the Node it runs on; CI runs it with Node 18, the documented minimum (ADR 0002, ADR 0014).
// Plain JS using only Node 18 features. The event shape matches `event()` in test/helpers.ts.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const HOOK = resolve('dist', 'hook.js');
assert.ok(existsSync(HOOK), 'dist/hook.js is missing: run `npm run build` first');

const dir = mkdtempSync(join(tmpdir(), 'wp-smoke-'));
const root = join(dir, 'repo');
const home = join(dir, 'home');
const env = { ...process.env, HOME: home, USERPROFILE: home };
const git = (...args) => execFileSync('git', ['-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', ...args], { cwd: root, stdio: 'ignore' });
const run = (args, input) => spawnSync(process.execPath, [HOOK, ...args], { cwd: root, env, input, encoding: 'utf8', timeout: 30_000 });

try {
  mkdirSync(root, { recursive: true });
  mkdirSync(home, { recursive: true });
  git('init', '-q', '-b', 'main');
  const file = join(root, 'a.ts');
  writeFileSync(join(root, 'README.md'), 'hi\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  writeFileSync(file, 'one\ntwo\n');

  const event = {
    hook_event_name: 'PostToolUse',
    tool_name: 'Edit',
    tool_use_id: 'toolu_01',
    session_id: '11111111-2222-3333-4444-555555555555',
    transcript_path: '',
    tool_input: { file_path: file },
    tool_response: { filePath: file, structuredPatch: [{ newStart: 1, lines: [' one', '+two'] }] },
  };
  const capture = run([], JSON.stringify(event));
  assert.equal(capture.status, 0, `capture exit ${capture.status}`);
  assert.equal(capture.stdout, '', 'capture wrote to stdout');
  assert.equal(capture.stderr, '', 'capture wrote to stderr');
  const pending = join(root, '.git', 'whoprompted', 'pending');
  assert.equal(existsSync(pending) ? readdirSync(pending).length : 0, 1, 'expected exactly one pending record');

  git('add', 'a.ts'); // share packs the records of staged files
  const share = run(['share']);
  assert.equal(share.status, 0, `share exit ${share.status}`);
  assert.equal(share.stdout + share.stderr, '', 'share printed output');
  const packs = readdirSync(join(root, '.agent-trace')).filter((n) => n.endsWith('.jsonl'));
  assert.equal(packs.length, 1, 'expected exactly one pack');
  const rec = JSON.parse(readFileSync(join(root, '.agent-trace', packs[0]), 'utf8').trim());
  assert.equal(rec.files[0].path, 'a.ts');
  assert.deepEqual([rec.files[0].conversations[0].ranges[0].start_line, rec.files[0].conversations[0].ranges[0].end_line], [2, 2]);
  process.stdout.write(`smoke-hook: ok on Node ${process.version}\n`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

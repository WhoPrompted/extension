// End to end against the real built artefacts: dist/hook.js (capture + share) installed by the real onboarding code into a temp HOME and a temp repository.
import './setup';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HOME } from './setup';
import { test } from 'node:test';
import { applyChanges, hookLine, HOOK_HOME, planClaude, planSharing, repoInfo, syncHook } from '../src/extension/install';
import { event, git, node, put, repo, resetHome, tmp, tryGit, withOldGit } from './helpers';

const ROOT = resolve(__dirname, '..');
const HOOK = join(ROOT, 'dist', 'hook.js');
assert.ok(existsSync(HOOK), 'dist/hook.js is missing: run `npm run build` first (npm test does)');

const pending = (root: string) => (existsSync(join(root, '.git', 'whoprompted', 'pending')) ? readdirSync(join(root, '.git', 'whoprompted', 'pending')) : []);
const packFiles = (root: string) => (existsSync(join(root, '.agent-trace')) ? readdirSync(join(root, '.agent-trace')) : []);

test('hook.js capture: edit event on stdin writes one spool record, prints nothing, exits 0 (#2 AC1, AC9)', () => {
  const root = repo();
  put(join(root, 'a.ts'), 'one\ntwo\n');
  const input = JSON.stringify(event({ tool: 'Edit', file: join(root, 'a.ts'), patch: [{ newStart: 2, lines: [' one', '+two'] }] }));
  const r = node(HOOK, [], { cwd: root, input });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
  assert.equal(pending(root).length, 1);
});

test('a parent package.json with "type": "module" does not break the installed hook (#48)', async () => {
  resetHome();
  writeFileSync(join(HOME, 'package.json'), '{"type":"module"}');
  await syncHook(ROOT, '0.0.1');
  const root = repo();
  put(join(root, 'a.ts'), 'one\ntwo\n');
  const input = JSON.stringify(event({ tool: 'Edit', file: join(root, 'a.ts'), patch: [{ newStart: 2, lines: [' one', '+two'] }] }));
  const r = node(join(HOOK_HOME, 'hook.js'), [], { cwd: root, input });
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  assert.equal(pending(root).length, 1, 'the edit was captured');
});

test('hook.js never fails or prints on garbage input, empty input, or an unwritable spool (#2 AC9)', () => {
  const root = repo();
  for (const input of [
    '',
    '{',
    'null',
    '[]',
    '{"hook_event_name":"PostToolUse"}',
    JSON.stringify({ ...event({ tool: 'Edit', file: join(root, 'x') }), tool_response: { filePath: join(root, 'x'), structuredPatch: 'oops' } }),
  ]) {
    const r = node(HOOK, [], { cwd: root, input });
    assert.equal(r.status, 0, input);
    assert.equal(r.stdout + r.stderr, '', input);
  }
  assert.equal(pending(root).length, 0);
  // the git dir cannot be written: .git/whoprompted is a file
  put(join(root, '.git', 'whoprompted'), 'not a folder');
  put(join(root, 'w.ts'), 'w\n');
  const r = node(HOOK, [], { cwd: root, input: JSON.stringify(event({ tool: 'Write', file: join(root, 'w.ts'), create: true, content: 'w\n' })) });
  assert.equal(r.status, 0);
  assert.equal(r.stdout + r.stderr, '');
});

test('hook.js share outside a repository exits 0 silently (#2 AC9)', () => {
  const r = node(HOOK, ['share'], { cwd: tmp('plain') });
  assert.equal(r.status, 0);
  assert.equal(r.stdout + r.stderr, '');
});

async function flow() {
  resetHome();
  const root = repo();
  // 1. the real onboarding path: stable copy of hook.js, then plan + apply for Claude (user scope) and sharing
  await syncHook(ROOT, '0.0.1');
  assert.equal(readFileSync(join(HOOK_HOME, 'hook.js'), 'utf8'), readFileSync(HOOK, 'utf8'));
  const info = await repoInfo(root);
  assert.ok(info);
  const plans = [await planClaude(process.execPath, 'user'), await planSharing(process.execPath, info)];
  assert.deepEqual(
    plans.flatMap((p) => p.manual),
    [],
  );
  const applied = await applyChanges(plans.flatMap((p) => p.changes));
  assert.deepEqual(applied.failed, []);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'sharing setup');

  // 2. Claude Code runs the command from settings.json for each edit
  const settings = JSON.parse(readFileSync(join(process.env.HOME!, '.claude', 'settings.json'), 'utf8'));
  const command: string = settings.hooks.PostToolUse[0].hooks[0].command;
  assert.equal(command, hookLine(process.execPath, false));
  const file = join(root, 'feature.ts');
  put(file, 'export const answer = 42;\n');
  const sh = spawnSync('sh', ['-c', command], { cwd: root, input: JSON.stringify(event({ tool: 'Write', file, create: true, content: 'export const answer = 42;\n' })), encoding: 'utf8' });
  assert.equal(sh.status, 0);
  assert.equal(sh.stdout + sh.stderr, '');
  assert.equal(pending(root).length, 1);
  assert.deepEqual(packFiles(root), []); // nothing shared before a commit

  // 3. the commit runs the share step (git config hook or pre-commit script) and includes the pack
  git(root, 'add', 'feature.ts');
  git(root, 'commit', '-q', '-m', 'feature');
  const files = git(root, 'show', '--name-only', '--format=', 'HEAD').split('\n');
  assert.ok(files.includes('feature.ts'));
  const pack = files.find((f) => f.startsWith('.agent-trace/') && f.endsWith('.jsonl'));
  assert.ok(pack, `the commit must include a pack, got ${files}`);
  assert.equal(git(root, 'status', '--porcelain', '--', '.agent-trace'), ''); // gitignored: never in `git status` (#2 AC12)

  // 4. another machine that clones gets the record
  const clone = join(tmp('clone'), 'c');
  git(tmp('x'), 'clone', '-q', root, clone);
  const rec = JSON.parse(readFileSync(join(clone, pack), 'utf8').trim());
  assert.equal(rec.files[0].path, 'feature.ts');
  assert.deepEqual(
    rec.files[0].conversations[0].ranges.map((r: any) => [r.start_line, r.end_line]),
    [[1, 1]],
  );

  // 5. running setup again changes nothing and adds no duplicates (#4 AC11)
  const again = [await planClaude(process.execPath, 'user'), await planSharing(process.execPath, info)];
  assert.equal(again[0].changes.length, 0);
  assert.equal(again[1].changes.length, 0);
  return root;
}

test('onboarding writes the hooks, the installed Claude command captures, and git commit ships the record to a clone (#2 AC6, #4 AC12)', async () => {
  const root = await flow();
  // git 2.54 or newer gets the config hook, older git the pre-commit script: either way the commit above shipped the pack
  assert.ok(tryGit(root, 'config', '--local', '--get', 'hook.whoprompted.command') || existsSync(join(root, '.git', 'hooks', 'pre-commit')));
});

test('same flow with a git older than 2.54: the pre-commit script form (what CI runs on older runners) (#4 AC9)', async () => {
  const root = await withOldGit(flow);
  assert.ok(readFileSync(join(root, '.git', 'hooks', 'pre-commit'), 'utf8').includes('# >>> whoprompted'));
});

test('the hook line is inert when hook.js or node is gone: exit 0, no output (ADR 0007 guard)', () => {
  const ghost = join(tmp('none'), 'hook.js');
  for (const line of [hookLine(process.execPath, true, ghost), hookLine(join(tmp('none'), 'node'), true, HOOK)]) {
    const r = spawnSync('sh', ['-c', line], { encoding: 'utf8', input: '{}' });
    assert.equal(r.status, 0);
    assert.equal(r.stdout + r.stderr, '');
  }
});

// A pre-commit script that runs the real share step, as the installed git hook does.
function sharingRepo() {
  const root = repo();
  const hook = join(root, '.git', 'hooks', 'pre-commit');
  put(hook, `#!/bin/sh\n"${process.execPath}" "${HOOK}" share || true\n`);
  chmodSync(hook, 0o755);
  return root;
}

for (const [label, flags, withPath] of [
  ['git commit <path>', [], true],
  ['git commit --only <path>', ['--only'], true],
  ['git commit -a', ['-a'], false],
] as const) {
  test(`${label} keeps the pack: the next plain commit does not delete it (#46)`, () => {
    const root = sharingRepo();
    put(join(root, 'a.ts'), 'old\n');
    git(root, 'add', 'a.ts');
    git(root, 'commit', '-q', '-m', 'a');
    put(join(root, 'a.ts'), 'new\n');
    node(HOOK, [], { cwd: root, input: JSON.stringify(event({ tool: 'Write', file: join(root, 'a.ts'), create: true, content: 'new\n' })) });
    git(root, 'commit', '-q', ...flags, '-m', 'partial', ...(withPath ? ['a.ts'] : []));
    const pack = git(root, 'ls-tree', '-r', '--name-only', 'HEAD', '--', '.agent-trace');
    assert.match(pack, /\.agent-trace\/.+\.jsonl$/);
    put(join(root, 'b.ts'), 'b\n');
    git(root, 'add', 'b.ts');
    git(root, 'commit', '-q', '-m', 'plain');
    assert.equal(git(root, 'ls-tree', '-r', '--name-only', 'HEAD', '--', '.agent-trace'), pack);
    assert.equal(git(root, 'status', '--porcelain'), '');
  });
}

test('two partial commits in a row, then a plain one: the pack survives (#46)', () => {
  const root = sharingRepo();
  put(join(root, 'a.ts'), 'old\n');
  git(root, 'add', 'a.ts');
  git(root, 'commit', '-q', '-m', 'a');
  put(join(root, 'a.ts'), 'new\n');
  node(HOOK, [], { cwd: root, input: JSON.stringify(event({ tool: 'Write', file: join(root, 'a.ts'), create: true, content: 'new\n' })) });
  git(root, 'commit', '-q', '-m', 'p1', 'a.ts');
  put(join(root, 'a.ts'), 'newer\n');
  git(root, 'commit', '-q', '-m', 'p2', 'a.ts');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'plain');
  assert.match(git(root, 'ls-tree', '-r', '--name-only', 'HEAD', '--', '.agent-trace'), /\.agent-trace\/.+\.jsonl$/);
  assert.equal(git(root, 'status', '--porcelain'), '');
});

const writeA = (root: string) => node(HOOK, [], { cwd: root, input: JSON.stringify(event({ tool: 'Write', file: join(root, 'a.ts'), create: true, content: 'new\n' })) });
const packIn = (root: string, rev: string) => git(root, 'ls-tree', '-r', '--name-only', rev, '--', '.agent-trace');
const inflight = (root: string) => {
  const d = join(git(root, 'rev-parse', '--absolute-git-dir'), 'whoprompted', 'inflight');
  return existsSync(d) ? readdirSync(d) : [];
};

test('a linked worktree: git commit <path> then a plain commit keeps the pack, in the worktree own index (#46)', () => {
  const root = sharingRepo();
  put(join(root, 'a.ts'), 'old\n');
  git(root, 'add', 'a.ts');
  git(root, 'commit', '-q', '-m', 'a');
  const wt = join(tmp('wt'), 'w');
  git(root, 'worktree', 'add', '-q', '-b', 'side', wt);
  put(join(wt, 'a.ts'), 'new\n');
  writeA(wt);
  git(wt, 'commit', '-q', '-m', 'partial', 'a.ts');
  const pack = packIn(wt, 'HEAD');
  assert.match(pack, /\.agent-trace\/.+\.jsonl$/);
  put(join(wt, 'b.ts'), 'b\n');
  git(wt, 'add', 'b.ts');
  git(wt, 'commit', '-q', '-m', 'plain');
  assert.equal(packIn(wt, 'HEAD'), pack);
  assert.equal(git(wt, 'status', '--porcelain'), '');
  assert.deepEqual(inflight(wt), []); // records cleared once the pack was safely staged
});

test('a custom GIT_INDEX_FILE: the commit still carries the pack, nothing is lost, a later default-index commit heals (#46 review note)', () => {
  const root = sharingRepo();
  put(join(root, 'a.ts'), 'old\n');
  git(root, 'add', 'a.ts');
  git(root, 'commit', '-q', '-m', 'a');
  put(join(root, 'a.ts'), 'new\n');
  writeA(root);
  const idx = join(tmp('idx'), 'custom-index'); // basename is not "index"
  const env = { ...process.env, GIT_INDEX_FILE: idx };
  const run = (...args: string[]) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  run('read-tree', 'HEAD');
  run('add', 'a.ts');
  run('commit', '-q', '-m', 'custom');
  const pack = packIn(root, 'HEAD');
  assert.match(pack, /\.agent-trace\/.+\.jsonl$/);
  // the next hook run sees HEAD holding a pack the real index lacks and cannot re-stage it through a non-default index:
  // it keeps the records (unusual setup, small leak) instead of dropping them
  run('commit', '-q', '--allow-empty', '-m', 'custom 2');
  assert.equal(packIn(root, 'HEAD'), pack);
  // a plain commit with the default index re-stages the pack and clears the records
  git(root, 'commit', '-q', '--allow-empty', '-m', 'plain');
  assert.equal(packIn(root, 'HEAD'), pack);
  assert.deepEqual(inflight(root), []);
});

test('scripts/smoke-hook.mjs, the Node 18 check CI runs on PRs into main, passes against the built hook (#52 AC4)', () => {
  const r = node(join(ROOT, 'scripts', 'smoke-hook.mjs'), [], { cwd: ROOT });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /smoke-hook: ok on Node/);
});

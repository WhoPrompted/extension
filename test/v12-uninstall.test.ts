// The real built dist/uninstall.js (ADR 0011) against what 1.2 adds: the Windows Copilot launcher (#131 AC11), a Claude Code exec-form entry (#96 AC8),
// a git config the uninstall edits without making a copy of it (#142 AC6, AC7) and a file that is not UTF-8 (#58 AC4).
import './setup';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { applyChanges, BACKUPS, hookLine, HOOK_HOME, planSharing, recordEditor, repoInfo, syncHook } from '../src/extension/install';
import { git, node, put, repo, resetHome, tmp, tryGit } from './helpers';
import { HOME } from './setup';

describe('dist/uninstall.js with the 1.2 files', () => {
  const ROOT = resolve(__dirname, '..');
  const UNINSTALL = join(ROOT, 'dist', 'uninstall.js');
  assert.ok(existsSync(UNINSTALL), 'dist/uninstall.js is missing: run `npm run build` first (npm test does)');
  const settings = join(HOME, '.claude', 'settings.json');
  beforeEach(resetHome);

  function editor() {
    const ext = join(tmp('exts'), 'pub.whoprompted-1.2.0');
    mkdirSync(join(ext, 'dist'), { recursive: true });
    copyFileSync(UNINSTALL, join(ext, 'dist', 'uninstall.js'));
    // the source map, with absolute sources, so coverage of this child process maps back to src/ (as in uninstall.e2e.test.ts)
    const map = JSON.parse(readFileSync(`${UNINSTALL}.map`, 'utf8'));
    map.sources = map.sources.map((f: string) => resolve(ROOT, 'dist', f));
    writeFileSync(join(ext, 'dist', 'uninstall.js.map'), JSON.stringify(map));
    copyFileSync(join(ROOT, 'dist', 'hook.js'), join(ext, 'dist', 'hook.js'));
    return ext;
  }
  const record = (files: string[]) => {
    mkdirSync(BACKUPS, { recursive: true });
    writeFileSync(join(BACKUPS, 'index.json'), JSON.stringify(files.map((original) => ({ original, created: false, time: 't' }))));
  };

  test("the Windows launcher (copilot.node) goes with the others, an exec-form Claude Code entry is removed beside the user's own hook, and a git config is edited with no copy left behind", async () => {
    const ext = editor();
    await syncHook(ext, '1.2.0');
    await recordEditor(ext);
    put(join(HOOK_HOME, 'copilot.node'), '/x/node\nWritten by WhoPrompted.\n');
    put(join(HOOK_HOME, 'copilot.sh'), '#!/bin/sh\n# Written by WhoPrompted.\n');
    const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
    const exec = { matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'C:/Program Files/nodejs/node.exe', args: [join(HOOK_HOME, 'hook.js')] }] };
    put(settings, JSON.stringify({ hooks: { PostToolUse: [mine, exec] } }, null, 2) + '\n');
    const root = repo();
    const before = readFileSync(join(root, '.git', 'config'), 'utf8');
    git(root, 'config', '--local', 'hook.whoprompted.command', hookLine(process.execPath, true));
    git(root, 'config', '--local', 'hook.whoprompted.event', 'pre-commit');
    const cfg = join(root, '.git', 'config');
    record([settings, cfg]);
    const r = node(join(ext, 'dist', 'uninstall.js'), [], { cwd: tmp('cwd') });
    assert.equal(r.status, 0);
    assert.equal(r.stdout + r.stderr, '');
    assert.equal(existsSync(join(HOOK_HOME, 'copilot.node')), false);
    assert.equal(existsSync(join(HOOK_HOME, 'copilot.sh')), false);
    assert.equal(existsSync(join(HOOK_HOME, 'hook.js')), false);
    assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')).hooks.PostToolUse, [mine]);
    assert.equal(tryGit(root, 'config', '--local', '--get-all', 'hook.whoprompted.command'), '');
    assert.equal(readFileSync(cfg, 'utf8'), before, 'the config is as it was before setup');
    assert.deepEqual(
      readdirSync(HOOK_HOME).filter((n) => n.startsWith('preview-')),
      [],
      'the uninstall makes no copy of a git config at all (ADR 0036 decision 5)',
    );
  });

  test('a recorded file that is not UTF-8 is left unchanged; the other recorded files are still cleaned', async () => {
    const ext = editor();
    await syncHook(ext, '1.2.0');
    await recordEditor(ext);
    const ours = JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: hookLine(process.execPath, false) }] }] } });
    const latin = Buffer.from(ours + '\n// caf\xe9', 'latin1');
    const odd = join(HOME, '.claude', 'settings.local.json');
    put(odd, '');
    writeFileSync(odd, latin);
    put(settings, ours);
    record([odd, settings]);
    const r = node(join(ext, 'dist', 'uninstall.js'), [], { cwd: tmp('cwd') });
    assert.equal(r.status, 0);
    assert.ok(readFileSync(odd).equals(latin), 'left as it was');
    assert.equal(readFileSync(settings, 'utf8').includes('whoprompted'), false);
  });

  test('the sharing hook of a clone is removed by the uninstall in both forms, with the repository untouched otherwise (#142 AC6)', async () => {
    const ext = editor();
    await syncHook(ext, '1.2.0');
    await recordEditor(ext);
    const root = repo();
    const info = (await repoInfo(root))!;
    const applied = await applyChanges((await planSharing(process.execPath, info)).changes);
    assert.deepEqual(applied.failed, []);
    record([join(root, '.git', 'config'), join(root, '.git', 'hooks', 'pre-commit')]);
    const r = node(join(ext, 'dist', 'uninstall.js'), [], { cwd: tmp('cwd') });
    assert.equal(r.status, 0);
    assert.equal(tryGit(root, 'config', '--local', '--get-regexp', '^hook\\.whoprompted'), '');
    assert.ok(!existsSync(join(root, '.git', 'hooks', 'pre-commit')) || !readFileSync(join(root, '.git', 'hooks', 'pre-commit'), 'utf8').includes('whoprompted'));
  });
});

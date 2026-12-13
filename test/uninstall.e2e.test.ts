// End to end: the real built dist/uninstall.js (the `vscode:uninstall` script, ADR 0011) run as VS Code runs it, against a temp HOME and temp repositories.
import './setup';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, test, describe } from 'node:test';
import { applyChanges, BACKUPS, claudeHasHook, EDITORS, HOOK_HOME, hookLine, planClaude, planSharing, readIndex, recordEditor, repoInfo, syncHook } from '../src/extension/install';
import { git, node, put, repo, resetHome, tmp } from './helpers';
import { HOME } from './setup';

describe('dist/uninstall.js end to end', () => {
  const ROOT = resolve(__dirname, '..');
  const UNINSTALL = join(ROOT, 'dist', 'uninstall.js');
  assert.ok(existsSync(UNINSTALL), 'dist/uninstall.js is missing: run `npm run build` first (npm test does)');
  const NODE = process.execPath;
  const settings = join(HOME, '.claude', 'settings.json');

  beforeEach(resetHome);

  /** An editor's extensions folder holding this extension, laid out as VS Code does: <exts>/<publisher>.whoprompted-<version>/dist/uninstall.js. */
  function editor(version = '1.0.0') {
    const exts = tmp('exts');
    const ext = join(exts, `pub.whoprompted-${version}`);
    mkdirSync(join(ext, 'dist'), { recursive: true });
    copyFileSync(UNINSTALL, join(ext, 'dist', 'uninstall.js'));
    // Copy the source map with absolute sources, so coverage of this child process maps back to src/.
    const map = JSON.parse(readFileSync(`${UNINSTALL}.map`, 'utf8'));
    map.sources = map.sources.map((f: string) => resolve(ROOT, 'dist', f));
    writeFileSync(join(ext, 'dist', 'uninstall.js.map'), JSON.stringify(map));
    copyFileSync(join(ROOT, 'dist', 'hook.js'), join(ext, 'dist', 'hook.js'));
    return { exts, ext, run: () => node(join(ext, 'dist', 'uninstall.js'), [], { cwd: tmp('cwd') }) };
  }

  /** What onboarding does for one editor and one clone, with the user's own hooks around ours. */
  async function onboarded(ed = editor()) {
    const root = repo({ 'README.md': 'x\n', '.git-keep': '' });
    put(settings, JSON.stringify({ model: 'opus', hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }] } }, null, 2) + '\n');
    await syncHook(ed.ext, '1.0.0');
    await recordEditor(ed.ext);
    const info = (await repoInfo(root))!;
    const plans = [await planClaude(NODE, 'user'), await planSharing(NODE, info)];
    const r = await applyChanges(plans.flatMap((p) => p.changes));
    assert.deepEqual(r.failed, []);
    const script = join(root, '.git', 'hooks', 'pre-commit');
    return { ...ed, root, script };
  }
  const gitHook = (root: string) => {
    try {
      return git(root, 'config', '--local', '--get-regexp', '^hook\\.whoprompted');
    } catch {
      return '';
    }
  };

  test("last editor out: removes recorded hooks, keeps the user's own, deletes hook.js, keeps backups, records and ignore lines (#13 AC9, AC10)", async () => {
    const o = await onboarded();
    assert.ok(claudeHasHook(readFileSync(settings, 'utf8')));
    const ignore = readFileSync(join(o.root, '.gitignore'), 'utf8');
    const backupsBefore = readdirSync(BACKUPS).length;
    const r = o.run();
    assert.equal(r.status, 0);

    const data = JSON.parse(readFileSync(settings, 'utf8'));
    assert.equal(data.model, 'opus');
    assert.deepEqual(data.hooks.PostToolUse, [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }]);
    assert.equal(gitHook(o.root), '');
    if (existsSync(o.script)) assert.ok(!readFileSync(o.script, 'utf8').includes('whoprompted'));
    assert.equal(existsSync(join(HOOK_HOME, 'hook.js')), false);
    assert.equal(existsSync(join(HOOK_HOME, 'version')), false);
    assert.equal(existsSync(join(HOOK_HOME, 'package.json')), false, 'the commonjs marker goes with hook.js (#48)');
    assert.ok(readdirSync(BACKUPS).length > backupsBefore, 'a backup is taken before each removal');
    assert.ok((await readIndex()).length > 0);
    assert.equal(readFileSync(join(o.root, '.gitignore'), 'utf8'), ignore);
    assert.deepEqual(JSON.parse(readFileSync(EDITORS, 'utf8')), []);

    // a second run (VS Code may run it again) is harmless
    assert.equal(o.run().status, 0);
    assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')), data);
  });

  test('two clones: every clone is cleaned, none skipped over a backup-name collision (#25)', async () => {
    const o = await onboarded();
    const second = repo({ 'README.md': 'x\n' });
    const info = (await repoInfo(second))!;
    const r = await applyChanges((await planSharing(NODE, info)).changes);
    assert.deepEqual(r.failed, []);
    // git 2.54+ gets a config hook; older git gets a pre-commit script (ADR 0012: do not assume the form)
    const secondScript = join(second, '.git', 'hooks', 'pre-commit');
    const ours = (f: string) => existsSync(f) && readFileSync(f, 'utf8').includes('whoprompted');
    assert.ok(gitHook(second).length > 0 || ours(secondScript));
    assert.equal(o.run().status, 0);
    assert.equal(gitHook(o.root), '');
    assert.equal(gitHook(second), '');
    assert.ok(!ours(o.script));
    assert.ok(!ours(secondScript));
  });

  test('another editor that still has WhoPrompted keeps every hook; its own uninstall does the clean-up later (#13 AC9)', async () => {
    const a = await onboarded();
    const b = editor('2.0.0');
    await recordEditor(b.ext);
    assert.equal(a.run().status, 0);
    assert.ok(claudeHasHook(readFileSync(settings, 'utf8')));
    assert.ok(gitHook(a.root).length > 0 || existsSync(a.script));
    assert.ok(existsSync(join(HOOK_HOME, 'hook.js')));
    assert.deepEqual(JSON.parse(readFileSync(EDITORS, 'utf8')), [b.exts]);

    assert.equal(b.run().status, 0); // that editor is uninstalled in turn
    assert.equal(claudeHasHook(readFileSync(settings, 'utf8')), false);
    assert.equal(existsSync(join(HOOK_HOME, 'hook.js')), false);
  });

  test('a recorded editor folder that no longer holds WhoPrompted (or is gone) is dropped, and the clean-up proceeds (#13 AC9)', async () => {
    const a = await onboarded();
    const stale = tmp('stale-exts');
    put(join(stale, 'other.extension-1.0.0', 'package.json'), '{}');
    writeFileSync(EDITORS, JSON.stringify([...JSON.parse(readFileSync(EDITORS, 'utf8')), stale, join(HOME, 'gone'), 42, null], null, 2));
    assert.equal(a.run().status, 0);
    assert.equal(claudeHasHook(readFileSync(settings, 'utf8')), false);
    assert.deepEqual(JSON.parse(readFileSync(EDITORS, 'utf8')), []);
  });

  test('the editors list is compared by real path: our own folder reached through a symlink is still "us"', async () => {
    const a = await onboarded();
    const link = join(tmp('links'), 'exts-link');
    symlinkSync(a.exts, link);
    writeFileSync(EDITORS, JSON.stringify([link]));
    assert.equal(a.run().status, 0);
    assert.equal(claudeHasHook(readFileSync(settings, 'utf8')), false);
  });

  test('a missing, corrupt or non-array editors list removes nothing and writes nothing (fail safe) (#13 AC9)', async () => {
    const a = await onboarded();
    const settingsBefore = readFileSync(settings, 'utf8');
    for (const state of [undefined, '{corrupt', '{"a":1}', '"text"']) {
      if (state === undefined) (await import('node:fs')).rmSync(EDITORS);
      else writeFileSync(EDITORS, state);
      assert.equal(a.run().status, 0);
      assert.equal(readFileSync(settings, 'utf8'), settingsBefore, String(state));
      assert.ok(existsSync(join(HOOK_HOME, 'hook.js')), String(state));
      assert.ok(gitHook(a.root).length > 0 || existsSync(a.script));
      if (state === undefined) assert.equal(existsSync(EDITORS), false, 'no list is invented');
      else assert.equal(readFileSync(EDITORS, 'utf8'), state, 'the list is not rewritten');
    }
  });

  test('a symlinked settings.json is left untouched, but hook.js is still deleted so the entry becomes inert (#13 AC9)', async () => {
    const a = await onboarded();
    const target = join(tmp('dotfiles'), 'settings.json');
    writeFileSync(target, readFileSync(settings, 'utf8'));
    (await import('node:fs')).rmSync(settings);
    symlinkSync(target, settings);
    const before = readFileSync(target, 'utf8');
    assert.equal(a.run().status, 0);
    assert.equal(readFileSync(target, 'utf8'), before);
    assert.ok(claudeHasHook(before));
    assert.equal(existsSync(join(HOOK_HOME, 'hook.js')), false);
    // and the leftover entry is inert: the hook line guards on the missing file
    const line = JSON.parse(before).hooks.PostToolUse.find((e: any) => e.matcher === 'Edit|Write').hooks[0].command;
    assert.equal(line, hookLine(NODE, false));
  });

  test('a clone under a symlinked folder is skipped; clones that vanished are ignored; the recorded one is still cleaned', async () => {
    const a = await onboarded();
    const real = repo(); // hook added by hand: the index knows this clone only through the symlinked path below
    git(real, 'config', '--local', 'hook.whoprompted.command', hookLine(NODE, true));
    git(real, 'config', '--local', 'hook.whoprompted.event', 'pre-commit');
    const viaLink = join(tmp('links'), 'clone');
    symlinkSync(real, viaLink);
    // the index records the symlinked path for one clone, a vanished one, and a real one
    const idx = join(BACKUPS, 'index.json');
    const list = JSON.parse(readFileSync(idx, 'utf8'));
    list.push({ original: join(viaLink, '.git', 'config'), time: 't', created: false }, { original: join(HOME, 'vanished', 'config'), time: 't', created: false });
    writeFileSync(idx, JSON.stringify(list));
    assert.equal(a.run().status, 0);
    assert.ok(gitHook(real).length > 0, 'a clone seen only through a symlink is not touched');
    assert.equal(gitHook(a.root), '');
  });

  test('a pre-commit script of ours that the user extended keeps their lines; a missing marker means untouched (#13 AC5)', async () => {
    const a = await onboarded();
    const script = join(a.root, '.git', 'hooks', 'pre-commit');
    const other = repo();
    put(join(other, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho theirs\n');
    const idx = join(BACKUPS, 'index.json');
    const list = JSON.parse(readFileSync(idx, 'utf8'));
    list.push({ original: join(other, '.git', 'hooks', 'pre-commit'), time: 't', created: false });
    writeFileSync(idx, JSON.stringify(list));
    put(script, `#!/bin/sh\nnpm test\n# >>> whoprompted\n${hookLine(NODE, true)}\n# <<< whoprompted\necho after\n`);
    list.push({ original: script, time: 't', created: false });
    writeFileSync(idx, JSON.stringify(list));
    assert.equal(a.run().status, 0);
    assert.equal(readFileSync(script, 'utf8'), '#!/bin/sh\nnpm test\necho after\n');
    assert.equal(readFileSync(join(other, '.git', 'hooks', 'pre-commit'), 'utf8'), '#!/bin/sh\necho theirs\n');
  });

  test("every agent set up by 1.1 is cleaned: Codex hooks.json, the opencode and pi loaders, the Copilot personal file, plugin.cjs and the launcher; the committed Copilot file and the user's own entries stay (#88, #89, #90, #92, #54 AC5)", async () => {
    const { planCodex } = await import('../src/extension/agents/codex');
    const { agentFor } = await import('../src/extension/agents');
    const o = await onboarded();
    const mine = { type: 'command', command: 'echo mine' };
    const codexFile = join(HOME, '.codex', 'hooks.json');
    put(codexFile, JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'shell', hooks: [mine] }] } }));
    const info = (await repoInfo(o.root))!;
    const plans = [
      await planCodex(NODE, 'user'),
      await agentFor('opencode')!.setup!.plan(NODE, 'user'),
      await agentFor('pi')!.setup!.plan(NODE, 'user'),
      await agentFor('copilot')!.setup!.plan(NODE, 'user'),
      await agentFor('copilot')!.setup!.plan(NODE, 'commit', info),
    ];
    const r = await applyChanges(plans.flatMap((p, i) => (i === 4 ? p.changes.filter((c) => !c.file.endsWith('copilot.sh')) : p.changes)));
    assert.deepEqual(r.failed, []);
    await syncHook(o.ext, '1.0.0'); // writes plugin.cjs only if this build has one
    put(join(HOOK_HOME, 'plugin.cjs'), '//bundle');
    const loaders = [join(HOME, '.config', 'opencode', 'plugins', 'whoprompted.js'), join(HOME, '.pi', 'agent', 'extensions', 'whoprompted.js'), join(HOME, '.copilot', 'hooks', 'whoprompted.json')];
    const committed = join(o.root, '.github', 'hooks', 'whoprompted.json');
    for (const f of [...loaders, committed, join(HOOK_HOME, 'copilot.sh')]) assert.ok(existsSync(f), f);
    const committedText = readFileSync(committed, 'utf8');

    assert.equal(o.run().status, 0);

    for (const f of [...loaders, join(HOOK_HOME, 'plugin.cjs'), join(HOOK_HOME, 'copilot.sh'), join(HOOK_HOME, 'hook.js')]) assert.equal(existsSync(f), false, f);
    assert.deepEqual(JSON.parse(readFileSync(codexFile, 'utf8')).hooks.PostToolUse, [{ matcher: 'shell', hooks: [mine] }]);
    assert.equal(readFileSync(committed, 'utf8'), committedText, 'a committed file is never touched by uninstall');
    assert.equal(claudeHasHook(readFileSync(settings, 'utf8')), false);
  });
});

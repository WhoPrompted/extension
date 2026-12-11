import './setup';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { afterEach, beforeEach, test, describe } from 'node:test';
import {
  applyChanges,
  BACKUPS,
  behindSymlink,
  type Change,
  claudeFiles,
  claudeHasHook,
  EDITORS,
  HOOK_HOME,
  hookLine,
  isGitConfig,
  outside,
  HOOK_PACKAGE_FILE,
  planClaude,
  planRemove,
  planSharing,
  recordEditor,
  repoInfo,
  status,
  syncHook,
  windowsPlan,
} from '../src/extension/install';
import { git, put, repo, resetHome, tmp, tryGit, withOldGit } from './helpers';
import { HOME, SANDBOX } from './setup';

describe('install (plan and write)', () => {
  const NODE = process.execPath;
  const settingsFile = join(HOME, '.claude', 'settings.json');
  const readJson = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
  const apply = async (changes: Change[]) => {
    const r = await applyChanges(changes);
    assert.deepEqual(r.failed, []);
    return r;
  };

  beforeEach(resetHome);
  afterEach(() => delete process.env.CLAUDE_CONFIG_DIR);

  // ---- containment helpers (#13) ----

  test('outside(): a ".." result leaves the base, a folder named "..x" does not (#13 AC5)', () => {
    assert.equal(outside('..'), true);
    assert.equal(outside(join('..', 'x')), true);
    assert.equal(outside(join('..', '..', 'x')), true);
    assert.equal(outside('..x'), false);
    assert.equal(outside(join('..x', 'y')), false);
    assert.equal(outside(join('a', 'b')), false);
    assert.equal(outside(''), false);
    assert.equal(outside('/etc/passwd'), true); // a different drive or root: relative() returned an absolute path
    // with real relative() results
    assert.equal(outside(relative('/work/proj', '/work/proj/..x/f')), false);
    assert.equal(outside(relative('/work/proj', '/work/proj/a/b/c')), false);
    assert.equal(outside(relative('/work/proj', '/work/other')), true);
    assert.equal(outside(relative('/work/proj', '/work')), true); // parent
    assert.equal(outside(relative('/work/proj', '/')), true);
    assert.equal(outside(relative('/', '/work')), false);
  });

  test('behindSymlink(): a symlinked file or any symlinked folder above it counts; plain and missing files do not', async () => {
    const real = join(HOME, 'real');
    put(join(real, 'f.json'), '{}');
    assert.equal(await behindSymlink(join(real, 'f.json')), false);
    assert.equal(await behindSymlink(join(real, 'not-yet', 'f.json')), false); // ENOENT: will be created as real folders
    symlinkSync(join(real, 'f.json'), join(HOME, 'link.json'));
    assert.equal(await behindSymlink(join(HOME, 'link.json')), true);
    symlinkSync(real, join(HOME, 'dirlink'));
    assert.equal(await behindSymlink(join(HOME, 'dirlink', 'f.json')), true);
    put(join(HOME, 'afile'), 'x');
    assert.equal(await behindSymlink(join(HOME, 'afile', 'child')), true); // cannot look (ENOTDIR): counts as a symlink
    // outside the home folder the walk starts at the root
    const out = tmp('out');
    put(join(out, 'f'), 'x');
    assert.equal(await behindSymlink(join(out, 'f')), false);
    symlinkSync(out, join(SANDBOX, 'outlink'));
    assert.equal(await behindSymlink(join(SANDBOX, 'outlink', 'f')), true);
  });

  // ---- the stable hook copy and editors list ----

  function extension(version: string, body = '// hook ' + version) {
    const ext = join(tmp('exts'), `pub.whoprompted-${version}`);
    put(join(ext, 'dist', 'hook.js'), body);
    return ext;
  }

  test('syncHook copies hook.js and the version, never downgrades, and is a no-op when current (ADR 0007)', async () => {
    const hook = join(HOOK_HOME, 'hook.js');
    const ver = join(HOOK_HOME, 'version');
    await syncHook(extension('1.2.0'), '1.2.0');
    assert.equal(readFileSync(hook, 'utf8'), '// hook 1.2.0');
    assert.equal(readFileSync(ver, 'utf8'), '1.2.0\n');
    assert.equal(statSync(HOOK_HOME).mode & 0o777, 0o700);
    const before = statSync(hook).mtimeMs;
    await syncHook(extension('1.2.0'), '1.2.0');
    assert.equal(statSync(hook).mtimeMs, before);
    await syncHook(extension('1.1.9'), '1.1.9'); // another editor still has an older extension
    assert.equal(readFileSync(hook, 'utf8'), '// hook 1.2.0');
    await syncHook(extension('1.10.0'), '1.10.0'); // numeric, not lexical, comparison
    assert.equal(readFileSync(hook, 'utf8'), '// hook 1.10.0');
    assert.equal(readFileSync(ver, 'utf8'), '1.10.0\n');
  });

  test('syncHook writes ~/.whoprompted/package.json as commonjs, also when hook.js is already current (#48)', async () => {
    await syncHook(extension('1.2.0'), '1.2.0');
    assert.deepEqual(readJson(HOOK_PACKAGE_FILE), { type: 'commonjs' });
    rmSync(HOOK_PACKAGE_FILE);
    await syncHook(extension('1.2.0'), '1.2.0'); // same version and bundle: still restores the marker
    assert.deepEqual(readJson(HOOK_PACKAGE_FILE), { type: 'commonjs' });
  });

  test('recordEditor remembers the extensions folder once, keeps others, and recovers from a corrupt file (ADR 0011)', async () => {
    const a = extension('1.0.0');
    const b = extension('1.0.0');
    await recordEditor(a);
    await recordEditor(a);
    await recordEditor(b);
    assert.deepEqual(readJson(EDITORS), [dirname(a), dirname(b)]);
    assert.equal(statSync(EDITORS).mode & 0o777, 0o600);
    writeFileSync(EDITORS, '{corrupt');
    await recordEditor(a);
    assert.deepEqual(readJson(EDITORS), [dirname(a)]);
    writeFileSync(EDITORS, '{"not":"a list"}');
    await recordEditor(b);
    assert.deepEqual(readJson(EDITORS), [dirname(b)]);
  });

  // ---- Claude Code settings (#4 AC5, AC8, AC11) ----

  test('planClaude adds one hook entry and keeps every other key, hook and the indent (#4 AC8)', async () => {
    const user = { theme: 'dark', hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }], Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } };
    put(settingsFile, JSON.stringify(user, null, 4) + '\n');
    const plan = await planClaude(NODE, 'user');
    assert.deepEqual(plan.manual, []);
    assert.equal(plan.changes.length, 1);
    await apply(plan.changes);
    const text = readFileSync(settingsFile, 'utf8');
    assert.ok(text.startsWith('{\n    "theme"'), 'indent kept');
    const data = JSON.parse(text);
    assert.equal(data.theme, 'dark');
    assert.deepEqual(data.hooks.Stop, user.hooks.Stop);
    assert.deepEqual(data.hooks.PostToolUse[0], user.hooks.PostToolUse[0]);
    assert.equal(data.hooks.PostToolUse.length, 2);
    assert.equal(data.hooks.PostToolUse[1].matcher, 'Edit|Write');
    assert.equal(data.hooks.PostToolUse[1].hooks[0].command, hookLine(NODE, false));
    assert.ok(claudeHasHook(text));
  });

  test('running setup twice changes nothing the second time and adds no duplicate (#4 AC11)', async () => {
    await apply((await planClaude(NODE, 'user')).changes);
    const once = readFileSync(settingsFile, 'utf8');
    const again = await planClaude(NODE, 'user');
    assert.deepEqual(again.changes, []);
    assert.deepEqual(again.manual, []);
    assert.equal(readFileSync(settingsFile, 'utf8'), once);
  });

  test("planClaude replaces our entry when its Node is gone, keeps the user's hooks, and leaves a working entry alone (#47)", async () => {
    const gone = join(tmp('gone'), 'node');
    const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
    const shared = {
      matcher: 'Edit|Write',
      hooks: [
        { type: 'command', command: 'echo also mine' },
        { type: 'command', command: hookLine(gone, false) },
      ],
    };
    put(settingsFile, JSON.stringify({ hooks: { PostToolUse: [mine, shared] } }));
    assert.equal((await status())[0].state, 'broken');
    const plan = await planClaude(NODE, 'user');
    assert.equal(plan.changes.length, 1);
    await apply(plan.changes);
    const list = readJson(settingsFile).hooks.PostToolUse;
    assert.deepEqual(list[0], mine);
    assert.deepEqual(list[1].hooks, [shared.hooks[0]]);
    assert.equal(list.length, 3);
    assert.equal(list[2].hooks[0].command, hookLine(NODE, false));
    assert.equal(JSON.stringify(list).includes(gone), false);
    assert.deepEqual((await planClaude(NODE, 'user')).changes, []); // repaired: nothing more to change
    // a hand-written entry without the shell guard names no Node: left alone
    put(settingsFile, JSON.stringify({ hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: 'node ~/.whoprompted/hook.js' }] }] } }));
    assert.deepEqual((await planClaude(NODE, 'user')).changes, []);
  });

  test('planClaude refuses, with manual steps, for files it cannot edit safely (#4 AC8)', async () => {
    const cases: [string, string][] = [
      ['comments', '{\n  // my note\n  "a": 1\n}'],
      ['array root', '[1]'],
      ['hooks is a string', '{"hooks":"x"}'],
      ['PostToolUse is an object', '{"hooks":{"PostToolUse":{}}}'],
    ];
    for (const [name, text] of cases) {
      put(settingsFile, text);
      const plan = await planClaude(NODE, 'user');
      assert.deepEqual(plan.changes, [], name);
      assert.equal(plan.manual.length, 1, name);
      assert.match(plan.manual[0], /Claude Code hook/);
      assert.equal(readFileSync(settingsFile, 'utf8'), text, `${name}: file untouched`);
    }
    for (const bad of ['/usr/bin/no"de', '/usr/bin/no$de', '/usr/bin/no`de', '/usr/bin/no\\de', '/usr/bin/no\nde']) {
      const plan = await planClaude(bad, 'user');
      assert.deepEqual(plan.changes, [], bad);
      assert.match(plan.manual[0], /characters a shell line cannot hold/);
    }
  });

  test('a settings.json that is a dotfile-manager symlink is written through, and stays a symlink', async () => {
    const target = join(tmp('dotfiles'), 'settings.json');
    put(target, '{"keep":true}\n');
    mkdirSync(dirname(settingsFile), { recursive: true });
    symlinkSync(target, settingsFile);
    const plan = await planClaude(NODE, 'user');
    assert.match(plan.changes[0].label, /symlink to/);
    await apply(plan.changes);
    assert.ok(lstatSync(settingsFile).isSymbolicLink());
    assert.equal(readJson(target).keep, true);
    assert.ok(claudeHasHook(readFileSync(target, 'utf8')));
  });

  test('repo scope: a tracked settings.local.json is refused; an untracked one is written and kept out of git via info/exclude (#4 AC5)', async () => {
    const root = repo({ 'README.md': 'x\n', '.claude/settings.local.json': '{}\n' });
    const info = (await repoInfo(root))!;
    let plan = await planClaude(NODE, 'repo', info);
    assert.deepEqual(plan.changes, []);
    assert.match(plan.manual[0], /git tracks this file/);

    git(root, 'rm', '-q', '--cached', '.claude/settings.local.json');
    git(root, 'commit', '-q', '-m', 'untrack');
    plan = await planClaude(NODE, 'repo', info);
    assert.equal(plan.changes.length, 2);
    assert.match(plan.changes[0].file, /info[\\/]exclude$/);
    await apply(plan.changes);
    assert.equal(git(root, 'check-ignore', '.claude/settings.local.json'), '.claude/settings.local.json');
    assert.ok(claudeHasHook(readFileSync(join(root, '.claude', 'settings.local.json'), 'utf8')));
    assert.equal(git(root, 'status', '--porcelain'), '');
  });

  test('repo scope: a settings file that is a symlink out of the repository is never written (#4 AC8)', async () => {
    const root = repo();
    const outsideFile = join(tmp('victim'), 'secret.json');
    put(outsideFile, '{"token":"x"}');
    mkdirSync(join(root, '.claude'));
    symlinkSync(outsideFile, join(root, '.claude', 'settings.local.json'));
    const info = (await repoInfo(root))!;
    const plan = await planClaude(NODE, 'repo', info);
    assert.deepEqual(plan.changes, []);
    assert.match(plan.manual[0], /symlink/);
    // and applyChanges re-checks at write time: a change carrying root is refused when the file is a link
    const forged: Change = { label: 'x', file: join(root, '.claude', 'settings.local.json'), before: '{"token":"x"}', after: '{}', root };
    const r = await applyChanges([forged]);
    assert.equal(r.failed.length, 1);
    assert.equal(readFileSync(outsideFile, 'utf8'), '{"token":"x"}');
  });

  // ---- git sharing (#4 AC9) ----

  test('planSharing adds the ignore and attribute lines (marked as committed) and one commit hook; twice adds nothing (#4 AC9, AC11)', async () => {
    const root = repo();
    const info = (await repoInfo(root))!;
    const plan = await planSharing(NODE, info);
    assert.deepEqual(plan.manual, []);
    const committed = plan.changes.filter((c) => c.commit).map((c) => [c.file.split(/[\\/]/).pop(), c.after]);
    assert.deepEqual(committed, [
      ['.gitignore', '/.agent-trace/\n'],
      ['.gitattributes', '.agent-trace/** -diff linguist-generated=true\n'],
    ]);
    assert.equal(plan.changes.length, 3);
    await apply(plan.changes);
    const line = hookLine(NODE, true);
    const viaConfig = tryGit(root, 'config', '--local', '--get-all', 'hook.whoprompted.command'); // git 2.54+ only
    if (viaConfig) assert.equal(viaConfig, line);
    else assert.ok(readFileSync(join(root, '.git', 'hooks', 'pre-commit'), 'utf8').includes(line));
    const again = await planSharing(NODE, info);
    assert.deepEqual(again.changes, []);
    assert.deepEqual(again.manual, []);
  });

  test('planSharing replaces a git hook whose Node is gone, in config form and in script form, and leaves a working one alone (#47)', async () => {
    const gone = join(tmp('gone'), 'node');
    const root = repo();
    const info = (await repoInfo(root))!;
    git(root, 'config', '--local', 'hook.whoprompted.command', hookLine(gone, true));
    git(root, 'config', '--local', 'hook.whoprompted.event', 'pre-commit');
    const plan = await planSharing(NODE, info);
    const cfg = plan.changes.find((c) => isGitConfig(c.file))!;
    assert.ok(cfg.after.includes(NODE) && !cfg.after.includes(gone), 'the preview shows the new command');
    await apply(plan.changes);
    assert.equal(git(root, 'config', '--local', '--get', 'hook.whoprompted.command'), hookLine(NODE, true));
    assert.equal(git(root, 'config', '--local', '--get-all', 'hook.whoprompted.command'), hookLine(NODE, true));
    assert.deepEqual(
      (await planSharing(NODE, info)).changes.filter((c) => isGitConfig(c.file)),
      [],
    );

    await withOldGit(async () => {
      const old = repo();
      const oldInfo = (await repoInfo(old))!;
      const script = join(old, '.git', 'hooks', 'pre-commit');
      put(script, `#!/bin/sh\necho before\n# >>> whoprompted\n${hookLine(gone, true)}\n# <<< whoprompted\necho after\n`);
      const p = await planSharing(NODE, oldInfo);
      assert.deepEqual(
        p.manual.filter((m) => m.includes('Git hook')),
        [],
      );
      await apply(p.changes.filter((c) => c.file === script));
      assert.equal(readFileSync(script, 'utf8'), `#!/bin/sh\necho before\n# >>> whoprompted\n${hookLine(NODE, true)}\n# <<< whoprompted\necho after\n`);
      assert.deepEqual(
        (await planSharing(NODE, oldInfo)).changes.filter((c) => c.file === script),
        [],
      );
    });
  });

  test('CLAUDE_CONFIG_DIR is the one config folder for setup, status and remove; a relative value falls back to ~/.claude (#49)', async () => {
    const dir = tmp('claude-config');
    process.env.CLAUDE_CONFIG_DIR = dir;
    assert.equal(claudeFiles()[0], join(dir, 'settings.json'));
    await apply((await planClaude(NODE, 'user')).changes);
    assert.ok(claudeHasHook(readFileSync(join(dir, 'settings.json'), 'utf8')));
    assert.equal(existsSync(settingsFile), false, 'nothing is written to ~/.claude');
    put(join(HOOK_HOME, 'hook.js'), '//');
    assert.equal((await status())[0].state, 'installed');
    const removal = await planRemove(['claude-user']);
    assert.deepEqual(
      removal.changes.map((c) => c.file),
      [join(dir, 'settings.json')],
    );

    process.env.CLAUDE_CONFIG_DIR = 'relative/dir';
    assert.equal(claudeFiles()[0], settingsFile);
    assert.equal((await status())[0].state, 'not installed');
  });

  test('planSharing keeps an existing .gitignore line set, and refuses a symlinked .gitignore (#4 AC8)', async () => {
    const root = repo({ 'README.md': 'x\n', '.gitignore': 'node_modules\n' });
    const info = (await repoInfo(root))!;
    const plan = await planSharing(NODE, info);
    const ignore = plan.changes.find((c) => c.file.endsWith('.gitignore'))!;
    assert.equal(ignore.after, 'node_modules\n/.agent-trace/\n');

    const root2 = repo();
    const target = join(tmp('victim'), 'ignore');
    put(target, 'x\n');
    symlinkSync(target, join(root2, '.gitignore'));
    const plan2 = await planSharing(NODE, (await repoInfo(root2))!);
    assert.ok(!plan2.changes.some((c) => c.file.endsWith('.gitignore')));
    assert.ok(plan2.manual.some((m) => m.startsWith('### .gitignore')));
  });

  test('an existing pre-commit hook script is not overwritten', async () => {
    const root = repo();
    put(join(root, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho mine\n');
    const plan = await planSharing(NODE, (await repoInfo(root))!);
    await apply(plan.changes);
    assert.ok(readFileSync(join(root, '.git', 'hooks', 'pre-commit'), 'utf8').startsWith('#!/bin/sh\necho mine\n'));
    assert.ok(!plan.changes.some((c) => c.file.endsWith('pre-commit') && c.before === undefined));
  });

  test('git older than 2.54: a new pre-commit script with a marked block; an existing hook setup gets manual steps instead (#4 AC8, AC9)', async () => {
    await withOldGit(async () => {
      const root = repo();
      const info = (await repoInfo(root))!;
      const plan = await planSharing(NODE, info);
      const script = plan.changes.find((c) => c.file.endsWith('pre-commit'))!;
      assert.equal(script.before, undefined);
      assert.equal(script.mode, 0o755);
      assert.equal(script.after, `#!/bin/sh\n# >>> whoprompted\n${hookLine(NODE, true)}\n# <<< whoprompted\n`);
      await apply(plan.changes);
      assert.equal(statSync(join(root, '.git', 'hooks', 'pre-commit')).mode & 0o777, 0o755);
      assert.deepEqual((await planSharing(NODE, info)).changes, []); // our block is there: nothing to add

      const other = repo();
      put(join(other, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho mine\n');
      const manual = await planSharing(NODE, (await repoInfo(other))!);
      assert.ok(!manual.changes.some((c) => c.file.endsWith('pre-commit')));
      assert.match(manual.manual.join('\n'), /older than 2\.54/);

      const hooksPath = repo();
      git(hooksPath, 'config', 'core.hooksPath', '.husky');
      const viaHusky = await planSharing(NODE, (await repoInfo(hooksPath))!);
      assert.ok(!viaHusky.changes.some((c) => c.file.endsWith('pre-commit')));
      assert.match(viaHusky.manual.join('\n'), /Git hook/);
    });
  });

  test('planSharing refuses an unsafe node path with manual steps (#4 AC8)', async () => {
    const root = repo();
    const plan = await planSharing('/bad/"node', (await repoInfo(root))!);
    assert.ok(plan.manual.some((m) => /Git hook/.test(m)));
    assert.ok(!plan.changes.some((c) => c.run || c.file.endsWith('pre-commit')));
  });

  test('windowsPlan writes nothing and lists manual steps (#4 AC3)', () => {
    const plan = windowsPlan('C:\\node\\node.exe', 'C:\\ext\\dist\\hook.js', 'user', { root: 'C:\\r', commonDir: 'C:\\r\\.git' });
    assert.deepEqual(plan.changes, []);
    assert.ok(plan.manual.join('\n').includes('"C:/node/node.exe" "C:/ext/dist/hook.js" share || true'));
  });

  // ---- writing: backups, drift, failures (#4 AC7, AC13) ----

  test('every changed file is backed up first (0600) and logged; a created file is logged with no copy (#4 AC7)', async () => {
    const f = join(HOME, 'cfg.json');
    put(f, 'original\n');
    const created = join(HOME, 'new.json');
    const r = await apply([
      { label: 'a', file: f, before: 'original\n', after: 'changed\n' },
      { label: 'b', file: created, before: undefined, after: 'new\n', mode: 0o600 },
    ]);
    assert.equal(readFileSync(f, 'utf8'), 'changed\n');
    assert.equal(r.backups.length, 1);
    assert.equal(readFileSync(r.backups[0], 'utf8'), 'original\n');
    assert.equal(statSync(r.backups[0]).mode & 0o777, 0o600);
    const index = readJson(join(BACKUPS, 'index.json'));
    assert.deepEqual(
      index.map((e: any) => [e.original, !!e.backup, e.created]),
      [
        [f, true, false],
        [created, false, true],
      ],
    );
    assert.equal(statSync(created).mode & 0o777, 0o600);
  });

  test('a file that changed since the preview is not written; one failure does not stop the others (#4 AC13)', async () => {
    const a = join(HOME, 'a');
    const b = join(HOME, 'b');
    put(a, 'edited by the user meanwhile');
    put(b, 'b0');
    const r = await applyChanges([
      { label: 'a', file: a, before: 'what the preview saw', after: 'x' },
      { label: 'b', file: b, before: 'b0', after: 'b1' },
    ]);
    assert.equal(r.failed.length, 1);
    assert.match(r.failed[0].error, /changed since the preview/);
    assert.equal(readFileSync(a, 'utf8'), 'edited by the user meanwhile');
    assert.equal(readFileSync(b, 'utf8'), 'b1');
    assert.equal(r.done.length, 1);
  });

  test('a corrupt or non-list backup index blocks the write rather than making an unlogged change', async () => {
    const f = join(HOME, 'cfg');
    put(f, 'v0');
    for (const bad of ['{broken', '{"a":1}']) {
      put(join(BACKUPS, 'index.json'), bad);
      const r = await applyChanges([{ label: 'x', file: f, before: 'v0', after: 'v1' }]);
      assert.equal(r.failed.length, 1, bad);
      assert.equal(readFileSync(f, 'utf8'), 'v0');
    }
    assert.deepEqual(readdirSync(BACKUPS), ['index.json']); // no orphan copy either
  });

  test('a failing custom write leaves the original file as it was', async () => {
    const f = join(HOME, 'cfg');
    put(f, 'v0');
    const r = await applyChanges([
      {
        label: 'x',
        file: f,
        before: 'v0',
        after: 'v1',
        run: async () => {
          throw new Error('boom');
        },
      },
    ]);
    assert.equal(r.failed[0].error, 'boom');
    assert.equal(readFileSync(f, 'utf8'), 'v0');
    assert.equal(existsSync(`${f}.tmp`), false);
  });

  test('backups of same-named files in one Apply do not collide (bug #25)', async () => {
    let failed = 0;
    for (let i = 0; i < 50; i++) {
      const a = join(tmp('a'), 'config');
      const b = join(tmp('b'), 'config');
      put(a, 'x');
      put(b, 'x');
      failed += (
        await applyChanges([
          { label: 'a', file: a, before: 'x', after: 'y' },
          { label: 'b', file: b, before: 'x', after: 'y' },
        ])
      ).failed.length;
    }
    assert.equal(failed, 0);
  });
});

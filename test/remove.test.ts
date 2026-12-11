import './setup';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, test, describe } from 'node:test';
import {
  applyChanges,
  BACKUPS,
  type Change,
  claudeHasHook,
  HOOK_HOME,
  hookLine,
  isGitConfig,
  kindOf,
  planClaude,
  planRemove,
  planRestore,
  planSharing,
  readIndex,
  removeChange,
  repoInfo,
  status,
  stripBlock,
  stripClaude,
} from '../src/extension/install';
import { find } from '../src/extension/node';
import { detect, mayRun } from '../src/extension/onboarding';
import { git, put, repo, resetHome, tmp } from './helpers';
import { HOME } from './setup';
import { reset, workspace, Uri } from './vscode-stub';

describe('remove, restore, status', () => {
  const NODE = process.execPath;
  const settings = join(HOME, '.claude', 'settings.json');
  const ours = (c = hookLine(NODE, false)) => ({ matcher: 'Edit|Write', hooks: [{ type: 'command', command: c }] });
  const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
  const apply = async (changes: (Change | undefined)[]) => {
    const r = await applyChanges(changes.filter((c): c is Change => !!c));
    assert.deepEqual(r.failed, []);
    return r;
  };

  beforeEach(() => {
    resetHome();
    reset();
  });

  // ---- strip rules (#13 AC5) ----

  test('stripClaude removes only our entry or our command, keeping every other key, hook and the indent (#13 AC5)', () => {
    const mixed = {
      matcher: 'Edit|Write',
      hooks: [
        { type: 'command', command: 'lint-me' },
        { type: 'command', command: hookLine(NODE, false) },
      ],
    };
    const text = JSON.stringify({ model: 'x', env: { A: '1' }, hooks: { PostToolUse: [mine, ours(), mixed], Stop: [mine] } }, null, '\t') + '\n';
    const out = JSON.parse(stripClaude(text)!);
    assert.deepEqual(out.hooks.PostToolUse, [mine, { matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'lint-me' }] }]);
    assert.deepEqual(out.hooks.Stop, [mine]);
    assert.equal(out.model, 'x');
    assert.deepEqual(out.env, { A: '1' });
    assert.ok(stripClaude(text)!.startsWith('{\n\t"model"'));
  });

  test('stripClaude drops empty containers, and ignores files without our hook, unparsable files and wrong shapes (#13 AC5)', () => {
    assert.equal(stripClaude(JSON.stringify({ hooks: { PostToolUse: [ours()] } })), '{}\n');
    assert.deepEqual(JSON.parse(stripClaude(JSON.stringify({ hooks: { PostToolUse: [ours()], Stop: [mine] } }))!), { hooks: { Stop: [mine] } });
    assert.equal(stripClaude(JSON.stringify({ hooks: { PostToolUse: [mine] } })), undefined);
    for (const bad of ['{nope', '[]', 'null', '{"hooks":{"PostToolUse":"x"}}', '']) assert.equal(stripClaude(bad), undefined, bad);
  });

  test("stripBlock removes only the marked block and keeps the user's other lines (#13 AC5)", () => {
    const text = '#!/bin/sh\nnpm run lint\n# >>> whoprompted\n' + hookLine(NODE, true) + '\n# <<< whoprompted\necho done\n';
    assert.equal(stripBlock(text), '#!/bin/sh\nnpm run lint\necho done\n');
    assert.equal(stripBlock('#!/bin/sh\necho hi\n'), undefined);
    assert.equal(stripBlock('# >>> whoprompted\nno end marker\n'), undefined);
    assert.equal(stripBlock('# <<< whoprompted\n# >>> whoprompted\n'), undefined); // end before begin
  });

  test('kindOf maps file names to what Remove does; isGitConfig', () => {
    assert.equal(kindOf('/x/settings.json'), 'claude');
    assert.equal(kindOf('/x/settings.local.json'), 'claude');
    assert.equal(kindOf('/x/hooks/pre-commit'), 'script');
    assert.equal(kindOf('/x/.git/config'), 'gitconfig');
    assert.equal(kindOf('/x/.gitignore'), undefined); // .gitignore, .gitattributes, info/exclude are never touched (#13 AC10)
    assert.equal(kindOf('/x/.gitattributes'), undefined);
    assert.equal(kindOf('/x/exclude'), undefined);
    assert.equal(isGitConfig('/x/.git/config'), true);
  });

  // ---- Remove (#13 AC4-AC7, AC10, AC11) ----

  async function onboard() {
    const root = repo();
    const info = (await repoInfo(root))!;
    const plans = [await planClaude(NODE, 'user'), await planSharing(NODE, info)];
    await apply(plans.flatMap((p) => p.changes));
    return { root, info };
  }

  test('Remove after onboarding takes out the hook lines, backs up first, keeps ignore lines, and setup works again (#13 AC4-AC7, AC10, AC11)', async () => {
    const { root, info } = await onboard();
    const ignoreBefore = readFileSync(join(root, '.gitignore'), 'utf8');
    const plan = await planRemove(['claude-user', 'git'], info);
    assert.deepEqual(plan.manual, []);
    assert.ok(plan.changes.length >= 2);
    const r = await apply(plan.changes);
    assert.ok(r.backups.length >= 1);
    assert.equal(claudeHasHook(existsSync(settings) ? readFileSync(settings, 'utf8') : ''), false);
    assert.equal(existsSync(settings), false, 'the settings file onboarding created is deleted when it ends up empty (#13 AC6)');
    assert.equal(readFileSync(join(root, '.gitignore'), 'utf8'), ignoreBefore); // #13 AC10
    assert.throws(() => git(root, 'config', '--local', '--get-regexp', 'hook\\.whoprompted')); // no key left (git exits 1)
    assert.equal(existsSync(join(root, '.git', 'hooks', 'pre-commit')), false);
    // setup works again as on first run (#13 AC11)
    const again = await planClaude(NODE, 'user');
    assert.equal(again.changes.length, 1);
  });

  test("a user's own settings file is kept after Remove even when it ends up empty; created ones are deleted (#13 AC6)", async () => {
    put(settings, '{}\n'); // the user's own file, empty
    await apply((await planClaude(NODE, 'user')).changes);
    assert.equal((await readIndex())[0].created, false);
    await apply([await removeChange(settings, 'claude')]);
    assert.equal(readFileSync(settings, 'utf8'), '{}\n');
  });

  test('"created by onboarding" is the oldest index record for the file, later backups do not change it (#13 AC6 / plan note 5)', async () => {
    await apply((await planClaude(NODE, 'user')).changes); // created: true
    put(settings, readFileSync(settings, 'utf8')); // still ours
    const c1 = await removeChange(settings, 'claude');
    assert.ok(c1?.run, 'deleted');
    // a later Remove backup (created: false) is added for the same file, then the file is re-added by the user and set up again
    await apply([c1]);
    assert.equal(existsSync(settings), false);
    const idx = await readIndex();
    assert.equal(idx[0].created, true);
    assert.equal(idx.at(-1)!.created, false);
    await apply((await planClaude(NODE, 'user')).changes);
    const c2 = await removeChange(settings, 'claude');
    assert.ok(c2?.run, 'still deleted: the oldest record says created');
  });

  test('a pre-commit script that is only our block is deleted when we created it; one with other commands keeps them (#13 AC6)', async () => {
    const root = repo();
    const info = (await repoInfo(root))!;
    const script = join(root, '.git', 'hooks', 'pre-commit');
    // the script form of sharing (used by gits older than 2.54): block only
    await apply([{ label: 'new', file: script, before: undefined, after: `#!/bin/sh\n# >>> whoprompted\n${hookLine(NODE, true)}\n# <<< whoprompted\n`, mode: 0o755 }]);
    const del = await removeChange(script, 'script');
    assert.ok(del?.run);
    await apply([del]);
    assert.equal(existsSync(script), false);

    put(script, `#!/bin/sh\nnpm test\n# >>> whoprompted\n${hookLine(NODE, true)}\n# <<< whoprompted\n`);
    const keep = await removeChange(script, 'script');
    assert.equal(keep?.run, undefined);
    await apply([keep]);
    assert.equal(readFileSync(script, 'utf8'), '#!/bin/sh\nnpm test\n');
    assert.ok(info);
  });

  test('Remove on a git config uses git to drop only [hook "whoprompted"] and keeps other sections (#13 AC5)', async () => {
    const cfg = join(tmp('cfg'), 'config');
    put(cfg, '[core]\n\tbare = false\n[hook "whoprompted"]\n\tcommand = "x"\n\tevent = pre-commit\n[hook "other"]\n\tcommand = y\n[user]\n\tname = me\n');
    await apply([await removeChange(cfg, 'gitconfig')]);
    const after = readFileSync(cfg, 'utf8');
    assert.ok(!after.includes('whoprompted'));
    for (const keep of ['bare = false', '[hook "other"]', 'command = y', 'name = me']) assert.ok(after.includes(keep), keep);
    assert.equal(await removeChange(cfg, 'gitconfig'), undefined); // nothing left to remove
    assert.equal(await removeChange(join(tmp('none'), 'missing'), 'claude'), undefined);
  });

  test('Remove with a repository settings file that is a symlink asks for a manual removal (#13 AC4, AC5)', async () => {
    const root = repo();
    const info = (await repoInfo(root))!;
    const target = join(tmp('victim'), 's.json');
    put(target, JSON.stringify({ hooks: { PostToolUse: [ours()] } }));
    mkdirSync(join(root, '.claude'));
    symlinkSync(target, join(root, '.claude', 'settings.local.json'));
    const plan = await planRemove(['claude-repo'], info);
    assert.deepEqual(plan.changes, []);
    assert.match(plan.manual[0], /by hand/);
    assert.ok(claudeHasHook(readFileSync(target, 'utf8')));
  });

  // ---- Restore (#13 AC8) ----

  test('Restore writes the backup back byte for byte; an onboarding-created file is deleted; no-op when identical (#13 AC8)', async () => {
    const original = '{\r\n  "weird":   "spacing", "keep": 1 }\r\n'; // not what JSON.stringify would produce
    put(settings, original);
    await apply((await planClaude(NODE, 'user')).changes);
    assert.notEqual(readFileSync(settings, 'utf8'), original);
    const [entry] = await readIndex();
    const restore = (await planRestore(entry))!;
    await apply([restore]);
    assert.equal(readFileSync(settings, 'utf8'), original);
    assert.equal(await planRestore(entry), undefined);

    const created = join(HOME, 'made.json');
    await apply([{ label: 'c', file: created, before: undefined, after: '{}\n' }]);
    const idx = await readIndex();
    const del = (await planRestore(idx.at(-1)!))!;
    await apply([del]);
    assert.equal(existsSync(created), false);
    assert.equal(await planRestore(idx.at(-1)!), undefined);
  });

  test('Restore refuses a file that is, or sits under, a symlink; a pre-commit restore is executable (#13 AC8)', async () => {
    const real = tmp('real');
    put(join(real, 'f.json'), 'x');
    symlinkSync(real, join(HOME, 'link'));
    await assert.rejects(planRestore({ original: join(HOME, 'link', 'f.json'), time: 't', created: true }), /symlink/);

    const script = join(HOME, 'hooks', 'pre-commit'); // deleted since: restoring it creates it, executable
    const bak = join(tmp('bak'), 'b');
    put(bak, '#!/bin/sh\nold\n');
    const c = (await planRestore({ original: script, backup: bak, time: 't', created: false }))!;
    await apply([c]);
    assert.equal(readFileSync(script, 'utf8'), '#!/bin/sh\nold\n');
    assert.equal(statSync(script).mode & 0o777, 0o755);
  });

  test('a symlink swapped in between the preview and Apply is refused for restore (noLinks) (#13 AC8)', async () => {
    const target = join(HOME, 'cfg');
    put(target, 'now');
    const c: Change = { label: 'r', file: target, before: 'now', after: 'then', noLinks: true };
    const real = tmp('real');
    put(join(real, 'cfg'), 'now');
    symlinkSync(real, join(HOME, 'sub'));
    const via: Change = { ...c, file: join(HOME, 'sub', 'cfg') };
    const r = await applyChanges([via]);
    assert.equal(r.failed.length, 1);
    assert.equal(readFileSync(join(real, 'cfg'), 'utf8'), 'now');
    // known gap, not tested: the check and the rename are not atomic (no O_NOFOLLOW), so a swap in that window is not caught.
  });

  // ---- Status (#13 AC1, AC2) ----

  const fakeNode = (version: string) => {
    const p = join(tmp('node'), 'node');
    writeFileSync(p, `#!/bin/sh\necho ${version}\n`);
    chmodSync(p, 0o755);
    return p;
  };
  async function installedWith(node: string) {
    put(join(HOOK_HOME, 'hook.js'), '//');
    put(settings, JSON.stringify({ hooks: { PostToolUse: [ours(hookLine(node, false))] } }));
  }

  test('status: not installed, installed, and broken with the reason in plain words (#13 AC1, AC2)', async () => {
    assert.deepEqual(
      (await status()).map((s) => [s.id, s.state]),
      [['claude-user', 'not installed']],
    );

    await installedWith(NODE);
    let [s] = await status();
    assert.deepEqual([s.state, s.detail], ['installed', 'hook script']);

    await installedWith(join(tmp('gone'), 'node'));
    [s] = await status();
    assert.equal(s.state, 'broken');
    assert.match(s.detail, /the Node\.js it points to \(.*\) is gone/);

    await installedWith(NODE);
    (await import('node:fs')).rmSync(join(HOOK_HOME, 'hook.js'));
    [s] = await status();
    assert.equal(s.state, 'broken');
    assert.match(s.detail, /hook\.js is missing \(open the editor again to restore it\)/);
  });

  test('status runs the Node path from a hook command only when mayRun allows it (#13 AC2)', async () => {
    const old = fakeNode('v16.20.0');
    await installedWith(old);
    assert.equal((await status())[0].state, 'installed'); // default: nothing is run, so the old version is not detected
    const asked: string[] = [];
    const [s] = await status(undefined, (p) => (asked.push(p), true));
    assert.deepEqual(asked, [old]);
    assert.equal(s.state, 'broken');
    assert.match(s.detail, /is below 18/);
    await installedWith(fakeNode('v20.1.0'));
    assert.equal((await status(undefined, () => true))[0].state, 'installed');
    await installedWith(fakeNode('garbage'));
    assert.equal((await status(undefined, () => true))[0].state, 'broken');
  });

  test('status for a repository covers the repo settings and the git sharing hook, in config or script form (#13 AC1)', async () => {
    // the two forms are written by hand, so the test does not depend on the git version
    const root = repo();
    const info = (await repoInfo(root))!;
    await apply((await planClaude(NODE, 'user')).changes);
    put(join(HOOK_HOME, 'hook.js'), '//');
    git(root, 'config', '--local', 'hook.whoprompted.command', hookLine(NODE, true));
    git(root, 'config', '--local', 'hook.whoprompted.event', 'pre-commit');
    let list = await status(info);
    assert.deepEqual(
      list.map((s) => [s.id, s.state]),
      [
        ['claude-user', 'installed'],
        ['claude-repo', 'not installed'],
        ['git', 'installed'],
      ],
    );
    assert.equal(list[2].detail, 'git config hook');

    // script form
    git(root, 'config', '--local', '--remove-section', 'hook.whoprompted');
    const script = join(root, '.git', 'hooks', 'pre-commit');
    put(script, `#!/bin/sh\n# >>> whoprompted\n${hookLine(NODE, true)}\n# <<< whoprompted\n`);
    list = await status(info);
    assert.deepEqual([list[2].state, list[2].detail], ['installed', 'hook script']);
    put(script, `#!/bin/sh\necho ${hookLine(NODE, true)}\n`); // our text but not our marked block
    assert.equal((await status(info))[2].state, 'not installed');
  });

  test('Claude Code is detected from the config folder: CLAUDE_CONFIG_DIR when absolute, else ~/.claude (#49)', () => {
    const detected = () => detect().some((a) => a.name === 'Claude Code');
    // Not vacuous only where no real `claude` is on PATH or in a fixed search folder (as in CI).
    const strict = !find('claude');
    try {
      assert.equal(detected() && strict, false);
      mkdirSync(join(HOME, '.claude'));
      assert.equal(detected(), true);
      rmSync(join(HOME, '.claude'), { recursive: true });
      process.env.CLAUDE_CONFIG_DIR = join(HOME, 'moved');
      assert.equal(detected() && strict, false, 'a missing config folder is not detected');
      mkdirSync(join(HOME, 'moved'));
      assert.equal(detected(), true);
      process.env.CLAUDE_CONFIG_DIR = 'relative';
      assert.equal(detected() && strict, false, 'a relative value falls back to ~/.claude');
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR;
    }
  });

  // ---- mayRun (#13 AC2) ----

  test('mayRun: only in a trusted workspace, for an absolute path outside every workspace folder and the repository (real paths) (#13 AC2)', () => {
    const ws = tmp('ws');
    const rep = tmp('repo');
    const elsewhere = tmp('elsewhere');
    const nodeOutside = join(elsewhere, 'node');
    put(nodeOutside, '');
    workspace.workspaceFolders = [{ uri: Uri.file(ws) }];
    const may = mayRun({ root: rep, commonDir: join(rep, '.git') });
    assert.equal(may(nodeOutside), true);
    assert.equal(may('node'), false); // relative
    assert.equal(may(join(ws, 'bin', 'node')), false); // inside a workspace folder
    assert.equal(may(join(rep, 'node')), false); // inside the repository
    assert.equal(may(join(ws, '..x', 'node')), false); // a folder named "..x" inside the workspace is still inside it
    // a symlink inside the workspace that points outside: judged by where it really leads
    put(join(elsewhere, 'real-node'), '');
    symlinkSync(join(elsewhere, 'real-node'), join(ws, 'looks-inside'));
    assert.equal(may(join(ws, 'looks-inside')), true);
    // and one outside that leads into the repository
    put(join(rep, 'trap'), '');
    symlinkSync(join(rep, 'trap'), join(elsewhere, 'looks-outside'));
    assert.equal(may(join(elsewhere, 'looks-outside')), false);
    workspace.isTrusted = false; // Restricted Mode: never
    assert.equal(may(nodeOutside), false);
    workspace.isTrusted = true;
    assert.equal(mayRun(undefined)(nodeOutside), true); // no repo, no workspace folders: only trust and absoluteness apply
  });

  test('the backup index only lists entries with an original path; Restore sees them newest first by the caller', async () => {
    put(join(BACKUPS, 'index.json'), JSON.stringify([{ original: '/a', time: 't', created: true }, { nope: 1 }, null, 'x']));
    assert.deepEqual(
      (await readIndex()).map((e) => e.original),
      ['/a'],
    );
    put(join(BACKUPS, 'index.json'), '{broken');
    assert.deepEqual(await readIndex(), []);
  });
});

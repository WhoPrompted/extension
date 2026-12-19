// 1.2: the git config previews match what git writes and leaves (#83 and #142, ADR 0036), and the pre-commit repair and Remove's pre-commit step
// refuse a hook file behind a symlink (#72). Plain Node against temp repositories; the diff a person approves is the change's `after`, so the checks
// compare the file's bytes after Apply with it, never the values git reads back.
import './setup';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { applyChanges, HOOK_HOME, hookLine, planRemove, planRemoveRecorded, planSharing, repoInfo, type Change, type Plan, type Repo } from '../src/extension/install';
import { HOME } from './setup';
import { git, put, repo, resetHome, tmp, tryGit, withOldGit } from './helpers';

const NODE = process.execPath;
const gitMinor = Number(/(\d+)\.(\d+)/.exec(execFileSync('git', ['--version'], { encoding: 'utf8' }))![2]);
const config = { skip: gitMinor < 54 ? 'git older than 2.54 has no config hook' : undefined };
const info = async (root: string): Promise<Repo> => (await repoInfo(root))!;
const cfgFile = (root: string) => join(root, '.git', 'config');
const bytes = (f: string) => readFileSync(f);
const cfgChange = (plan: Plan, root: string) => plan.changes.find((c) => c.file === cfgFile(root));
const apply = async (changes: Change[]) => {
  const r = await applyChanges(changes);
  assert.deepEqual(r.failed, []);
};
const noCopies = () => assert.deepEqual(existsSync(HOOK_HOME) ? readdirSync(HOOK_HOME).filter((n) => n.startsWith('preview-')) : [], [], 'no copy of a git config is left behind');
const noFinalNewline = (root: string) => writeFileSync(cfgFile(root), readFileSync(cfgFile(root), 'utf8').replace(/\n+$/, ''));
/** A fake node that exists, then is gone: its path is in the hook command, and is no longer executable. */
const goneNode = (dir = 'gone') => join(tmp(dir), 'node');

describe('git config preview on setup is what git writes (#83)', config, () => {
  beforeEach(resetHome);

  const nodes: [string, string][] = [
    ['a plain path', NODE],
    ['a space', join(tmp('has space'), 'node')],
    ['a tab', join(tmp('has\ttab'), 'node')],
    ['a # (git would start a comment)', join(tmp('has#hash'), 'node')],
    ['a ; (git reads it as a comment start too)', join(tmp('has;semi'), 'node')],
  ];
  for (const [what, node] of nodes) {
    test(`new setup, ${what}: after Apply the config is byte for byte the right side of the diff; git reads back the exact command and event (#83 H1, AC1, AC3, AC4)`, async () => {
      for (const variant of ['as git made it', 'no final newline']) {
        const root = repo();
        if (variant === 'no final newline') noFinalNewline(root);
        const plan = await planSharing(node, await info(root));
        assert.deepEqual(plan.manual, []);
        const c = cfgChange(plan, root)!;
        await apply(plan.changes);
        assert.equal(bytes(cfgFile(root)).toString('utf8'), c.after, variant);
        assert.ok(bytes(cfgFile(root)).equals(Buffer.from(c.after)), variant);
        assert.equal(git(root, 'config', '--local', '--get', 'hook.whoprompted.command'), hookLine(node, true));
        assert.equal(git(root, 'config', '--local', '--get', 'hook.whoprompted.event'), 'pre-commit');
        noCopies();
      }
    });
  }

  test('the preview never shows a command wrapped in quotes when git writes none (a plain path)', async () => {
    const root = repo();
    const c = cfgChange(await planSharing(NODE, await info(root)), root)!;
    assert.match(c.after, /\n\tcommand = \[ -f /);
  });

  test('replacing a command whose Node is gone: byte for byte the diff, and the command line is the only line that differs; the section as an earlier version wrote it (#83 AC2, #47)', async () => {
    const gone = goneNode();
    for (const variant of ['as git wrote it', 'as 1.1 wrote it (quoted)', 'no final newline']) {
      const root = repo();
      if (variant === 'as 1.1 wrote it (quoted)') {
        const quoted = '"' + hookLine(gone, true).replace(/[\\"]/g, '\\$&') + '"';
        writeFileSync(cfgFile(root), readFileSync(cfgFile(root), 'utf8') + `[hook "whoprompted"]\n\tcommand = ${quoted}\n\tevent = pre-commit\n`);
      } else {
        git(root, 'config', '--local', 'hook.whoprompted.command', hookLine(gone, true));
        git(root, 'config', '--local', 'hook.whoprompted.event', 'pre-commit');
        if (variant === 'no final newline') noFinalNewline(root);
      }
      const before = readFileSync(cfgFile(root), 'utf8');
      const plan = await planSharing(NODE, await info(root));
      const c = cfgChange(plan, root)!;
      assert.equal(c.before, before);
      await apply(plan.changes);
      assert.ok(bytes(cfgFile(root)).equals(Buffer.from(c.after)), variant);
      assert.equal(git(root, 'config', '--local', '--get', 'hook.whoprompted.command'), hookLine(NODE, true));
      if (variant !== 'no final newline') {
        const was = before.split('\n');
        const now = c.after.split('\n');
        assert.equal(now.length, was.length, variant);
        const diff = now.flatMap((l, i) => (l === was[i] ? [] : [l]));
        assert.equal(diff.length, 1, `${variant}: the command line is the only line that differs`);
        assert.ok(diff[0].startsWith('\tcommand = ') && diff[0].includes(NODE) && !diff[0].includes(gone), variant);
      }
      noCopies();
    }
  });

  test('a clone set up by an earlier version whose Node still exists is offered no change; its config is not rewritten (#83 AC5)', async () => {
    const root = repo();
    const quoted = '"' + hookLine(NODE, true).replace(/[\\"]/g, '\\$&') + '"';
    writeFileSync(cfgFile(root), readFileSync(cfgFile(root), 'utf8') + `[hook "whoprompted"]\n\tcommand = ${quoted}\n\tevent = pre-commit\n`);
    const before = bytes(cfgFile(root));
    const plan = await planSharing(NODE, await info(root));
    assert.equal(cfgChange(plan, root), undefined);
    await apply(plan.changes);
    assert.ok(bytes(cfgFile(root)).equals(before));
  });

  test('git refuses the copy (the command is set twice, exit 5): no git config change is offered, the manual step says why, nothing is written (#83 AC8)', async () => {
    const root = repo();
    const gone = goneNode();
    git(root, 'config', '--local', '--add', 'hook.whoprompted.command', hookLine(gone, true));
    git(root, 'config', '--local', '--add', 'hook.whoprompted.command', hookLine(gone, true));
    const before = bytes(cfgFile(root));
    const plan = await planSharing(NODE, await info(root));
    assert.equal(cfgChange(plan, root), undefined);
    assert.match(plan.manual.join('\n'), /git could not change a copy of the git config \(hook\.whoprompted\.command\)/);
    assert.match(plan.manual.join('\n'), /Add this line to your pre-commit hook/);
    await apply(plan.changes);
    assert.ok(bytes(cfgFile(root)).equals(before));
    noCopies();
  });

  test('a config that is not UTF-8: git writes it, the bytes outside our section are untouched, and a change after the preview is refused (#58 AC8, #83)', async () => {
    const root = repo();
    const latin = Buffer.concat([readFileSync(cfgFile(root)), Buffer.from('[user]\n\tname = Ren\xe9\n', 'latin1')]);
    writeFileSync(cfgFile(root), latin);
    const plan = await planSharing(NODE, await info(root));
    const c = cfgChange(plan, root)!;
    assert.ok(c, 'setup still works');
    // a different byte after the preview, even one that reads as the same text, stops the write
    writeFileSync(cfgFile(root), Buffer.concat([latin, Buffer.from('\n')]));
    const r = await applyChanges([c]);
    assert.match(r.failed[0].error, /changed since the preview/);
    writeFileSync(cfgFile(root), latin);
    await apply(plan.changes);
    const after = bytes(cfgFile(root));
    assert.ok(after.subarray(0, latin.length).equals(latin), 'every existing byte stays');
    assert.equal(git(root, 'config', '--local', '--get', 'hook.whoprompted.event'), 'pre-commit');
  });
});

describe('git config preview on Remove is what git leaves (#142)', config, () => {
  beforeEach(resetHome);
  const SECTION = (n = NODE) => `[hook "whoprompted"]\n\tcommand = ${hookLine(n, true)}\n\tevent = pre-commit\n`;
  /** A clone whose .git/config is the default text followed by `tail`. */
  const cloneWith = (tail: string) => {
    const root = repo();
    writeFileSync(cfgFile(root), readFileSync(cfgFile(root), 'utf8') + tail);
    return root;
  };
  const cases: [string, (root: string) => void][] = [
    ['our section is last, as setup writes it, final newline included (AC1)', () => {}],
    ['another section follows ours (AC2)', (r) => writeFileSync(cfgFile(r), readFileSync(cfgFile(r), 'utf8') + '[user]\n\tname = Someone\n')],
    [
      'blank and comment lines sit between ours and the next section (AC2)',
      (r) => {
        const t = readFileSync(cfgFile(r), 'utf8').replace(/(event = pre-commit\n)/, '$1\n# a comment\n\n') + '[user]\n\tname = Someone\n';
        writeFileSync(cfgFile(r), t);
      },
    ],
    ['the config has no final newline (AC2)', noFinalNewline],
    ['our section appears twice (AC2)', (r) => writeFileSync(cfgFile(r), readFileSync(cfgFile(r), 'utf8') + `[core]\n\tbare = false\n${SECTION()}`)],
    ['our section appears twice, the second as [hook.whoprompted] (AC2)', (r) => writeFileSync(cfgFile(r), readFileSync(cfgFile(r), 'utf8') + '[hook.whoprompted]\n\tevent = pre-commit\n')],
    ['the second copy is last and has no final newline (AC2)', (r) => (writeFileSync(cfgFile(r), readFileSync(cfgFile(r), 'utf8') + `${SECTION()}`), noFinalNewline(r))],
  ];
  for (const [what, mutate] of cases) {
    test(`Remove: ${what}: after Apply the config is byte for byte the right side of the diff (H1)`, async () => {
      const root = cloneWith(SECTION());
      mutate(root);
      const others = tryGit(root, 'config', '--local', '--list')
        .split('\n')
        .filter((l) => !l.startsWith('hook.whoprompted'));
      const plan = await planRemove(['git'], await info(root));
      const c = cfgChange(plan, root)!;
      assert.ok(c, 'a change is offered');
      assert.deepEqual(plan.manual, []);
      await apply(plan.changes);
      assert.ok(bytes(cfgFile(root)).equals(Buffer.from(c.after)), 'bytes equal the preview');
      assert.equal(bytes(cfgFile(root)).toString('utf8'), c.after);
      assert.deepEqual(tryGit(root, 'config', '--local', '--list').split('\n'), others, 'every other setting reads back as before (AC4)');
      assert.equal(tryGit(root, 'config', '--local', '--get-all', 'hook.whoprompted.command'), '', 'every copy is gone');
      noCopies();
    });
  }

  test('a config Remove offers nothing for today still gets nothing (AC4)', async () => {
    const root = repo();
    const before = bytes(cfgFile(root));
    const plan = await planRemove(['git'], await info(root));
    assert.equal(cfgChange(plan, root), undefined);
    assert.ok(bytes(cfgFile(root)).equals(before));
    const withComment = cloneWith('[hook "whoprompted"] # not our exact header\n\tcommand = x\n');
    assert.equal(cfgChange(await planRemove(['git'], await info(withComment)), withComment), undefined, 'the exact header only');
  });

  test('Remove all data and the uninstall clean-up: every recorded clone is exact too; the uninstall makes no copy at all (AC3, AC6, AC7)', async () => {
    const roots = [cloneWith(SECTION()), cloneWith(SECTION() + '[user]\n\tname = x\n')];
    const { BACKUPS } = await import('../src/extension/install');
    mkdirSync(BACKUPS, { recursive: true });
    writeFileSync(join(BACKUPS, 'index.json'), JSON.stringify(roots.map((r) => ({ original: cfgFile(r), created: false, time: 't' }))));
    const shown = await planRemoveRecorded();
    assert.deepEqual(shown.skipped, []);
    assert.deepEqual(
      shown.changes.map((c) => c.file),
      roots.map(cfgFile).sort(),
      'sorted by file path (#123 AC4)',
    );
    noCopies();
    const quiet = await planRemoveRecorded(false);
    noCopies();
    assert.equal(quiet.changes.length, 2);
    const untouched = roots.map((r) => bytes(cfgFile(r)));
    // the uninstall runs git on the file directly and still removes our section from every clone
    await apply(quiet.changes);
    for (const r of roots) assert.equal(tryGit(r, 'config', '--local', '--get-all', 'hook.whoprompted.command'), '');
    assert.ok(untouched.every((b, i) => !b.equals(bytes(cfgFile(roots[i])))));
    noCopies();
    // and Remove all data's previews were exact
    for (const c of shown.changes) assert.ok(!c.after.includes('whoprompted'), c.file);
  });

  test('git reports an error while the diff is worked out: no change offered, a manual step says why, the other files still go; Remove all data names the file (AC5)', async () => {
    const bad = cloneWith(SECTION());
    const before = bytes(cfgFile(bad));
    const clone = await info(bad);
    const settings = join(HOME, '.claude', 'settings.json');
    put(settings, JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: hookLine(NODE, false) }] }] } }));
    // git runs on the copy with the home folder as its working folder: a broken git setup there fails the copy, not the clone's own git
    git(HOME, 'init', '-q');
    writeFileSync(join(HOME, '.git', 'config'), '[alias]\n\tx = "unterminated\n');
    const plan = await planRemove(['git', 'claude-user'], clone);
    assert.equal(cfgChange(plan, bad), undefined);
    assert.match(plan.manual.join('\n'), /Not changed automatically \(git could not change a copy of the git config/);
    assert.ok(
      plan.changes.some((c) => c.file === settings),
      'the other files in the same action are still handled',
    );
    const { BACKUPS } = await import('../src/extension/install');
    mkdirSync(BACKUPS, { recursive: true });
    writeFileSync(join(BACKUPS, 'index.json'), JSON.stringify([cfgFile(bad), settings].map((original) => ({ original, created: false, time: 't' }))));
    const all = await planRemoveRecorded();
    assert.deepEqual(
      all.changes.map((c) => c.file),
      [settings],
    );
    assert.equal(all.skipped.length, 1);
    assert.equal(all.skipped[0].file, cfgFile(bad));
    assert.match(all.skipped[0].why, /git could not change a copy of the git config.*remove the \[hook "whoprompted"\] section by hand/);
    assert.ok(bytes(cfgFile(bad)).equals(before), 'nothing is written to the file');
    noCopies();
  });
});

describe('the pre-commit repair and Remove refuse a hook file behind a symlink (#72)', () => {
  beforeEach(resetHome);
  const hookPath = (root: string) => join(root, '.git', 'hooks', 'pre-commit');
  /** An old-git clone (script form) whose pre-commit holds a block with a Node that is gone. */
  const scripted = (file: (root: string) => string, body: string) => {
    const root = repo();
    put(file(root), body);
    chmodSync(file(root), 0o755);
    return root;
  };
  const sharePlan = (root: string) => withOldGit(async () => planSharing(NODE, await info(root)));

  const BLOCK_CHECK = async () => {
    // the real markers are the ones install.ts writes: read them from a fresh setup so the fixtures never drift
    const fresh = repo();
    await withOldGit(async () => apply((await planSharing(NODE, await info(fresh))).changes));
    return readFileSync(hookPath(fresh), 'utf8');
  };

  test('the ordinary hook file with a gone Node.js is repaired as before: same preview, only the command line changes, a backup is kept (AC4)', async () => {
    const fresh = await BLOCK_CHECK();
    const gone = goneNode();
    const body = fresh.replace(hookLine(NODE, true), hookLine(gone, true));
    assert.notEqual(body, fresh);
    const root = scripted(hookPath, body);
    const plan = await sharePlan(root);
    const c = plan.changes.find((x) => x.file === hookPath(root))!;
    assert.ok(c, 'the repair is offered');
    assert.equal(c.after, body.replace(hookLine(gone, true), hookLine(NODE, true)));
    await apply([c]);
    assert.equal(readFileSync(hookPath(root), 'utf8'), c.after);
  });

  test('(a) core.hooksPath inside the working tree, pre-commit a symlink to an outside file with a gone-Node block: no change offered, manual step, the target is unchanged (H1 a, AC1)', async () => {
    const fresh = await BLOCK_CHECK();
    const body = fresh.replace(hookLine(NODE, true), hookLine(goneNode(), true));
    const root = repo();
    const outside = join(tmp('outside'), 'pre-commit');
    put(outside, body);
    mkdirSync(join(root, 'hooks'));
    symlinkSync(outside, join(root, 'hooks', 'pre-commit'));
    git(root, 'config', 'core.hooksPath', 'hooks');
    const before = bytes(outside);
    const plan = await sharePlan(root);
    assert.equal(plan.changes.filter((c) => c.file.endsWith('pre-commit')).length, 0);
    assert.match(plan.manual.join('\n'), /Git hook \(this clone\)[\s\S]*Not changed automatically \(it, or a folder above it, is a symlink or leads outside the repository\)/);
    assert.ok(plan.manual.join('\n').includes(hookLine(NODE, true)), 'the command line for the current Node.js');
    await apply(plan.changes);
    assert.ok(bytes(outside).equals(before), 'the target is unchanged');
  });

  test('(b) the folder core.hooksPath names is a committed link to an outside folder: no change offered, the target is unchanged (H1 b, AC1)', async () => {
    const fresh = await BLOCK_CHECK();
    const body = fresh.replace(hookLine(NODE, true), hookLine(goneNode(), true));
    const root = repo();
    const outsideDir = tmp('outside-hooks');
    put(join(outsideDir, 'pre-commit'), body);
    chmodSync(join(outsideDir, 'pre-commit'), 0o755);
    symlinkSync(outsideDir, join(root, 'hooks'));
    git(root, 'add', 'hooks');
    git(root, 'commit', '-q', '-m', 'ships a link');
    git(root, 'config', 'core.hooksPath', 'hooks');
    const before = bytes(join(outsideDir, 'pre-commit'));
    const plan = await sharePlan(root);
    assert.equal(plan.changes.filter((c) => c.file.endsWith('pre-commit')).length, 0);
    assert.match(plan.manual.join('\n'), /is a symlink or leads outside the repository/);
    await apply(plan.changes);
    assert.ok(bytes(join(outsideDir, 'pre-commit')).equals(before));
  });

  test("the clone's own pre-commit being a symlink (to a file in or outside the repository): refused (AC1)", async () => {
    const fresh = await BLOCK_CHECK();
    const body = fresh.replace(hookLine(NODE, true), hookLine(goneNode(), true));
    const root = repo();
    const target = join(tmp('target'), 'real-hook');
    put(target, body);
    chmodSync(target, 0o755);
    mkdirSync(join(root, '.git', 'hooks'), { recursive: true });
    symlinkSync(target, hookPath(root));
    const before = bytes(target);
    const plan = await sharePlan(root);
    assert.equal(plan.changes.filter((c) => c.file.endsWith('pre-commit')).length, 0);
    assert.match(plan.manual.join('\n'), /symlink/);
    assert.ok(bytes(target).equals(before));
  });

  test('a hook file that lies inside the repository but resolves outside it (a hooks folder inside the tree linked outside, with an ordinary pre-commit inside): refused (AC2)', async () => {
    const fresh = await BLOCK_CHECK();
    const body = fresh.replace(hookLine(NODE, true), hookLine(goneNode(), true));
    const root = repo();
    const outsideDir = tmp('outside-dir');
    put(join(outsideDir, 'pre-commit'), body);
    mkdirSync(join(root, 'tools'));
    symlinkSync(outsideDir, join(root, 'tools', 'hooks'));
    git(root, 'config', 'core.hooksPath', 'tools/hooks');
    const before = bytes(join(outsideDir, 'pre-commit'));
    const plan = await sharePlan(root);
    assert.equal(plan.changes.filter((c) => c.file.endsWith('pre-commit')).length, 0);
    assert.ok(bytes(join(outsideDir, 'pre-commit')).equals(before));
  });

  test('an ordinary hook in a core.hooksPath folder inside, and one outside, the repository are still repaired (AC4)', async () => {
    const fresh = await BLOCK_CHECK();
    const body = fresh.replace(hookLine(NODE, true), hookLine(goneNode(), true));
    for (const place of ['inside', 'outside']) {
      const root = repo();
      const dir = place === 'inside' ? join(root, 'githooks') : tmp('shared-hooks');
      put(join(dir, 'pre-commit'), body);
      chmodSync(join(dir, 'pre-commit'), 0o755);
      git(root, 'config', 'core.hooksPath', dir);
      const plan = await sharePlan(root);
      const c = plan.changes.find((x) => x.file.endsWith('pre-commit'));
      assert.ok(c, place);
      await apply([c!]);
      assert.ok(readFileSync(join(dir, 'pre-commit'), 'utf8').includes(hookLine(NODE, true)), place);
    }
  });

  test('(c) a linked worktree with no core.hooksPath: the shared hook in the main clone still gets the repair (H1 c, AC4)', async () => {
    const fresh = await BLOCK_CHECK();
    const body = fresh.replace(hookLine(NODE, true), hookLine(goneNode(), true));
    const main = scripted(hookPath, body);
    const wt = join(tmp('wt'), 'linked');
    git(main, 'worktree', 'add', '-q', '-b', 'side', wt);
    const plan = await sharePlan(wt);
    const c = plan.changes.find((x) => x.file.endsWith('pre-commit'));
    assert.ok(c, 'the repair is offered');
    assert.equal(c!.file, hookPath(main), "the main clone's own hooks folder");
    assert.deepEqual(plan.manual, []);
    await apply([c!]);
    assert.ok(readFileSync(hookPath(main), 'utf8').includes(hookLine(NODE, true)));
  });

  test('the symlink appears after the preview and before Apply: that change is refused, nothing is written to the target, the other changes still go (AC3)', async () => {
    const fresh = await BLOCK_CHECK();
    const body = fresh.replace(hookLine(NODE, true), hookLine(goneNode(), true));
    const root = scripted(hookPath, body);
    const plan = await sharePlan(root);
    const repair = plan.changes.find((x) => x.file === hookPath(root))!;
    const other = join(root, 'other-approved-file');
    const target = join(tmp('swap'), 'victim');
    put(target, body);
    rmSync(hookPath(root));
    symlinkSync(target, hookPath(root));
    const before = bytes(target);
    const r = await applyChanges([repair, { label: 'x', file: other, before: undefined, after: 'ok\n' }]);
    assert.equal(r.failed.length, 1);
    assert.match(r.failed[0].error, /symlink/);
    assert.ok(bytes(target).equals(before));
    assert.equal(readFileSync(other, 'utf8'), 'ok\n');
    // a folder above it that becomes a link counts too
    const root2 = scripted(hookPath, body);
    const repair2 = (await sharePlan(root2)).changes.find((x) => x.file === hookPath(root2))!;
    const real = tmp('hooks-real');
    put(join(real, 'pre-commit'), body);
    rmSync(join(root2, '.git', 'hooks'), { recursive: true, force: true });
    symlinkSync(real, join(root2, '.git', 'hooks'));
    const r2 = await applyChanges([repair2]);
    assert.equal(r2.failed.length, 1);
    assert.equal(readFileSync(join(real, 'pre-commit'), 'utf8'), body);
  });

  test('Remove: pre-commit a symlink to an outside file with a WhoPrompted block (core.hooksPath inside the clone): no change, the manual step, target unchanged (H1 d, AC6)', async () => {
    const fresh = await BLOCK_CHECK();
    const root = repo();
    const outside = join(tmp('outside'), 'pre-commit');
    put(outside, fresh);
    mkdirSync(join(root, 'hooks'));
    symlinkSync(outside, join(root, 'hooks', 'pre-commit'));
    git(root, 'config', 'core.hooksPath', 'hooks');
    const before = bytes(outside);
    const plan = await planRemove(['git'], await info(root));
    assert.equal(plan.changes.filter((c) => c.file.endsWith('pre-commit')).length, 0);
    assert.match(plan.manual.join('\n'), /Not changed automatically \(it, or a folder above it, is a symlink or leads outside the repository\)\. Remove the WhoPrompted block by hand\./);
    await apply(plan.changes);
    assert.ok(bytes(outside).equals(before));
  });

  test('Remove: a committed link as the hooks folder, and an ordinary hook file (block taken out as today, checked again at Apply) (AC6)', async () => {
    const fresh = await BLOCK_CHECK();
    // a hooks folder that is a link the repository commits
    const root = repo();
    const outsideDir = tmp('outside-hooks');
    put(join(outsideDir, 'pre-commit'), fresh);
    symlinkSync(outsideDir, join(root, 'hooks'));
    git(root, 'config', 'core.hooksPath', 'hooks');
    const plan = await planRemove(['git'], await info(root));
    assert.equal(plan.changes.filter((c) => c.file.endsWith('pre-commit')).length, 0);
    assert.match(plan.manual.join('\n'), /Remove the WhoPrompted block by hand/);
    assert.equal(readFileSync(join(outsideDir, 'pre-commit'), 'utf8'), fresh);
    // an ordinary file
    const plain = scripted(hookPath, fresh);
    const p = await planRemove(['git'], await info(plain));
    const c = p.changes.find((x) => x.file === hookPath(plain))!;
    assert.ok(c);
    assert.ok(!c.after.includes('WhoPrompted'), 'the block is gone from the preview');
    // swapped for a link after the preview: refused at Apply
    const target = join(tmp('swap'), 'victim');
    put(target, fresh);
    rmSync(hookPath(plain));
    symlinkSync(target, hookPath(plain));
    const r = await applyChanges([c]);
    assert.equal(r.failed.length, 1);
    assert.equal(readFileSync(target, 'utf8'), fresh);
  });
});

// #58: a file that is not UTF-8 text is never rewritten by setup, Remove, Remove all data or uninstall, and Restore writes the backup's exact bytes.
// Plain Node against a temp HOME and temp repositories; every fixture holds real bytes (Latin-1, UTF-16 with and without a byte order mark).
import './setup';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { applyChanges, BACKUPS, hookLine, planClaude, planRemove, planRemoveRecorded, planRestore, planSharing, repoInfo, type BackupEntry, type Change } from '../src/extension/install';
import { git, repo, resetHome, tmp, withOldGit } from './helpers';
import { HOME } from './setup';

const NODE = process.execPath;
const LATIN1 = Buffer.from('# caf\xe9 \xe0 la carte\nnode_modules/\n', 'latin1');
const utf16 = (s: string, bom = true) => Buffer.concat([bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0), Buffer.from(s, 'utf16le')]);
const BOM8 = Buffer.from([0xef, 0xbb, 0xbf]);
const info = async (root: string) => (await repoInfo(root))!;
const apply = async (changes: Change[]) => applyChanges(changes);
const bytes = (f: string) => readFileSync(f);
const manual = (p: { manual: string[] }) => p.manual.join('\n');
const settings = () => join(HOME, '.claude', 'settings.json');
const saveSettings = (b: Buffer | string) => {
  mkdirSync(join(HOME, '.claude'), { recursive: true });
  writeFileSync(settings(), b);
};
const NOT_UTF8 = /is not UTF-8 text/;

describe('setup never writes a file that is not UTF-8 (#58 AC3, AC6, AC7)', () => {
  beforeEach(resetHome);
  const encodings: [string, Buffer][] = [
    ['Latin-1', LATIN1],
    ['UTF-16 with a byte order mark', utf16('node_modules/\n')],
    ['UTF-16 without one', utf16('node_modules/\n', false)],
  ];

  for (const [what, buf] of encodings) {
    test(`${what}: .gitignore and .gitattributes get the manual step with the true reason, the bytes stay, the git hook still goes ahead (AC3)`, async () => {
      const root = repo();
      writeFileSync(join(root, '.gitignore'), buf);
      writeFileSync(join(root, '.gitattributes'), buf);
      const plan = await withOldGit(async () => planSharing(NODE, await info(root)));
      const text = manual(plan);
      assert.match(text, /### \.gitignore\n\nNot changed automatically \(.*is not UTF-8 text; save it as UTF-8 and set up again\)/);
      assert.match(text, /### \.gitattributes\n\nNot changed automatically/);
      assert.ok(text.includes('/.agent-trace/'), 'the line to add by hand');
      assert.equal(plan.changes.filter((c) => /\.gitignore|\.gitattributes/.test(c.file)).length, 0, 'neither file is in the changes');
      assert.ok(
        plan.changes.some((c) => /pre-commit|config/.test(c.file)),
        'the other files in the same setup go ahead',
      );
      const before = [bytes(join(root, '.gitignore')), bytes(join(root, '.gitattributes'))];
      await apply(plan.changes);
      assert.ok(bytes(join(root, '.gitignore')).equals(before[0]));
      assert.ok(bytes(join(root, '.gitattributes')).equals(before[1]));
    });

    test(`${what}: a Claude Code settings file gets the manual step and is not rewritten; the same in a repository-only hook, whose info/exclude line cannot be written (AC3)`, async () => {
      saveSettings(buf);
      const plan = await planClaude(NODE, 'user');
      assert.deepEqual(plan.changes, []);
      assert.match(manual(plan), /Claude Code hook[\s\S]*Not changed automatically[\s\S]*is not UTF-8 text/);
      await apply(plan.changes);
      assert.ok(bytes(settings()).equals(buf));

      const root = repo();
      const exclude = join(root, '.git', 'info', 'exclude');
      mkdirSync(join(root, '.git', 'info'), { recursive: true });
      writeFileSync(exclude, buf);
      const r = await planClaude(NODE, 'repo', await info(root));
      assert.deepEqual(r.changes, [], 'the hook file is not written when its exclude line cannot be');
      assert.match(manual(r), NOT_UTF8);
      assert.ok(bytes(exclude).equals(buf));
    });
  }

  test('a non-UTF-8 pre-commit that setup only reads does not stop the git config hook; one with our block is not rewritten (AC3)', async () => {
    const root = repo();
    const hook = join(root, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, Buffer.concat([Buffer.from('#!/bin/sh\n# caf\xe9\n', 'latin1')]));
    chmodSync(hook, 0o755);
    const before = bytes(hook);
    const plan = await planSharing(NODE, await info(root));
    if (plan.changes.some((c) => c.file.endsWith('config'))) {
      assert.ok(
        plan.changes.some((c) => c.file.endsWith('config')),
        'git 2.54 or newer: the config hook is offered',
      );
      await apply(plan.changes);
      assert.ok(bytes(hook).equals(before));
    }
    // older git: the script form needs a rewrite of a hook with a block; with a block whose Node is gone and a Latin-1 comment, it is refused with the reason
    const fresh = repo();
    await withOldGit(async () => apply((await planSharing(NODE, await info(fresh))).changes));
    const old = join(fresh, '.git', 'hooks', 'pre-commit');
    const gone = join(tmp('gone'), 'node');
    writeFileSync(old, Buffer.concat([Buffer.from(readFileSync(old, 'utf8').replace(hookLine(NODE, true), hookLine(gone, true))), Buffer.from('# caf\xe9\n', 'latin1')]));
    const was = bytes(old);
    const repair = await withOldGit(async () => planSharing(NODE, await info(fresh)));
    assert.equal(repair.changes.filter((c) => c.file === old).length, 0);
    assert.match(manual(repair), NOT_UTF8);
    await apply(repair.changes);
    assert.ok(bytes(old).equals(was));
  });

  test('a UTF-8 file with a byte order mark keeps it: ignore, attributes and exclude are still edited; a JSON file gets the manual step that names the byte order mark (AC6)', async () => {
    const root = repo();
    writeFileSync(join(root, '.gitignore'), Buffer.concat([BOM8, Buffer.from('node_modules/\n')]));
    const plan = await planSharing(NODE, await info(root));
    const ignore = plan.changes.find((c) => c.file.endsWith('.gitignore'))!;
    assert.ok(ignore, 'edited automatically');
    await apply([ignore]);
    const after = bytes(join(root, '.gitignore'));
    assert.ok(after.subarray(0, 3).equals(BOM8), 'the mark is still first');
    assert.equal(after.subarray(3).toString(), 'node_modules/\n/.agent-trace/\n');

    saveSettings(Buffer.concat([BOM8, Buffer.from('{}\n')]));
    const p = await planClaude(NODE, 'user');
    assert.deepEqual(p.changes, []);
    assert.match(manual(p), /byte order mark/);
  });

  test('line endings outside our own lines do not change: a CRLF .gitignore keeps its CRLF bytes and only gains our line (AC7)', async () => {
    const root = repo();
    const crlf = Buffer.from('node_modules/\r\ndist/\r\n');
    writeFileSync(join(root, '.gitignore'), crlf);
    writeFileSync(join(root, '.gitattributes'), Buffer.from('*.png binary\r\n'));
    const plan = await planSharing(NODE, await info(root));
    await apply(plan.changes);
    assert.ok(bytes(join(root, '.gitignore')).subarray(0, crlf.length).equals(crlf));
    assert.ok(bytes(join(root, '.gitattributes')).subarray(0, 14).equals(Buffer.from('*.png binary\r\n')));
    assert.match(bytes(join(root, '.gitignore')).toString(), /\/\.agent-trace\/\n$/);
  });

  test('a byte that changes between the preview and Apply, even one that reads as the same text, stops the write (AC5)', async () => {
    const root = repo();
    writeFileSync(join(root, '.gitignore'), Buffer.from('node_modules/\n'));
    const plan = await planSharing(NODE, await info(root));
    const c = plan.changes.find((x) => x.file.endsWith('.gitignore'))!;
    // the same text, a different byte sequence: a byte order mark added after the preview
    writeFileSync(join(root, '.gitignore'), Buffer.concat([BOM8, Buffer.from('node_modules/\n')]));
    const r = await apply([c]);
    assert.match(r.failed[0].error, /changed since the preview, nothing was written/);
    // and a Latin-1 file that reads, lossily, as the same text as what the preview held
    writeFileSync(join(root, '.gitignore'), Buffer.from('caf\xe9\n', 'latin1'));
    const lossy = { label: 'x', file: join(root, '.gitignore'), before: Buffer.from('caf\xe9\n', 'latin1').toString(), after: 'x\n' };
    const r2 = await apply([{ ...lossy, beforeBytes: Buffer.from('caf\xe8\n', 'latin1') }]);
    assert.equal(r2.failed.length, 1);
    assert.deepEqual(bytes(join(root, '.gitignore')), Buffer.from('caf\xe9\n', 'latin1'));
  });
});

describe('Remove, Remove all data and uninstall leave a file that is not UTF-8 alone (#58 AC4)', () => {
  beforeEach(resetHome);
  const ourSettings = (extra = '') => JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: hookLine(NODE, false) }] }] } }) + extra;

  for (const [what, make] of [
    ['Latin-1', () => Buffer.from(ourSettings('\n// caf\xe9'), 'latin1')],
    ['UTF-16 with a byte order mark', () => utf16(ourSettings())],
    ['UTF-16 without one', () => utf16(ourSettings(), false)],
  ] as [string, () => Buffer][]) {
    test(`${what}: Remove shows a manual step with the reason, never "nothing to remove"; Remove all data names it as skipped; uninstall leaves it`, async () => {
      const buf = make();
      saveSettings(buf);
      const plan = await planRemove(['claude-user']);
      assert.deepEqual(plan.changes, []);
      assert.match(manual(plan), /Not changed automatically \(.*is not UTF-8 text and may hold WhoPrompted's part/);
      mkdirSync(BACKUPS, { recursive: true });
      writeFileSync(join(BACKUPS, 'index.json'), JSON.stringify([{ original: settings(), created: false, time: 't' } satisfies BackupEntry]));
      const all = await planRemoveRecorded();
      assert.deepEqual(all.changes, []);
      assert.equal(all.skipped.length, 1);
      assert.equal(all.skipped[0].file, settings());
      assert.match(all.skipped[0].why, /not UTF-8 text, and it may hold WhoPrompted's part; remove it by hand/);
      const quiet = await planRemoveRecorded(false); // what the uninstall script runs
      assert.deepEqual(quiet.changes, []);
      assert.ok(bytes(settings()).equals(buf));
    });
  }

  test('a non-UTF-8 file that cannot hold our part is simply nothing to remove; the others in the same Remove still go (AC4)', async () => {
    saveSettings(Buffer.from('{"note":"caf\xe9"}', 'latin1'));
    const root = repo();
    await apply((await planSharing(NODE, await info(root))).changes);
    const plan = await planRemove(['claude-user', 'git'], await info(root));
    assert.deepEqual(plan.manual, []);
    assert.ok(plan.changes.length >= 1, 'the git hook is still removed');
    assert.ok(!plan.changes.some((c) => c.file === settings()));
  });

  test('the git config is exempt: git edits it, so Remove works when it is not UTF-8 and the other bytes stay (AC8)', async () => {
    const root = repo();
    const cfg = join(root, '.git', 'config');
    if (!git(root, '--version').match(/(\d+)\.(\d+)/) || Number(/(\d+)\.(\d+)/.exec(git(root, '--version'))![2]) < 54) return;
    const extra = Buffer.from('[user]\n\tname = Ren\xe9\n', 'latin1');
    writeFileSync(cfg, Buffer.concat([readFileSync(cfg), extra]));
    await apply((await planSharing(NODE, await info(root))).changes);
    const plan = await planRemove(['git'], await info(root));
    const c = plan.changes.find((x) => x.file === cfg)!;
    assert.ok(c, 'Remove is offered');
    await apply(plan.changes);
    assert.ok(bytes(cfg).includes(extra), 'the other bytes are unchanged');
    assert.ok(!bytes(cfg).toString('latin1').includes('whoprompted'));
  });
});

describe('Restore writes the backup byte for byte (#58 AC1, AC2)', () => {
  beforeEach(resetHome);
  const entryFor = (original: string, backupBytes: Buffer): BackupEntry => {
    const backup = join(tmp('bk'), 'copy');
    writeFileSync(backup, backupBytes);
    return { original, backup, created: false, time: '2026-12-19T10:00:00.000Z' };
  };

  for (const [what, buf] of [
    ['Latin-1', LATIN1],
    ['UTF-16 with a byte order mark', utf16('{"a":1}\r\n')],
    ['UTF-8 with CRLF and a byte order mark', Buffer.concat([BOM8, Buffer.from('{"a":1}\r\n')])],
    ['bytes that are not text at all', Buffer.from([0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28, 0x0d, 0x0a])],
  ] as [string, Buffer][]) {
    test(`${what}: the file is identical to its backup after Restore, even one an earlier version damaged (AC1)`, async () => {
      const file = join(tmp('r'), 'settings.json');
      writeFileSync(file, Buffer.concat([Buffer.from(buf.toString('utf8')), Buffer.from(' ')])); // what an earlier version left: the lossy text, re-encoded
      const change = (await planRestore(entryFor(file, buf)))!;
      assert.ok(change, 'a change is offered, because the bytes differ');
      const r = await apply([change]);
      assert.deepEqual(r.failed, []);
      assert.ok(bytes(file).equals(buf));
    });
  }

  test('"already matches" only when the bytes are identical; two files that read as the same text are not (AC2)', async () => {
    const dir = tmp('r');
    const file = join(dir, 'settings.json');
    const original = Buffer.from('caf\xe9\n', 'latin1');
    writeFileSync(file, original);
    assert.equal(await planRestore(entryFor(file, original)), undefined, 'identical bytes: nothing to restore');
    writeFileSync(file, Buffer.from('caf\xe8\n', 'latin1')); // a different byte that decodes to the same replacement character
    assert.equal(Buffer.from('caf\xe8\n', 'latin1').toString(), original.toString(), 'both read as the same lossy text');
    const change = await planRestore(entryFor(file, original));
    assert.ok(change, 'still offered');
    await apply([change!]);
    assert.ok(bytes(file).equals(original));
  });

  test('the user is told before Apply that the diff may not show it correctly and that the exact backup is written, when either side is not UTF-8 (AC2)', async () => {
    const file = join(tmp('r'), 'x.json');
    writeFileSync(file, '{}\n');
    assert.match((await planRestore(entryFor(file, LATIN1)))!.label, /not UTF-8: the diff may not show it correctly; the exact backup is written/);
    writeFileSync(file, LATIN1);
    assert.match((await planRestore(entryFor(file, Buffer.from('{"x":1}\n'))))!.label, /not UTF-8/, 'the current file is the odd one');
    writeFileSync(file, '{}\n');
    assert.doesNotMatch((await planRestore(entryFor(file, Buffer.from('{"x":1}\n'))))!.label, /not UTF-8/, 'plain UTF-8 reads as before');
  });

  test('a file the earlier setup created is removed by Restore as before', async () => {
    const file = join(tmp('r'), 'created.json');
    writeFileSync(file, '{}\n');
    const change = (await planRestore({ original: file, created: true, time: 't' }))!;
    assert.ok(change);
    await apply([change]);
    assert.throws(() => readFileSync(file));
  });
});

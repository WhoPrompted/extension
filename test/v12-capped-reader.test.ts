// #149, ADR 0037: every read of a hook-related file refuses a non-regular file or one over 4 MB before reading it, and a refusal is never "missing".
import './setup';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { detect } from '../src/extension/onboarding';
import { planClaude, planRemove, planSharing, repoInfo, status } from '../src/extension/install';
import { MAX_READ, read, readBytes, readHook, RefusedFile } from '../src/extension/setup';
import { repo, resetHome, tmp } from './helpers';
import { HOME } from './setup';

const posix = process.platform !== 'win32';
const NODE = process.execPath;
const settings = () => join(HOME, '.claude', 'settings.json');
const big = (f: string) => {
  const fd = openSync(f, 'w');
  closeSync(fd);
  truncateSync(f, MAX_READ + 1); // sparse: no memory or disk is spent
};
const fifo = (f: string) => execFileSync('mkfifo', [f]);

describe('the capped reader (#149)', () => {
  beforeEach(resetHome);

  test('a regular file, a missing file and a link to a regular file read as before', async () => {
    const d = tmp();
    writeFileSync(join(d, 'a'), 'hi');
    assert.equal(await read(join(d, 'a')), 'hi');
    assert.equal(await read(join(d, 'nope')), undefined);
    if (posix) {
      symlinkSync(join(d, 'a'), join(d, 'l'));
      assert.equal(await read(join(d, 'l')), 'hi');
    }
    writeFileSync(join(d, 'edge'), Buffer.alloc(MAX_READ));
    assert.equal((await readBytes(join(d, 'edge')))!.length, MAX_READ);
  });

  test('a file over 4 MB is refused with an error, not read and not "missing"', async () => {
    const d = tmp();
    big(join(d, 'b'));
    await assert.rejects(read(join(d, 'b')), RefusedFile);
    await assert.rejects(readBytes(join(d, 'b')), /over 4 MB/);
  });

  test('a folder is refused', async () => {
    const d = tmp();
    mkdirSync(join(d, 'dir'));
    await assert.rejects(read(join(d, 'dir')), RefusedFile);
  });

  test('a FIFO and a link to /dev/zero are refused and the call returns', { skip: !posix }, async () => {
    const d = tmp();
    fifo(join(d, 'p'));
    symlinkSync('/dev/zero', join(d, 'z'));
    await assert.rejects(read(join(d, 'p')), RefusedFile);
    await assert.rejects(read(join(d, 'z')), RefusedFile);
  });
});

describe('every entry point shows a refused file as a refusal (#149)', () => {
  beforeEach(resetHome);
  const plant = (f: string) => {
    mkdirSync(join(f, '..'), { recursive: true });
    big(f);
  };

  test('start-up detection (readHook) shows not installed', async () => {
    plant(settings());
    await assert.rejects(readHook(settings()), RefusedFile);
    assert.equal(typeof (await detect()), 'object');
  });

  test('status shows not installed, and an oversized pre-commit script is no script', async () => {
    plant(settings());
    const root = repo();
    big(join(root, '.git', 'hooks', 'pre-commit'));
    const rows = await status((await repoInfo(root))!);
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => r.state !== 'installed'));
  });

  test('setup offers no change to it and gives a manual step with the reason', async () => {
    plant(settings());
    const plan = await planClaude(NODE, 'user');
    assert.deepEqual(plan.changes, []);
    assert.match(plan.manual.join('\n'), /over 4 MB/);
  });

  test('sharing: an oversized .gitignore and pre-commit get manual steps, no write', { skip: !posix }, async () => {
    const root = repo();
    big(join(root, '.gitignore'));
    big(join(root, '.git', 'hooks', 'pre-commit'));
    const plan = await planSharing(NODE, (await repoInfo(root))!);
    assert.ok(!plan.changes.some((c) => /\.gitignore|pre-commit/.test(c.file)));
    assert.match(plan.manual.join('\n'), /over 4 MB/);
  });

  test('Remove skips it with a manual step and does not treat it as missing', async () => {
    plant(settings());
    const plan = await planRemove(['claude-user']);
    assert.deepEqual(plan.changes, []);
    assert.match(plan.manual.join('\n'), /over 4 MB/);
  });
});

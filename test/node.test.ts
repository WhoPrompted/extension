import './setup';
import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test, describe } from 'node:test';
import { find, findNode, MIN_NODE, searchDirs, versionOf } from '../src/extension/node';
import { HOME } from './setup';
import { put, tmp } from './helpers';

describe('node discovery', () => {
  const savedPath = process.env.PATH;
  afterEach(() => {
    process.env.PATH = savedPath;
    delete process.env.NVM_DIR;
  });

  function fake(dir: string, name: string, version: string) {
    const p = join(dir, name);
    writeFileSync(p, `#!/bin/sh\necho ${version}\n`);
    chmodSync(p, 0o755);
    return p;
  }

  test('searchDirs: absolute PATH entries first, de-duplicated, relative ones dropped; nvm versions newest first (ADR 0007 decision 8)', () => {
    const nvm = tmp('nvm');
    for (const v of ['v9.9.9', 'v18.2.0', 'v20.10.1', 'v20.9.0']) put(join(nvm, 'versions', 'node', v, 'bin', 'node'), '');
    process.env.NVM_DIR = nvm;
    const a = tmp('a');
    process.env.PATH = ['relative/bin', a, a, ''].join(':');
    const dirs = searchDirs();
    assert.equal(dirs[0], a);
    assert.equal(dirs.filter((d) => d === a).length, 1);
    assert.ok(!dirs.includes('relative/bin'));
    assert.ok(dirs.includes(join(HOME, '.volta', 'bin')));
    const versions = dirs.filter((d) => d.startsWith(nvm)).map((d) => d.split('/').at(-2));
    assert.deepEqual(versions, ['v20.10.1', 'v20.9.0', 'v18.2.0', 'v9.9.9']);
  });

  test(`findNode skips a Node older than ${MIN_NODE} and takes the first that qualifies (#4 AC2)`, async () => {
    const old = tmp('old');
    const good = tmp('good');
    const oldNode = fake(old, 'node', 'v16.20.2');
    const goodNode = fake(good, 'node', 'v20.11.0');
    process.env.PATH = [old, good].join(':');
    assert.deepEqual(await findNode(), { path: goodNode, version: 'v20.11.0' });
    process.env.PATH = old;
    const found = await findNode(); // fixed install folders may hold a real Node on this machine
    assert.notEqual(found?.path, oldNode);
    fake(old, 'node', 'not a version');
    assert.notEqual((await findNode())?.path, join(old, 'node'));
  });

  test('find returns the absolute path of the first match; versionOf is undefined for a program that fails', async () => {
    const d = tmp('bin');
    const p = fake(d, 'sometool', 'v1.0.0');
    process.env.PATH = d;
    assert.equal(find('sometool'), p);
    assert.equal(find('definitely-not-installed-xyz'), undefined);
    assert.equal(await versionOf(p), 'v1.0.0');
    assert.equal(await versionOf(join(d, 'missing')), undefined);
  });
});

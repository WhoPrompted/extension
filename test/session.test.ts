import './setup';
import assert from 'node:assert/strict';
import { chmodSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, test, describe } from 'node:test';
import { find } from '../src/extension/node';
import { OPEN_COMMAND, registerOpenSession, UUID } from '../src/extension/session';
import { HOME } from './setup';
import { put, tmp } from './helpers';
import { reset, state, window } from './vscode-stub';

describe('session (open from the hover)', () => {
  const ID = '3f9a1c2e-1111-4222-8333-444455556666';
  const savedPath = process.env.PATH;
  const savedCwd = process.cwd();
  let bin: string;

  beforeEach(() => {
    reset();
    delete process.env.CLAUDE_CONFIG_DIR;
    rmSync(join(HOME, '.claude'), { recursive: true, force: true });
    bin = tmp('bin');
    const claude = join(bin, 'claude');
    writeFileSync(claude, '#!/bin/sh\n');
    chmodSync(claude, 0o755);
    process.env.PATH = bin; // find() looks here first
  });
  afterEach(() => {
    process.env.PATH = savedPath;
    process.chdir(savedCwd);
    delete process.env.CLAUDE_CONFIG_DIR;
  });

  const transcript = (config: string, id = ID) => put(join(config, 'projects', '-some-project', `${id}.jsonl`), '{}\n');
  const open = (arg: unknown, root?: string) => {
    registerOpenSession({ repoFor: () => root && { root } } as never, { subscriptions: [] } as never);
    return state.commands.get(OPEN_COMMAND)!(arg);
  };

  test('UUID gate, handler side: anything that is not a UUID does nothing at all (#11 AC7)', async () => {
    transcript(join(HOME, '.claude'));
    for (const bad of [undefined, null, 5, {}, [ID], '', 'abc', `${ID}x`, ` ${ID}`, `${ID}\n`, '../../etc/passwd', `${ID}; rm -rf ~`, '3f9a1c2e-1111-4222-8333-44445555666']) {
      await open(bad);
    }
    assert.equal(state.terminals.length, 0);
    assert.equal(state.warnings.length, 0);
    assert.ok(UUID.test(ID.toUpperCase()));
  });

  test('opens the session in a terminal: no shell, resume with the lowercased id, in the repo root (#11 AC2, AC3)', async () => {
    transcript(join(HOME, '.claude'));
    const root = tmp('root'); // the store is faked: no git needed (and PATH holds only the fake claude)
    window.activeTextEditor = { document: { uri: { fsPath: join(root, 'a.ts') } } };
    await open(ID.toUpperCase(), root);
    assert.equal(state.warnings.length, 0);
    assert.equal(state.terminals.length, 1);
    const { options, shown } = state.terminals[0];
    assert.equal(shown, true);
    assert.equal(options.shellPath, join(bin, 'claude'));
    assert.deepEqual(options.shellArgs, ['--resume', ID]);
    assert.equal(options.cwd, root);
    assert.equal('sendText' in options, false);
  });

  test('CLAUDE_CONFIG_DIR is used when absolute; a relative value is ignored in favour of ~/.claude (#11 AC2)', async () => {
    const custom = tmp('claude-config');
    transcript(custom);
    process.env.CLAUDE_CONFIG_DIR = custom;
    await open(ID);
    assert.equal(state.terminals.length, 1);

    reset();
    process.env.PATH = bin;
    const elsewhere = tmp('rel');
    transcript(elsewhere);
    process.chdir(elsewhere);
    process.env.CLAUDE_CONFIG_DIR = '.'; // relative: would resolve against the cwd, where a transcript exists
    await open(ID);
    assert.equal(state.terminals.length, 0, 'a relative config dir must not be trusted');
    assert.match(state.warnings[0].message, /not found on this machine/);

    reset();
    process.env.PATH = bin;
    transcript(join(HOME, '.claude'));
    await open(ID);
    assert.equal(state.terminals.length, 1, 'falls back to ~/.claude');
  });

  test('no transcript on this machine: one message, offer to copy, nothing is started (#11 AC4, AC5)', async () => {
    state.warningAnswer = 'Copy session ID';
    await open(ID.toUpperCase());
    assert.equal(state.terminals.length, 0);
    assert.equal(state.warnings.length, 1);
    assert.match(state.warnings[0].message, /not found on this machine \(recorded elsewhere, or removed by Claude Code's cleanup\)/);
    assert.deepEqual(state.warnings[0].items, ['Copy session ID']);
    assert.equal(state.clipboard, ID);
  });

  test('declining the copy offer leaves the clipboard alone', async () => {
    state.clipboard = 'before';
    state.warningAnswer = undefined;
    await open(ID);
    assert.equal(state.clipboard, 'before');
  });

  test('transcript present but the claude command is missing: "not installed" message, no terminal (#11 AC3)', async (t) => {
    transcript(join(HOME, '.claude'));
    process.env.PATH = tmp('empty');
    if (find('claude')) return t.skip('a real claude exists in a fixed search folder on this machine');
    await open(ID);
    assert.equal(state.terminals.length, 0);
    assert.match(state.warnings[0].message, /Claude Code is not installed/);
  });

  test('Windows: no terminal, a message instead (ADR 0010, #7)', async () => {
    transcript(join(HOME, '.claude'));
    const real = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      await open(ID);
    } finally {
      Object.defineProperty(process, 'platform', real);
    }
    assert.equal(state.terminals.length, 0);
    assert.match(state.warnings[0].message, /not supported on Windows/);
  });
});

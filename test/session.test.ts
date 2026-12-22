import './setup';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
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
  const open = (arg: unknown, root?: string, ...slug: unknown[]) => {
    registerOpenSession({ repoFor: () => root && { root } } as never, { subscriptions: [] } as never);
    return state.commands.get(OPEN_COMMAND)!(arg, ...slug);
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
    assert.match(state.warnings[0].message, /Claude Code did not find this session in .*projects on this machine \(recorded elsewhere, moved, archived or removed\)\. Nothing was opened\./);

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
    assert.match(state.warnings[0].message, /Claude Code did not find this session in .*projects on this machine \(recorded elsewhere, moved, archived or removed\)\. Nothing was opened\./);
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
    assert.match(state.warnings[0].message, /The Claude Code command \(claude\) was not found, or cannot be started safely from the editor\. Nothing was opened or installed\./);
  });

  // ---- #97: every agent, one handler ----

  describe('every agent (#97, ADR 0035)', () => {
    const SID = '9b8a7c6d-1111-4222-8333-444455556666';
    const OC = 'ses_01HXyzAbC';
    const script = (name: string, body = '') => {
      const p = join(bin, name);
      writeFileSync(p, `#!/bin/sh\n${body}\n`);
      chmodSync(p, 0o755);
      return p;
    };
    const savedEnv = { ...process.env };
    beforeEach(() => {
      for (const k of ['CODEX_HOME', 'COPILOT_HOME', 'PI_CODING_AGENT_DIR', 'PI_CODING_AGENT_SESSION_DIR']) delete process.env[k];
      for (const d of ['.codex', '.copilot', '.pi']) rmSync(join(HOME, d), { recursive: true, force: true });
    });
    afterEach(() => {
      for (const k of ['CODEX_HOME', 'COPILOT_HOME', 'PI_CODING_AGENT_DIR', 'PI_CODING_AGENT_SESSION_DIR']) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      }
    });

    const agents: { slug: string; cli: string; where: string; make: (id: string) => void; args: (id: string) => string[] }[] = [
      {
        slug: 'codex',
        cli: 'codex',
        where: 'sessions',
        make: (id) => put(join(HOME, '.codex', 'sessions', '2026', '12', '19', `rollout-2026-12-19T10-00-00-${id}.jsonl`), '{}\n'),
        args: (id) => ['resume', id],
      },
      { slug: 'copilot', cli: 'copilot', where: 'session-state', make: (id) => put(join(HOME, '.copilot', 'session-state', id, 'events.jsonl'), '{}\n'), args: (id) => [`--resume=${id}`] },
      {
        slug: 'pi',
        cli: 'pi',
        where: 'sessions',
        make: (id) => put(join(HOME, '.pi', 'agent', 'sessions', '--proj--', `2026-12-19T10-00-00-000Z_${id}.jsonl`), '{}\n'),
        args: (id) => ['--session', id],
      },
    ];
    for (const a of agents) {
      test(`${a.slug}: its own resume command in a new terminal, no shell, lower-cased ID, repository root (#97 AC2, AC7, AC9)`, async () => {
        const tool = script(a.cli);
        a.make(SID);
        const root = tmp('root');
        window.activeTextEditor = { document: { uri: { fsPath: join(root, 'a.ts') } } };
        await open(SID.toUpperCase(), root, a.slug);
        assert.equal(state.warnings.length, 0);
        assert.equal(state.terminals.length, 1);
        const { options, shown } = state.terminals[0];
        assert.equal(shown, true);
        assert.equal(options.shellPath, tool);
        assert.deepEqual(options.shellArgs, a.args(SID));
        assert.equal(options.cwd, root);
        assert.equal(options.isTransient, true, 'not restored after a reload or restart (AC10)');
        assert.equal('sendText' in options, false);
      });

      test(`${a.slug}: a session that is not on this machine opens nothing, says where it looked and offers to copy (#97 AC4, AC5)`, async () => {
        script(a.cli);
        state.warningAnswer = 'Copy session ID';
        await open(SID, undefined, a.slug);
        assert.equal(state.terminals.length, 0);
        assert.equal(state.warnings.length, 1);
        assert.match(state.warnings[0].message, new RegExp(`did not find this session in .*${a.where} on this machine \\(recorded elsewhere, moved, archived or removed\\)\\. Nothing was opened\\.`));
        assert.deepEqual(state.warnings[0].items, ['Copy session ID']);
        assert.equal(state.clipboard, SID);
      });

      test(`${a.slug}: the session is there but the command is not: one message naming it, no terminal (#97 AC6)`, async (t) => {
        process.env.PATH = tmp('empty');
        if (find(a.cli)) return t.skip(`a real ${a.cli} exists in a fixed search folder on this machine`);
        a.make(SID);
        await open(SID, undefined, a.slug);
        assert.equal(state.terminals.length, 0);
        assert.match(state.warnings[0].message, new RegExp(`The .* command \\(${a.cli}\\) was not found`));
      });
    }

    test('Copilot: the session folder alone is not a conversation; events.jsonl must be a file (#97 AC5)', async () => {
      script('copilot');
      mkdirSync(join(HOME, '.copilot', 'session-state', SID), { recursive: true });
      await open(SID, undefined, 'copilot');
      assert.equal(state.terminals.length, 0, 'a folder with no events.jsonl');
      reset();
      process.env.PATH = bin;
      mkdirSync(join(HOME, '.copilot', 'session-state', SID, 'events.jsonl'), { recursive: true });
      await open(SID, undefined, 'copilot');
      assert.equal(state.terminals.length, 0, 'events.jsonl as a folder');
    });

    test('Codex also finds a compressed session (.jsonl.zst); COPILOT_HOME and CODEX_HOME move the lookup, a relative CODEX_HOME is ignored (#97 AC4)', async () => {
      script('codex');
      script('copilot');
      const codex = tmp('codex-home');
      put(join(codex, 'sessions', '2026', '12', '19', `rollout-x-${SID}.jsonl.zst`), '');
      process.env.CODEX_HOME = codex;
      await open(SID, undefined, 'codex');
      assert.equal(state.terminals.length, 1);
      reset();
      process.env.PATH = bin;
      process.env.CODEX_HOME = 'relative';
      await open(SID, undefined, 'codex');
      assert.equal(state.terminals.length, 0, 'the relative value is ignored, ~/.codex has no such session');
      reset();
      process.env.PATH = bin;
      const cop = tmp('copilot-home');
      put(join(cop, 'session-state', SID, 'events.jsonl'), '{}\n');
      process.env.COPILOT_HOME = cop;
      await open(SID, undefined, 'copilot');
      assert.equal(state.terminals.length, 1);
    });

    test('pi: PI_CODING_AGENT_SESSION_DIR when absolute; only a file ending in _<id>.jsonl counts (#97 AC4)', async () => {
      script('pi');
      const dir = tmp('pi-sessions');
      put(join(dir, 'proj', `t_${SID}.txt`), '');
      put(join(dir, 'proj', `t${SID}.jsonl`), '');
      process.env.PI_CODING_AGENT_SESSION_DIR = dir;
      await open(SID, undefined, 'pi');
      assert.equal(state.terminals.length, 0, 'wrong extension, and no underscore before the id');
      put(join(dir, 'proj', `t_${SID}.jsonl`), '');
      await open(SID, undefined, 'pi');
      assert.equal(state.terminals.length, 1);
    });

    describe('opencode asks the tool, never reads a database (#97 AC4, AC5)', () => {
      const fakeOpencode = (version: string, api: string) => script('opencode', `case "$1" in --version) echo "${version}";; api) ${api};; *) exit 9;; esac`);

      test('exit 0 is found: --session <id>, the ID keeps its case', async () => {
        const tool = fakeOpencode('2.5.1', 'exit 0');
        await open(OC, undefined, 'opencode');
        assert.equal(state.warnings.length, 0);
        assert.equal(state.terminals[0].options.shellPath, tool);
        assert.deepEqual(state.terminals[0].options.shellArgs, ['--session', OC]);
        reset();
        process.env.PATH = bin;
        await open(OC.toUpperCase(), undefined, 'opencode');
        assert.equal(state.terminals.length, 0, 'ses_01HXYZABC is another ID, never lower- or upper-cased into a match');
      });

      test('HTTP 404 with exit 1 is "not found"; any other answer is "could not check"; nothing opens either way (#97 AC5)', async () => {
        fakeOpencode('2.5.1', 'echo "HTTP 404 Not Found"; exit 1');
        await open(OC, undefined, 'opencode');
        assert.match(state.warnings[0].message, /opencode did not find this session/);
        for (const api of ['echo "HTTP 500"; exit 1', 'echo "HTTP 404"; exit 2', 'exit 3', 'sleep 0; kill -9 $$']) {
          reset();
          process.env.PATH = bin;
          fakeOpencode('2.5.1', api);
          await open(OC, undefined, 'opencode');
          assert.equal(state.terminals.length, 0, api);
          assert.match(state.warnings[0].message, /Could not check whether opencode has this session on this machine, so nothing was opened\./, api);
        }
      });

      test('opencode 1.x or a version that cannot be read is never asked about the session and never opened (#97 AC5)', async () => {
        for (const v of ['1.9.0', 'not a version']) {
          reset();
          process.env.PATH = bin;
          fakeOpencode(v, 'echo asked > "' + join(bin, 'asked') + '"; exit 0');
          await open(OC, undefined, 'opencode');
          assert.equal(state.terminals.length, 0, v);
          assert.match(state.warnings[0].message, /Could not check/);
        }
        assert.equal(existsSync(join(bin, 'asked')), false);
      });

      test('opencode missing: the "was not found" message', async (t) => {
        process.env.PATH = tmp('empty');
        if (find('opencode')) return t.skip('a real opencode exists in a fixed search folder on this machine');
        await open(OC, undefined, 'opencode');
        assert.match(state.warnings[0].message, /The opencode command \(opencode\) was not found/);
      });
    });

    test("an ID or a slug that is not the fixed list's does nothing at all: no terminal, no message (#97 AC9)", async () => {
      script('codex');
      script('opencode', 'exit 0');
      script('constructor');
      script('cursor');
      agents[0].make(SID);
      for (const [id, slug] of [
        [SID, 'cursor'], // not an agent of ours
        [SID, 'constructor'],
        [SID, '__proto__'],
        [SID, 'toString'],
        [SID, 7],
        [SID, null],
        [SID, ['codex']],
        [SID, { slug: 'codex' }],
        [SID, 'CODEX'],
        [SID, 'codex '],
        [OC, 'codex'], // another agent's ID format
        [SID, 'opencode'],
        ['--yolo', 'codex'],
        ['-' + SID.slice(1), 'codex'],
        [`${SID} --dangerously-bypass-approvals-and-sandbox`, 'codex'],
        [`${SID}\n`, 'codex'],
        [`${SID};touch ${join(bin, 'pwned')}`, 'codex'],
        [`$(touch ${join(bin, 'pwned')})`, 'codex'],
        [`ses_1;touch ${join(bin, 'pwned')}`, 'opencode'],
        ['ses_' + 'a'.repeat(65), 'opencode'],
        ['ses_', 'opencode'],
        ['', 'codex'],
        [5, 'codex'],
        [{ toString: () => SID }, 'codex'],
      ] as [unknown, unknown][]) {
        await open(id, undefined, slug);
      }
      assert.equal(state.terminals.length, 0);
      assert.equal(state.warnings.length, 0);
      assert.equal(existsSync(join(bin, 'pwned')), false);
    });

    test('a link made before 1.2 has no slug: it means Claude Code (#97 AC10)', async () => {
      transcript(join(HOME, '.claude'));
      await open(ID);
      assert.equal(state.terminals.length, 1);
      assert.deepEqual(state.terminals[0].options.shellArgs, ['--resume', ID]);
    });

    test("the tool's folder is not on the editor's PATH (nvm): it goes first on the terminal's PATH, so `#!/usr/bin/env node` finds Node (#97 AC2)", async (t) => {
      if (find('codex')) return t.skip('a real codex exists in a fixed search folder on this machine');
      agents[0].make(SID);
      const dir = join(HOME, '.local', 'bin'); // one of the fixed search folders, inside the sandbox home
      mkdirSync(dir, { recursive: true });
      const p = join(dir, 'codex');
      writeFileSync(p, '#!/bin/sh\n');
      chmodSync(p, 0o755);
      try {
        process.env.PATH = tmp('elsewhere');
        await open(SID, undefined, 'codex');
        assert.equal(state.terminals[0].options.shellPath, p);
        assert.ok(String(state.terminals[0].options.env.PATH).startsWith(dir + ':'));
        reset();
        process.env.PATH = dir; // on PATH already: the environment is left alone
        await open(SID, undefined, 'codex');
        assert.equal(state.terminals[0].options.env, undefined);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});

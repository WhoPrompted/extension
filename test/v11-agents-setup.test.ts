// 1.1 editor side: each agent's setup, status and Remove (#88 Codex CLI, #89 opencode, #90 pi, #92 Copilot), the registry (#54), the per-user "offered" claims (#18)
// and what Remove all data finds and skips (#115). Plain Node against a temp HOME and temp repositories; nothing here imports the real home folder.
import './setup';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { AGENTS, agentFor, supported } from '../src/extension/agents';
import { LAUNCHER, launcher, COPILOT_LINE, COPILOT_PS_LINE, personalFile } from '../src/extension/agents/copilot';
import { LOADER as OPENCODE_LOADER } from '../src/extension/agents/opencode';
import { LOADER as PI_LOADER } from '../src/extension/agents/pi';
import {
  applyChanges,
  BACKUPS,
  findSpools,
  HOOK_HOME,
  hookLine,
  kindOf,
  planRemove,
  planRemoveRecorded,
  repoInfo,
  status,
  syncLauncher,
  type Change,
  type Item,
  type Plan,
  type Repo,
} from '../src/extension/install';
import { claim, hasOfferedFolder, OFFERED } from '../src/extension/offered';
import { git, put, repo, resetHome, tmp } from './helpers';
import { HOME } from './setup';

const NODE = process.execPath;
const apply = async (changes: Change[]) => {
  const r = await applyChanges(changes);
  assert.deepEqual(r.failed, []);
  return r;
};
const part = (slug: string) => agentFor(slug)!.setup!;
const info = async (root: string): Promise<Repo> => (await repoInfo(root))!;
const text = (f: string) => readFileSync(f, 'utf8');
const files = (p: Plan) => p.changes.map((c) => c.file);

describe('1.1 editor parts', () => {
  beforeEach(resetHome);
  afterEach(() => {
    for (const k of ['CODEX_HOME', 'COPILOT_HOME', 'PI_CODING_AGENT_DIR']) delete process.env[k];
  });

  describe('registry (#54 AC5, AC6)', () => {
    test('Claude Code first, then Codex CLI, opencode, GitHub Copilot, pi; each has a unique slug and a part with the same set of methods', () => {
      assert.deepEqual(
        AGENTS.map((a) => a.slug),
        ['claude-code', 'codex', 'opencode', 'copilot', 'pi'],
      );
      assert.deepEqual(
        supported().map((a) => a.slug),
        ['claude-code', 'codex', 'opencode', 'copilot', 'pi'],
      );
      for (const a of supported())
        for (const m of ['files', 'hasHook', 'choices', 'plan', 'manual', 'removeManual', 'status', 'removes', 'kindOf', 'strip', 'empty'] as const)
          assert.equal(typeof (a.setup as any)[m], 'function', `${a.slug}.${m}`);
      assert.equal(agentFor('cursor'), undefined);
      assert.equal(agentFor('constructor'), undefined);
    });

    test('the Claude Code hook command is byte for byte the 1.0.1 one; another agent only adds its name before `share` and `|| true` (#54 AC1, #88 AC8)', () => {
      assert.equal(hookLine('/n/node', false), '[ -f "$HOME/.whoprompted/hook.js" ] && [ -x "/n/node" ] && "/n/node" "$HOME/.whoprompted/hook.js" || true');
      assert.equal(hookLine('/n/node', true), '[ -f "$HOME/.whoprompted/hook.js" ] && [ -x "/n/node" ] && "/n/node" "$HOME/.whoprompted/hook.js" share || true');
      assert.equal(hookLine('/n/node', false, undefined, 'codex'), '[ -f "$HOME/.whoprompted/hook.js" ] && [ -x "/n/node" ] && "/n/node" "$HOME/.whoprompted/hook.js" codex || true');
    });

    test('every agent has a session action (#97)', () => {
      const uuid = '3f9a1c2e-1111-4222-8333-444455556666';
      assert.ok(agentFor('claude-code')!.resume?.id.test(uuid));
      for (const a of AGENTS) assert.ok(a.resume, a.slug);
    });

    test('every agent sets up without a shell or git on Windows: Claude Code (#96), Codex (#132), Copilot (#131), opencode (#89) and pi (#90)', () => {
      assert.deepEqual(
        supported()
          .filter((a) => a.setup!.windows)
          .map((a) => a.slug),
        ['claude-code', 'codex', 'opencode', 'copilot', 'pi'],
      );
    });
  });

  describe('Codex CLI setup (#88 AC2, AC7)', () => {
    const codexFile = () => join(HOME, '.codex', 'hooks.json');
    const COMMAND = hookLine(NODE, false, undefined, 'codex');

    test('user scope writes a PostToolUse apply_patch entry into hooks.json only, mode 0600, and says to trust it with /hooks', async () => {
      const plan = await part('codex').plan(NODE, 'user');
      assert.deepEqual(files(plan), [codexFile()]);
      assert.equal(plan.changes[0].mode, 0o600);
      assert.deepEqual(JSON.parse(plan.changes[0].after), { hooks: { PostToolUse: [{ matcher: 'apply_patch', hooks: [{ type: 'command', command: COMMAND }] }] } });
      assert.match(COMMAND, / codex \|\| true$/);
      assert.match(plan.manual.join('\n'), /\/hooks/);
      assert.ok(!files(plan).some((f) => f.endsWith('.toml')), 'never the TOML config');
      await apply(plan.changes);
      assert.ok(!existsSync(join(HOME, '.codex', 'config.toml')));
    });

    test('CODEX_HOME is used when absolute; a relative one falls back to ~/.codex', async () => {
      const dir = tmp('codex-home');
      process.env.CODEX_HOME = dir;
      assert.deepEqual(files(await part('codex').plan(NODE, 'user')), [join(dir, 'hooks.json')]);
      process.env.CODEX_HOME = 'relative/dir';
      assert.deepEqual(files(await part('codex').plan(NODE, 'user')), [codexFile()]);
    });

    test("the user's other hooks, keys and indent stay; setting up twice changes nothing the second time; a gone Node is replaced and nothing else (#47 rule)", async () => {
      put(codexFile(), JSON.stringify({ model: 'x', hooks: { PostToolUse: [{ matcher: 'shell', hooks: [{ type: 'command', command: 'echo mine' }] }], Stop: [{ hooks: [] }] } }, null, '\t') + '\n');
      await apply((await part('codex').plan(NODE, 'user')).changes);
      const after = JSON.parse(text(codexFile()));
      assert.equal(after.model, 'x');
      assert.equal(after.hooks.PostToolUse.length, 2);
      assert.deepEqual(after.hooks.Stop, [{ hooks: [] }]);
      assert.match(text(codexFile()), /^\{\n\t"/, 'the file keeps its tab indent');
      const again = await part('codex').plan(NODE, 'user');
      assert.deepEqual(again.changes, []);
      // the Node the entry points to is gone
      const gone = JSON.parse(text(codexFile()));
      gone.hooks.PostToolUse[1].hooks[0].command = hookLine('/no/such/node', false, undefined, 'codex');
      writeFileSync(codexFile(), JSON.stringify(gone));
      const fix = await part('codex').plan(NODE, 'user');
      assert.equal(fix.changes.length, 1);
      const fixed = JSON.parse(fix.changes[0].after).hooks.PostToolUse;
      assert.equal(fixed.length, 2);
      assert.equal(fixed[0].hooks[0].command, 'echo mine');
      assert.equal(fixed[1].hooks[0].command, COMMAND);
    });

    test('refuses with manual steps: not JSON, not an object, a "hooks" of the wrong shape, an unsafe Node path (#88 AC2)', async () => {
      for (const body of ['// comment\n{}', '[]', '{"hooks":[]}', '{"hooks":{"PostToolUse":{}}}']) {
        put(codexFile(), body);
        const plan = await part('codex').plan(NODE, 'user');
        assert.deepEqual(plan.changes, [], body);
        assert.match(plan.manual[0], /Codex CLI hook/, body);
        assert.equal(text(codexFile()), body);
      }
      const unsafe = await part('codex').plan('/tmp/no"de', 'user');
      assert.deepEqual(unsafe.changes, []);
      assert.match(unsafe.manual[0], /shell line/);
    });

    test('a Codex too old to run hooks is refused with a message (#88 AC2)', async () => {
      const bin = tmp('oldcodex');
      put(join(bin, 'codex'), '#!/bin/sh\necho "codex-cli 0.100.0"\n');
      chmodSync(join(bin, 'codex'), 0o755);
      const saved = process.env.PATH;
      process.env.PATH = `${bin}:${saved}`;
      try {
        const plan = await part('codex').plan(NODE, 'user');
        assert.deepEqual(plan.changes, []);
        assert.match(plan.manual[0], /0\.100\.0.*0\.124\.0/);
      } finally {
        process.env.PATH = saved;
      }
    });

    test('repository scope: a tracked file is refused (user scope offered); an untracked one is added to info/exclude; a symlinked one is refused (#88 AC2)', async () => {
      const root = repo({ 'README.md': 'x\n', '.codex/hooks.json': '{}\n' });
      const r = await info(root);
      let plan = await part('codex').plan(NODE, 'repo', r);
      assert.deepEqual(plan.changes, []);
      assert.match(plan.manual[0], /git tracks this file.*All projects/);

      git(root, 'rm', '-q', '--cached', '.codex/hooks.json');
      git(root, 'commit', '-q', '-m', 'untrack');
      plan = await part('codex').plan(NODE, 'repo', r);
      assert.equal(plan.changes.length, 2);
      assert.match(plan.changes[0].file, /info[\\/]exclude$/);
      await apply(plan.changes);
      assert.equal(git(root, 'check-ignore', '.codex/hooks.json'), '.codex/hooks.json');
      assert.equal(git(root, 'status', '--porcelain'), '');

      const other = repo();
      const victim = join(tmp('victim'), 'x.json');
      put(victim, '{"keep":1}');
      mkdirSync(join(other, '.codex'));
      symlinkSync(victim, join(other, '.codex', 'hooks.json'));
      plan = await part('codex').plan(NODE, 'repo', await info(other));
      assert.deepEqual(plan.changes, []);
      assert.match(plan.manual[0], /symlink/);
      assert.equal(text(victim), '{"keep":1}');
    });

    test('status: no Codex and no hook shows no row; a Codex folder shows "not installed"; an installed hook says what is left to do; a gone Node is broken (#88 AC7)', async () => {
      assert.deepEqual(
        await status(),
        (await status()).filter((s) => !s.id.startsWith('codex')),
      );
      mkdirSync(join(HOME, '.codex'));
      const row = async () => (await status()).find((s) => s.id === 'codex-user');
      assert.equal((await row())!.state, 'not installed');
      mkdirSync(join(HOOK_HOME), { recursive: true });
      put(join(HOOK_HOME, 'hook.js'), '//');
      await apply((await part('codex').plan(NODE, 'user')).changes);
      const ok = (await row())!;
      assert.equal(ok.state, 'installed');
      assert.match(ok.detail, /\/hooks/);
      const data = JSON.parse(text(codexFile()));
      data.hooks.PostToolUse[0].hooks[0].command = hookLine('/no/such/node', false, undefined, 'codex');
      writeFileSync(codexFile(), JSON.stringify(data));
      const bad = (await row())!;
      assert.equal(bad.state, 'broken');
      assert.match(bad.detail, /is gone/);
    });

    test('Remove takes out only our entry, backs the file up first, deletes a file onboarding created and keeps a user file that is left empty (#88 AC7)', async () => {
      await apply((await part('codex').plan(NODE, 'user')).changes);
      let plan = await planRemove(['codex-user']);
      assert.equal(plan.changes.length, 1);
      const r = await apply(plan.changes);
      assert.equal(r.backups.length, 1);
      assert.equal(existsSync(codexFile()), false, 'created by onboarding: deleted when empty');
      put(codexFile(), '{"hooks":{"PostToolUse":[{"matcher":"shell","hooks":[{"type":"command","command":"echo mine"}]}]}}\n');
      await apply((await part('codex').plan(NODE, 'user')).changes);
      plan = await planRemove(['codex-user']);
      await apply(plan.changes);
      assert.deepEqual(
        JSON.parse(text(codexFile())).hooks.PostToolUse.map((e: any) => e.hooks[0].command),
        ['echo mine'],
      );
      assert.equal(kindOf(codexFile()), 'codex');
    });
  });

  for (const [slug, loader, dir, repoFile] of [
    ['opencode', OPENCODE_LOADER, join('.config', 'opencode', 'plugins'), '.opencode/plugins/whoprompted.js'],
    ['pi', PI_LOADER, join('.pi', 'agent', 'extensions'), '.pi/extensions/whoprompted.js'],
  ] as const) {
    describe(`${slug} loader setup (#${slug === 'pi' ? 90 : 89})`, () => {
      const userFile = () => join(HOME, dir, 'whoprompted.js');
      const bundle = () => join(HOOK_HOME, 'plugin.cjs');
      const row = async (id: Item, r?: Repo) => (await status(r)).find((s) => s.id === id);

      test('user scope writes the one loader file and nothing else; twice changes nothing; a file of the same name we did not write is never overwritten', async () => {
        const plan = await part(slug).plan(NODE, 'user');
        assert.deepEqual(files(plan), [userFile()]);
        assert.equal(plan.changes[0].after, loader);
        assert.deepEqual(plan.manual, []);
        await apply(plan.changes);
        assert.deepEqual((await part(slug).plan(NODE, 'user')).changes, []);
        writeFileSync(userFile(), "// the user's own plugin\n");
        const refused = await part(slug).plan(NODE, 'user');
        assert.deepEqual(refused.changes, []);
        assert.match(refused.manual[0], /did not write it/);
        assert.equal(text(userFile()), "// the user's own plugin\n");
      });

      test('the loader never runs anything but our bundle, and fails closed (a catch around the import)', () => {
        assert.match(loader, /plugin\.cjs/);
        assert.match(loader, /catch \{\}/);
        assert.doesNotMatch(loader, /exec|spawn|child_process|eval|fetch|http/);
      });

      test('repository scope: tracked file refused, untracked one kept out of git, symlink refused (#89 AC2)', async () => {
        const root = repo({ 'README.md': 'x\n', [repoFile]: '// tracked\n' });
        const r = await info(root);
        let plan = await part(slug).plan(NODE, 'repo', r);
        assert.deepEqual(plan.changes, []);
        assert.match(plan.manual[0], /git tracks this file/);
        git(root, 'rm', '-q', '--cached', repoFile);
        git(root, 'commit', '-q', '-m', 'untrack');
        rmSync(join(root, repoFile));
        plan = await part(slug).plan(NODE, 'repo', r);
        assert.equal(plan.changes.length, 2);
        assert.equal(plan.changes[1].root, root);
        await apply(plan.changes);
        assert.equal(git(root, 'status', '--porcelain'), '', 'kept out of git status');
        const other = repo();
        const victim = join(tmp('victim'), 'x.js');
        put(victim, '// v');
        mkdirSync(join(other, repoFile, '..'), { recursive: true });
        symlinkSync(victim, join(other, repoFile));
        plan = await part(slug).plan(NODE, 'repo', await info(other));
        assert.deepEqual(plan.changes, []);
        assert.equal(text(victim), '// v');
      });

      test('status: installed only when the loader is ours and the bundle is there; broken without the bundle; no row when not detected (#89 AC7)', async () => {
        const id = `${slug}-user` as Item;
        assert.equal(await row(id), undefined, 'neither the folder nor the loader');
        mkdirSync(join(HOME, dir, '..'), { recursive: true });
        assert.equal((await row(id))!.state, 'not installed');
        await apply((await part(slug).plan(NODE, 'user')).changes);
        assert.equal((await row(id))!.state, 'broken');
        assert.match((await row(id))!.detail, /plugin\.cjs is missing/);
        put(bundle(), '//');
        assert.equal((await row(id))!.state, 'installed');
      });

      test('Remove deletes our loader (and only ours), even one onboarding did not create; the bundle is left to uninstall; kindOf finds it (#89 AC7)', async () => {
        put(userFile(), loader);
        const plan = await planRemove([`${slug}-user` as Item]);
        assert.equal(plan.changes.length, 1);
        await apply(plan.changes);
        assert.equal(existsSync(userFile()), false);
        put(userFile(), '// not ours\n');
        assert.deepEqual((await planRemove([`${slug}-user` as Item])).changes, []);
        assert.equal(kindOf(userFile()), slug);
        assert.equal(kindOf(join(HOME, 'elsewhere', 'whoprompted.js')), undefined);
      });
    });
  }

  describe('GitHub Copilot setup (#92 AC)', () => {
    const personal = () => personalFile();
    const launcherFor = (n = NODE) => launcher(n);

    test('user scope: the launcher (0755, this machine only) and a hook file whose one entry is the guarded launcher line; COPILOT_HOME moves it', async () => {
      const plan = await part('copilot').plan(NODE, 'user');
      assert.deepEqual(files(plan), [LAUNCHER, join(HOME, '.copilot', 'hooks', 'whoprompted.json')]);
      assert.equal(plan.changes[0].mode, 0o755);
      assert.equal(plan.changes[0].after, launcherFor());
      // both commands on every system, so a file written anywhere works for teammates on Windows, macOS and Linux (#131 AC5, ADR 0033)
      assert.deepEqual(JSON.parse(plan.changes[1].after), { version: 1, hooks: { postToolUse: [{ type: 'command', bash: COPILOT_LINE, powershell: COPILOT_PS_LINE, timeoutSec: 10 }] } });
      assert.match(COPILOT_LINE, /\|\| true$/);
      const dir = tmp('copilot-home');
      process.env.COPILOT_HOME = dir;
      assert.equal(personal(), join(dir, 'hooks', 'whoprompted.json'));
    });

    test('the committed file holds nothing from this machine: no home folder, no Node path, no user name; it is marked "you will commit this" (#92 AC8, ADR 0029)', async () => {
      const root = repo();
      const plan = await part('copilot').plan(NODE, 'commit', await info(root));
      const shared = plan.changes.find((c) => c.file.endsWith(join('.github', 'hooks', 'whoprompted.json')))!;
      assert.equal(shared.commit, true);
      for (const secret of [HOME, NODE, 'prakash']) assert.ok(!shared.after.includes(secret), secret);
      assert.match(plan.manual.join('\n'), /Commit the Copilot hook file/);
      assert.ok(!plan.changes.some((c) => c.file.includes('exclude')), 'a committed file is not excluded');
    });

    test('the local scope keeps its file out of git; a tracked one is refused; set up twice changes nothing (#92)', async () => {
      const root = repo();
      const r = await info(root);
      let plan = await part('copilot').plan(NODE, 'repo', r);
      assert.equal(plan.changes.length, 3); // launcher, exclude, hook file
      await apply(plan.changes);
      assert.equal(git(root, 'status', '--porcelain'), '');
      assert.deepEqual((await part('copilot').plan(NODE, 'repo', r)).changes, []);
      git(root, 'add', '-f', '.github/hooks/whoprompted.local.json');
      git(root, 'commit', '-q', '-m', 'tracked');
      plan = await part('copilot').plan(NODE, 'repo', r);
      assert.match(plan.manual[0], /git tracks this file/);
      assert.deepEqual(plan.changes, []);
    });

    test("another tool's entries in the same file stay; refuses a file that is not plain JSON (#92)", async () => {
      put(personal(), JSON.stringify({ version: 1, hooks: { postToolUse: [{ type: 'command', bash: 'echo mine' }], preToolUse: [] } }));
      await apply((await part('copilot').plan(NODE, 'user')).changes);
      const data = JSON.parse(text(personal()));
      assert.equal(data.hooks.postToolUse.length, 2);
      assert.equal(data.hooks.postToolUse[0].bash, 'echo mine');
      put(personal(), '{ /* comment */ }');
      const plan = await part('copilot').plan(NODE, 'user');
      assert.deepEqual(plan.changes, []);
      assert.match(plan.manual[0], /not plain JSON/);
    });

    test('syncLauncher follows a new Node only for a launcher we wrote, never creates one, and leaves a foreign file alone (#92)', async () => {
      await syncLauncher(NODE);
      assert.equal(existsSync(LAUNCHER), false, 'never created without an approved setup');
      await apply((await part('copilot').plan(NODE, 'user')).changes);
      const other = tmp('node') + '/node';
      await syncLauncher(other);
      assert.equal(text(LAUNCHER), launcherFor(other));
      assert.equal(statSync(LAUNCHER).mode & 0o777, 0o755);
      writeFileSync(LAUNCHER, '#!/bin/sh\necho mine\n');
      await syncLauncher(NODE);
      assert.equal(text(LAUNCHER), '#!/bin/sh\necho mine\n');
      await syncLauncher('/bad"path');
      assert.equal(text(LAUNCHER), '#!/bin/sh\necho mine\n');
    });

    test('status: the launcher decides installed or broken for every file; the committed file is its own row (#92)', async () => {
      const root = repo();
      const r = await info(root);
      mkdirSync(join(HOME, '.copilot'));
      put(join(HOOK_HOME, 'hook.js'), '//');
      await apply([...(await part('copilot').plan(NODE, 'user')).changes, ...(await part('copilot').plan(NODE, 'commit', r)).changes.filter((c) => !c.file.endsWith('copilot.sh'))]);
      const rows = Object.fromEntries((await status(r)).filter((s) => s.id.startsWith('copilot')).map((s) => [s.id, s.state]));
      assert.deepEqual(rows, { 'copilot-user': 'installed', 'copilot-repo': 'not installed', 'copilot-shared': 'installed' });
      writeFileSync(LAUNCHER, launcherFor('/no/such/node'));
      const broken = (await status(r)).find((s) => s.id === 'copilot-user')!;
      assert.equal(broken.state, 'broken');
      assert.match(broken.detail, /is gone/);
    });

    test('Remove: our entry only; the committed file is a change the user will commit; uninstall (kindOf) never touches the committed file (#92 AC8)', async () => {
      const root = repo();
      const r = await info(root);
      put(personal(), JSON.stringify({ version: 1, hooks: { postToolUse: [{ type: 'command', bash: 'echo mine' }] } }));
      await apply((await part('copilot').plan(NODE, 'user')).changes);
      await apply((await part('copilot').plan(NODE, 'commit', r)).changes);
      const plan = await planRemove(['copilot-user', 'copilot-shared'], r);
      assert.equal(plan.changes.length, 2);
      assert.equal(plan.changes.find((c) => c.file.includes('.github'))!.commit, true);
      await apply(plan.changes);
      assert.deepEqual(JSON.parse(text(personal())).hooks.postToolUse, [{ type: 'command', bash: 'echo mine' }]);
      assert.equal(existsSync(join(root, '.github', 'hooks', 'whoprompted.json')), false, 'a file that held only our entry is deleted');
      assert.equal(kindOf(join(root, '.github', 'hooks', 'whoprompted.json')), undefined);
      assert.equal(kindOf(join(root, '.github', 'hooks', 'whoprompted.local.json')), 'copilot');
      assert.equal(kindOf(personal()), 'copilot');
    });
  });

  describe('offered claims (#18, ADR 0030)', () => {
    test('the first claim of an agent wins, later ones (also at the same moment) lose; each agent is its own file', async () => {
      assert.equal(hasOfferedFolder(), false);
      const results = await Promise.all([claim('codex'), claim('codex'), claim('codex'), claim('pi')]);
      assert.deepEqual(results.slice(0, 3).sort(), [false, false, true]);
      assert.equal(results[3], true);
      assert.equal(await claim('pi'), false);
      assert.ok(existsSync(join(OFFERED, 'codex')) && existsSync(join(OFFERED, 'pi')));
      assert.equal(statSync(join(OFFERED, 'codex')).size, 0);
      assert.equal(hasOfferedFolder(), true);
    });

    test('a home that cannot be written claims nothing: undefined, so no notice shows this start', async () => {
      writeFileSync(HOOK_HOME, 'a file where the folder should be');
      assert.equal(await claim('codex'), undefined);
    });
  });

  describe('Remove all data: what it finds and skips (#115 AC2, AC5, AC6, ADR 0031)', () => {
    const writeIndex = (...originals: string[]) => put(join(BACKUPS, 'index.json'), JSON.stringify(originals.map((original) => ({ original, time: '2026-12-01T00:00:00Z', created: true }))));
    const spool = (dir: string) => put(join(dir, 'whoprompted', 'pending', 'x.json'), '{}');

    test('the open repository and every recorded clone: spools and each worktree spool, only under a folder that holds HEAD', async () => {
      const a = repo();
      const b = repo();
      const c = repo();
      spool(join(a, '.git'));
      spool(join(b, '.git'));
      git(a, 'worktree', 'add', '-q', join(tmp('wt'), 'w1'), '-b', 'w1');
      const wt = join(a, '.git', 'worktrees', 'w1');
      spool(wt);
      // b is only in the backup index, via its git config and via its pre-commit script; c is in the index through .gitignore but has no spool
      writeIndex(join(b, '.git', 'config'), join(c, '.gitignore'));
      const found = await findSpools(await info(a));
      assert.deepEqual(found.skipped, []);
      assert.deepEqual(found.spools.sort(), [join(a, '.git', 'whoprompted'), join(wt, 'whoprompted'), join(b, '.git', 'whoprompted')].sort());
    });

    test('a script in the index names its clone through hooks/; a folder without HEAD (a fake commonDir, a `.git` file) is never touched', async () => {
      const b = repo();
      spool(join(b, '.git'));
      const fake = tmp('not-a-git-dir');
      spool(fake);
      writeIndex(join(b, '.git', 'hooks', 'pre-commit'));
      const found = await findSpools({ root: fake, commonDir: fake });
      assert.deepEqual(found.spools, [join(b, '.git', 'whoprompted')]);
      assert.ok(existsSync(join(fake, 'whoprompted')));
      // a worktree's `.git` is a file: skipped
      const wt = join(tmp('wt'), 'w');
      git(b, 'worktree', 'add', '-q', wt, '-b', 'w2');
      writeIndex(join(wt, '.gitignore'));
      assert.deepEqual((await findSpools()).spools, []);
    });

    test('nothing recorded and no open repository: nothing found; an absent or corrupt index is not an error', async () => {
      assert.deepEqual(await findSpools(), { spools: [], skipped: [] });
      put(join(BACKUPS, 'index.json'), '{not json');
      assert.deepEqual(await findSpools(), { spools: [], skipped: [] });
    });

    test('a spool that is, or sits under, a symlink is skipped and named, never listed for deletion', async () => {
      const a = repo();
      const b = repo();
      const keep = tmp('keep');
      put(join(keep, 'pending', 'x.json'), '{}');
      symlinkSync(keep, join(a, '.git', 'whoprompted')); // the spool itself is a link
      mkdirSync(join(b, '.git', 'worktrees', 'w'), { recursive: true });
      symlinkSync(keep, join(b, '.git', 'worktrees', 'w', 'whoprompted'));
      writeIndex(join(b, '.git', 'config'));
      const found = await findSpools(await info(a));
      assert.deepEqual(found.spools, []);
      assert.deepEqual(found.skipped.sort(), [join(a, '.git', 'whoprompted'), join(b, '.git', 'worktrees', 'w', 'whoprompted')].sort());
      assert.ok(existsSync(join(keep, 'pending', 'x.json')));
    });

    test('recorded hooks: a symlinked file is skipped with a reason, an unreadable one is skipped, a missing one and a committed Copilot file are ignored, the rest is planned', async () => {
      const root = repo();
      const settings = join(HOME, '.codex', 'hooks.json');
      await apply((await part('codex').plan(NODE, 'user')).changes);
      const real = tmp('real');
      put(join(real, 'hooks.json'), (await planRemove(['codex-user'])).changes[0].before!);
      mkdirSync(join(HOME, 'linked', '.codex'), { recursive: true });
      symlinkSync(join(real, 'hooks.json'), join(HOME, 'linked', '.codex', 'hooks.json'));
      mkdirSync(join(root, 'dir', 'hooks.json'), { recursive: true }); // not a regular file: refused before any read (#149)
      const committed = join(root, '.github', 'hooks', 'whoprompted.json');
      put(committed, '{}');
      put(
        join(BACKUPS, 'index.json'),
        JSON.stringify(
          [settings, join(HOME, 'linked', '.codex', 'hooks.json'), join(root, 'dir', 'hooks.json'), join(HOME, 'missing', 'hooks.json'), committed].map((original) => ({
            original,
            time: 't',
            created: false,
          })),
        ),
      );
      const { changes, skipped } = await planRemoveRecorded();
      assert.deepEqual(
        changes.map((c) => c.file),
        [settings],
      );
      const why = Object.fromEntries(skipped.map((s) => [s.file, s.why]));
      assert.match(why[join(HOME, 'linked', '.codex', 'hooks.json')], /symlink/);
      assert.match(why[join(root, 'dir', 'hooks.json')], /not a regular file, so it was not read/);
      assert.equal(Object.keys(why).length, 2);
      assert.equal(text(committed), '{}', 'a committed file is never planned');
    });
  });
});

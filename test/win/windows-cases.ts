// Run by test/v12-windows.test.ts in a child process whose `process.platform` is 'win32' from its first line (the code decides `win` once, at import).
// Only the platform answer is faked: `path` and the file system are the host's, so every path here is a host path (forward slashes), and the
// Windows-only branches that need a drive letter (Codex's `commandWindows`) are covered by a pure-function test in the parent instead.
import '../setup';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { agentFor } from '../../src/extension/agents';
import { claudeHasHook, stripClaude } from '../../src/extension/agents/claude-code';
import { COPILOT_PS_LINE, LAUNCHER, launcher } from '../../src/extension/agents/copilot';
import { findNode, launchOf, searchDirs } from '../../src/extension/node';
import { OPEN_COMMAND, registerOpenSession } from '../../src/extension/session';
import { reset, state, ui, Uri, workspace, type UiCall } from '../vscode-stub';
import { OFFERED } from '../../src/extension/offered';
import { registerOnboarding } from '../../src/extension/onboarding';
import { fileThere, hasFile, keepOutOfGit, mergeAdds } from '../../src/extension/setup';
import { applyChanges, HOOK_HOME, hookLine, planClaude, planRemove, status, syncLauncher, windowsPlan, type Repo } from '../../src/extension/install';
import { claudeFiles } from '../../src/extension/agents/claude-code';
import { git, put, repo, resetHome, tmp } from '../helpers';
import { HOME } from '../setup';

assert.equal(process.platform, 'win32', 'this file must run with the platform faked');
const HOOK = join(HOOK_HOME, 'hook.js');
const SYSTEM_ROOT = process.env.SystemRoot; // other cases here unset it; a child Node on a real Windows host needs it
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const claudeVersion = (v: string) => mkdirSync(join(HOME, '.local', 'share', 'claude', 'versions', v), { recursive: true });
const settings = () => claudeFiles()[0];
const hooksOf = (after: string) => JSON.parse(after).hooks.PostToolUse as { matcher: string; hooks: any[] }[];
/** A repository as Windows onboarding describes it: no git process, the git folder from the `.git` entry. */
const winRepo = (root: string, commonDir = join(root, '.git')): Repo => ({ root, commonDir });
const apply = async (changes: any[]) => {
  const r = await applyChanges(changes);
  assert.deepEqual(r.failed, []);
};

describe('Claude Code on Windows (#96, ADR 0032)', () => {
  beforeEach(resetHome);

  test('Claude Code 2.1.139 or newer: the exec form, node as the command and the stable hook copy as its argument, both with forward slashes; no shell (AC1, AC4)', async () => {
    claudeVersion('2.1.150');
    const plan = await planClaude(NODE, 'user');
    assert.deepEqual(plan.manual, []);
    assert.deepEqual(hooksOf(plan.changes[0].after), [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'C:/Program Files/nodejs/node.exe', args: [HOOK.replace(/\\/g, '/')] }] }]);
    assert.ok(HOOK.replace(/\\/g, '/').includes('/.whoprompted/hook.js'), 'the stable copy, never the extension folder');
    await apply(plan.changes);
    assert.ok(claudeHasHook(readFileSync(settings(), 'utf8')));
    assert.deepEqual((await planClaude(NODE, 'user')).changes, [], 'a second run has nothing to change');
  });

  test('older than 2.1.139, an unreadable version, no install found, or any one install (by a different route) that is older: the Git Bash line, still on the stable copy (AC2)', async () => {
    const line = hookLine('C:/Program Files/nodejs/node.exe', false, HOOK.replace(/\\/g, '/'));
    for (const setup of [
      () => claudeVersion('2.1.100'),
      () => {},
      () => (claudeVersion('2.1.150'), mkdirSync(join(HOME, '.vscode', 'extensions', 'anthropic.claude-code-2.0.9'), { recursive: true })),
      () => claudeVersion('not-a-version'),
    ]) {
      resetHome();
      setup();
      const plan = await planClaude(NODE, 'user');
      assert.deepEqual(hooksOf(plan.changes[0].after)[0].hooks, [{ type: 'command', command: line }]);
    }
    assert.match(line, /^\[ -f "[^"]+\/\.whoprompted\/hook\.js" \] && \[ -x "C:\/Program Files\/nodejs\/node\.exe" \] && "C:\/Program Files\/nodejs\/node\.exe" "[^"]+hook\.js" \|\| true$/);
  });

  test('the Claude Code installs are found from files only: a VS Code extension folder, an npm package version; `claude` is never run (AC2)', async () => {
    mkdirSync(join(HOME, '.vscode', 'extensions', 'anthropic.claude-code-2.1.200-win32-x64'), { recursive: true });
    assert.equal(hooksOf((await planClaude(NODE, 'user')).changes[0].after)[0].hooks[0].args?.length, 1, 'new enough: exec form');
    mkdirSync(join(HOME, '.vscode', 'extensions', 'anthropic.claude-code-2.0.5'), { recursive: true });
    rmDir(join(HOME, '.vscode', 'extensions', 'anthropic.claude-code-2.1.200-win32-x64'));
    assert.equal(hooksOf((await planClaude(NODE, 'user')).changes[0].after)[0].hooks[0].args, undefined, 'the only one found is older: Git Bash line');
    resetHome();
    process.env.APPDATA = join(HOME, 'AppData', 'Roaming');
    put(join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'package.json'), '{"version":"2.1.145"}');
    assert.equal(hooksOf((await planClaude(NODE, 'user')).changes[0].after)[0].hooks[0].args?.length, 1);
    delete process.env.APPDATA;
  });

  test('the exec form has no shell, so a quote in the Node.js path is not a problem; the Git Bash line refuses it with the manual step (AC1, AC2)', async () => {
    claudeVersion('2.1.150');
    assert.equal((await planClaude('C:\\odd"dir\\node.exe', 'user')).changes.length, 1);
    resetHome();
    const plan = await planClaude('C:\\odd"dir\\node.exe', 'user');
    assert.deepEqual(plan.changes, []);
    assert.match(plan.manual.join('\n'), /the Node\.js path has characters a shell line cannot hold safely/);
  });

  test('a plain home folder: the Git Bash line is written for an older Claude Code, no manual step (AC4)', async () => {
    claudeVersion('2.1.100');
    const plan = await planClaude(NODE, 'user');
    assert.deepEqual(plan.manual, []);
    assert.equal(plan.changes.length, 1);
  });

  test('a hook whose Node.js is gone (an absolute .exe that does not exist) is replaced, and status says it cannot run (AC7)', async () => {
    claudeVersion('2.1.150');
    const gone = join(tmp('gone'), 'node.exe');
    put(settings(), JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: gone, args: [HOOK] }] }] } }));
    const rows = (await status(undefined, () => false)).filter((r) => r.id === 'claude-user');
    assert.equal(rows[0].state, 'broken');
    const plan = await planClaude(NODE, 'user');
    const entries = hooksOf(plan.changes[0].after);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].hooks[0].command, 'C:/Program Files/nodejs/node.exe');
  });

  test('a hook added by hand under the old manual steps (a versioned extension folder) is shown, replaced by setup and not left running twice; Remove takes it out (AC9)', async () => {
    claudeVersion('2.1.150');
    const legacy = 'C:\\Users\\me\\.vscode\\extensions\\prakashsewani.whoprompted-1.1.0\\dist\\hook.js';
    const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
    const text = JSON.stringify({ hooks: { PostToolUse: [mine, { matcher: 'Edit|Write', hooks: [{ type: 'command', command: `"C:/node/node.exe" "${legacy}"` }] }] } });
    put(settings(), text);
    assert.ok(claudeHasHook(text), 'setup and status see it');
    const plan = await planClaude(NODE, 'user');
    const list = hooksOf(plan.changes[0].after);
    assert.equal(list.length, 2);
    assert.deepEqual(list[0], mine);
    assert.ok(!JSON.stringify(list).includes('whoprompted-1.1.0'));
    const removed = JSON.parse(stripClaude(text)!);
    assert.deepEqual(removed.hooks.PostToolUse, [mine]);
  });

  test("Remove takes out only WhoPrompted's exec-form entry after a diff, and keeps the user's own hooks (AC7)", async () => {
    claudeVersion('2.1.150');
    const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
    put(settings(), JSON.stringify({ model: 'x', hooks: { PostToolUse: [mine] } }));
    await apply((await planClaude(NODE, 'user')).changes);
    const plan = await planRemove(['claude-user']);
    assert.equal(plan.changes.length, 1);
    assert.deepEqual(JSON.parse(plan.changes[0].after), { model: 'x', hooks: { PostToolUse: [mine] } });
    assert.ok(!plan.manual.join('\n').includes('settings') && !plan.manual.join('\n').includes('PostToolUse'), 'Claude Code is no manual step; only the git hook line is');
  });

  test("without git: no git process runs; the repository-only file is kept out of git through info/exclude, a tracked one is refused, a linked worktree uses the main clone's exclude (AC3)", async () => {
    claudeVersion('2.1.150');
    const log = join(tmp('gitlog'), 'calls');
    const real = (await import('node:child_process')).execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const shim = tmp('shim');
    writeFileSync(join(shim, 'git'), `#!/bin/sh\necho "$@" >> "${log}"\nexec "${real}" "$@"\n`);
    chmodSync(join(shim, 'git'), 0o755);
    const root = repo({ 'a.txt': 'a\n' });
    const tracked = repo({ 'a.txt': 'a\n', '.claude/settings.local.json': '{}\n' });
    const wt = join(tmp('wt'), 'linked');
    git(root, 'worktree', 'add', '-q', '-b', 'side', wt);
    const saved = process.env.PATH;
    process.env.PATH = `${shim}:${saved}`; // from here on a git call would be logged
    let plan, refused, linked;
    try {
      plan = await planClaude(NODE, 'repo', winRepo(root));
      refused = await planClaude(NODE, 'repo', winRepo(tracked));
      linked = await planClaude(NODE, 'repo', winRepo(wt, join(root, '.git', 'worktrees', 'linked')));
    } finally {
      process.env.PATH = saved;
    }
    assert.equal(existsSync(log), false, 'setup started no git process');
    assert.deepEqual(plan.manual, []);
    assert.equal(plan.changes.length, 2);
    const exclude = plan.changes.find((c) => c.file === join(root, '.git', 'info', 'exclude'))!;
    assert.match(exclude.after, /^\/\.claude\/settings\.local\.json$/m);
    assert.equal(plan.changes.find((c) => c.file === join(root, '.claude', 'settings.local.json'))!.needs, exclude, 'the hook is written only if the exclude line was');
    await apply(plan.changes);
    assert.equal(git(root, 'status', '--porcelain'), '');
    assert.deepEqual(refused.changes, []);
    assert.match(refused.manual.join('\n'), /git tracks this file/);
    assert.deepEqual(linked.manual, []);
    assert.ok(
      linked.changes.some((c) => c.file === join(root, '.git', 'info', 'exclude')),
      "the exclude line goes into the main clone's info/exclude",
    );
    assert.ok(!linked.changes.some((c) => c.file.includes('worktrees')), "nothing inside the worktree's own git folder");
  });

  test('the index check refuses when it cannot tell: version 4, a short or foreign header and an unreadable index refuse; versions 2 and 3 and no index behave as before (#147)', async () => {
    claudeVersion('2.1.150');
    // Real git builds the indexes, so version 4's prefix compression is real: files that share a long prefix with their neighbours.
    const withIndex = (version: number, files: Record<string, string>) => {
      const root = repo({ 'a.txt': 'a\n', ...files });
      git(root, 'update-index', '--index-version', String(version));
      return root;
    };
    const tracked = { '.claude/settings.json': '{}\n', '.claude/settings.local.json': '{}\n' };
    const run = async (root: string) => planClaude(NODE, 'repo', winRepo(root));
    const unsure = /could not check whether this file is tracked by git/;
    for (const v of [2, 3]) {
      const t = await run(withIndex(v, tracked));
      assert.match(t.manual.join('\n'), /git tracks this file/, `version ${v} tracked`);
      assert.deepEqual(t.changes, []);
      const u = await run(withIndex(v, {}));
      assert.deepEqual(u.manual, [], `version ${v} untracked`);
      assert.equal(u.changes.length, 2);
    }
    for (const files of [tracked, {}]) {
      const r = await run(withIndex(4, files));
      assert.match(r.manual.join('\n'), unsure, 'version 4 refuses whether or not the file is tracked');
      assert.doesNotMatch(r.manual.join('\n'), /git tracks this file/);
      assert.deepEqual(r.changes, []);
    }
    const bad = (bytes: (index: Buffer) => Buffer) => {
      const root = withIndex(2, {});
      const file = join(root, '.git', 'index');
      writeFileSync(file, bytes(readFileSync(file)));
      return root;
    };
    const header = (index: Buffer, version: number, sig = 'DIRC') => {
      const copy = Buffer.from(index);
      copy.write(sig, 0, 'latin1');
      copy.writeUInt32BE(version, 4);
      return copy;
    };
    for (const root of [bad((i) => i.subarray(0, 8)), bad((i) => header(i, 2, 'XXXX')), bad((i) => header(i, 5)), bad((i) => header(i, 1)), bad(() => Buffer.alloc(0))])
      assert.match((await run(root)).manual.join('\n'), unsure);
    const dir = withIndex(2, {});
    rmSync(join(dir, '.git', 'index'));
    mkdirSync(join(dir, '.git', 'index')); // unreadable as a file (EISDIR)
    assert.match((await run(dir)).manual.join('\n'), unsure);
    const none = withIndex(2, {});
    rmSync(join(none, '.git', 'index'));
    const n = await run(none);
    assert.deepEqual(n.manual, [], 'a missing index is not an error');
    assert.equal(n.changes.length, 2);
    // The same reason for the other agents that offer repository scope on Windows (AC4). Copilot goes through its own plan.
    // A host-absolute Node path, as in the Copilot cases below: Copilot refuses one the host does not see as absolute.
    const copilot = await agentFor('copilot')!.setup!.plan(join(HOME, 'Program Files', 'nodejs', 'node.exe'), 'repo', winRepo(withIndex(4, {})));
    assert.match(copilot.manual.join('\n'), unsure, 'copilot');
    assert.deepEqual(copilot.changes, []);
    // Codex's plan refuses earlier on a POSIX host (its Windows line needs drive-letter paths for SystemRoot and the hook copy, and
    // HOOK_HOME is the host's), so it never reaches the index check there: check the shared function it calls, with Codex's own file.
    const codex = await keepOutOfGit(winRepo(withIndex(4, {})), '.codex/hooks.json', 'git tracks this file');
    assert.ok('why' in codex, 'codex');
    assert.match(codex.why, unsure, 'codex');
  });

  test('a repository whose git folder is a network or device path is refused before anything is read (AC3)', async () => {
    claudeVersion('2.1.150');
    for (const commonDir of ['//evil-host/share/.git', '\\\\evil-host\\share\\.git', '\\\\?\\UNC\\evil\\share']) {
      const plan = await planClaude(NODE, 'repo', winRepo(tmp('r'), commonDir));
      assert.deepEqual(plan.changes, [], commonDir);
      assert.match(plan.manual.join('\n'), /network or device path/, commonDir);
    }
  });

  test('Git Bash form with a Node.js path holding `$`: reason, both fixes, the no-shell entry only for 2.1.139 or later, no shell line (#153 AC3, AC5)', async () => {
    for (const v of ['2.1.100', undefined]) {
      resetHome();
      if (v) claudeVersion(v);
      for (const scope of ['user', 'repo'] as const) {
        const plan = await planClaude('C:\\a$b\\node.exe', scope, scope === 'repo' ? winRepo(repo()) : undefined);
        assert.deepEqual(plan.changes, []);
        assert.equal(plan.manual.length, 1);
        const t = plan.manual[0];
        assert.match(t, /Node\.js path has characters a shell line cannot hold safely: `\$` or a backtick/);
        assert.match(t, /Install Node\.js at a path without them, or update Claude Code to 2\.1\.139 or later, then run setup again/);
        assert.match(t, /works only with Claude Code 2\.1\.139 or later/);
        assert.ok(t.includes('"args"') && !t.includes('[ -f'), 'the no-shell entry, no guard line');
      }
    }
  });

  test('a normal Node.js path is not refused in the Git Bash form (#153 AC6)', async () => {
    claudeVersion('2.1.100');
    const plan = await planClaude(NODE, 'user');
    assert.deepEqual(plan.manual, []);
    assert.equal(plan.changes.length, 1);
    assert.ok(hooksOf(plan.changes[0].after)[0].hooks[0].command.includes('"C:/Program Files/nodejs/node.exe"'));
  });

  test('windowsPlan is only the git step and the ignore lines now: Claude Code is no manual step (ADR 0032)', () => {
    const plan = windowsPlan('C:/node.exe', HOOK, undefined, winRepo(tmp('r')));
    assert.ok(!plan.manual.join('\n').includes('Claude Code hook'));
    assert.match(plan.manual.join('\n'), /Git hook \(this clone\)/);
  });
});

describe('GitHub Copilot on Windows (#131, ADR 0033)', () => {
  beforeEach(resetHome);
  const part = () => agentFor('copilot')!.setup!;
  const NODE_OK = join(HOME, 'Program Files', 'nodejs', 'node.exe'); // a host-absolute path with a space: `isAbsolute` is the host's

  test('the personal scope: a launcher that is one Node path and our mark, and a hook file holding both the bash and the powershell command (AC1, AC3, AC5)', async () => {
    const plan = await part().plan(NODE_OK, 'user');
    assert.equal(plan.changes[0].file, LAUNCHER);
    assert.equal(LAUNCHER, join(HOOK_HOME, 'copilot.node'));
    assert.equal(plan.changes[0].after, launcher(NODE_OK));
    assert.equal(plan.changes[0].after.split('\n')[0], NODE_OK, 'line 1 is the Node path');
    const entry = JSON.parse(plan.changes[1].after).hooks.postToolUse[0];
    assert.equal(entry.powershell, COPILOT_PS_LINE);
    assert.match(entry.bash, /copilot\.sh/);
    assert.equal(entry.timeoutSec, 10);
    await apply(plan.changes);
    assert.deepEqual((await part().plan(NODE_OK, 'user')).changes, [], 'set up twice changes nothing');
  });

  test('the PowerShell line obeys the rules that keep it working in Windows PowerShell 5.1 and PowerShell 7: no script file, no $input, no double quotes, no && or ||, silent exit 0 (AC3, AC6)', () => {
    assert.ok(!COPILOT_PS_LINE.includes('"'));
    assert.ok(!/\$input|\|\||&&/.test(COPILOT_PS_LINE));
    assert.ok(COPILOT_PS_LINE.endsWith('exit 0'));
    assert.match(COPILOT_PS_LINE, /^\$ErrorActionPreference = 'Stop'; try \{/);
    assert.ok(COPILOT_PS_LINE.includes('} catch { }; exit 0'), 'every failure is swallowed');
    assert.match(COPILOT_PS_LINE, /\$env:USERPROFILE \+ '\\\.whoprompted'/);
    assert.ok(!/[A-Za-z]:\\|\/Users\/|\/home\//.test(COPILOT_PS_LINE), 'nothing from this machine: it reads the home folder at run time');
    // it only runs hook.js when both the Node path read from copilot.node and hook.js exist
    assert.match(COPILOT_PS_LINE, /Test-Path -LiteralPath \$n\) -and \(Test-Path -LiteralPath \(\$d \+ '\\hook\.js'\)\)/);
  });

  test('a Node.js path that is a network or device path, or holds a line break, is refused with the reason; a path with spaces is fine (AC3)', async () => {
    for (const bad of ['//host/share/node.exe', '\\\\host\\share\\node.exe', '\\\\?\\C:\\node.exe', join(HOME, 'node\n.exe')]) {
      const plan = await part().plan(bad, 'user');
      assert.deepEqual(plan.changes, [], JSON.stringify(bad));
      assert.match(plan.manual.join('\n'), /the Node\.js path is a network or device path/);
    }
    assert.ok((await part().plan(join(HOME, 'Jo Smith', 'node.exe'), 'user')).changes.length);
  });

  test('a committed file written by 1.1.0 (bash only) gets only the powershell field, in place, marked as a file you will commit; every other hook and the bash line stay (AC7)', async () => {
    const root = repo();
    const file = join(root, '.github', 'hooks', 'whoprompted.json');
    const other = { type: 'command', bash: 'echo mine', timeoutSec: 3 };
    const old = { type: 'command', bash: '[ -x "$HOME/.whoprompted/copilot.sh" ] && "$HOME/.whoprompted/copilot.sh" || true', timeoutSec: 10 };
    put(file, JSON.stringify({ version: 1, hooks: { postToolUse: [other, old], sessionStart: [{ type: 'command', bash: 'echo hi' }] } }, null, 2) + '\n');
    await apply((await part().plan(NODE_OK, 'user')).changes); // the launcher exists, so only the file is left to judge
    const plan = await part().plan(NODE_OK, 'commit', winRepo(root));
    const c = plan.changes.find((x) => x.file === file)!;
    assert.ok(c);
    assert.equal(c.commit, true);
    assert.match(c.label, /a file you will commit and share with your team/);
    const after = JSON.parse(c.after);
    assert.deepEqual(after.hooks.postToolUse, [other, { ...old, powershell: COPILOT_PS_LINE }]);
    assert.deepEqual(after.hooks.sessionStart, [{ type: 'command', bash: 'echo hi' }]);
    const rows = (await status(winRepo(root), () => false)).filter((r) => r.id === 'copilot-shared');
    assert.equal(rows[0].state, 'broken');
    assert.match(rows[0].detail, /no working Windows command.*choose setup for this scope again to add it \(you will commit the change\)/i);
    await apply([c]);
    assert.deepEqual((await part().plan(NODE_OK, 'commit', winRepo(root))).changes, [], 'now set up on Windows');
  });

  test('syncLauncher follows a moved Node.js on Windows, never creates the file, and never touches a file that is not ours (AC4)', async () => {
    await syncLauncher(NODE_OK);
    assert.equal(existsSync(LAUNCHER), false, 'only an approved setup creates it');
    put(LAUNCHER, launcher(NODE_OK));
    const moved = join(HOME, 'New', 'node.exe');
    await syncLauncher(moved);
    assert.equal(readFileSync(LAUNCHER, 'utf8'), launcher(moved));
    put(LAUNCHER, 'not ours\n');
    await syncLauncher(join(HOME, 'Other', 'node.exe'));
    assert.equal(readFileSync(LAUNCHER, 'utf8'), 'not ours\n');
    put(LAUNCHER, launcher(NODE_OK));
    await syncLauncher('\\\\host\\share\\node.exe');
    assert.equal(readFileSync(LAUNCHER, 'utf8'), launcher(NODE_OK), 'a network path is never written');
  });

  test('status on Windows says why Copilot cannot run: no launcher, a gone Node.js (AC8)', async () => {
    const rows = async () => (await status(undefined, () => false)).filter((r) => r.id === 'copilot-user');
    const gone = join(HOME, 'gone', 'node.exe');
    await apply((await part().plan(gone, 'user')).changes);
    assert.ok((await rows())[0].detail.includes(`the Node.js the launcher points to (${gone}) is gone`));
    rmSync(LAUNCHER);
    assert.match((await rows())[0].detail, /no launcher on this machine yet/);
  });

  test("Remove takes out only WhoPrompted's entry after a diff; the launcher stays for the uninstall (AC9)", async () => {
    await apply((await part().plan(NODE_OK, 'user')).changes);
    const personal = JSON.parse(readFileSync(join(HOME, '.copilot', 'hooks', 'whoprompted.json'), 'utf8'));
    personal.hooks.postToolUse.push({ type: 'command', bash: 'echo mine' });
    writeFileSync(join(HOME, '.copilot', 'hooks', 'whoprompted.json'), JSON.stringify(personal, null, 2) + '\n');
    const plan = await planRemove(['copilot-user']);
    assert.equal(plan.changes.length, 1);
    assert.deepEqual(JSON.parse(plan.changes[0].after).hooks.postToolUse, [{ type: 'command', bash: 'echo mine' }]);
  });
});

describe('Codex CLI on Windows without a drive-letter path (#132, ADR 0034)', () => {
  beforeEach(resetHome);

  test('with no safe command line the plan writes nothing and says why; there is no JSON to copy, since it would not run (AC3)', async () => {
    process.env.SystemRoot = 'C:\\Windows';
    try {
      const plan = await agentFor('codex')!.setup!.plan('/not/a/drive/node.exe', 'user');
      assert.deepEqual(plan.changes, []);
      const text = plan.manual.join('\n');
      assert.match(text, /Not changed automatically \(the Node\.js path is not on a drive letter/);
      assert.ok(!text.includes('PostToolUse'), 'no command known not to run is offered');
      assert.equal(existsSync(join(HOME, '.codex', 'hooks.json')), false);
    } finally {
      delete process.env.SystemRoot;
    }
  });
});

function rmDir(p: string) {
  rmSync(p, { recursive: true, force: true });
}

describe('Open session on Windows (#97, ADR 0035): an agent starts only as its own .exe, or as a script under a Node.js that fits, never as a .cmd', () => {
  const PKG = '@anthropic-ai/claude-code';
  const savedPath = process.env.PATH;
  beforeEach(() => {
    resetHome();
    reset();
    delete process.env.CLAUDE_CONFIG_DIR;
  });
  const onPath = (...dirs: string[]) => (process.env.PATH = dirs.join(':'));
  const exe = (dir: string, name: string, body = '#!/bin/sh\n') => {
    const p = join(dir, name);
    put(p, body);
    chmodSync(p, 0o755);
    return p;
  };
  const fakeNode = (dir: string, version: string) => exe(dir, 'node.exe', `#!/bin/sh\necho ${version}\n`);
  /** An npm install: <dir>/claude.cmd in front of <dir>/node_modules/<pkg>, whose package.json names `bin`. */
  const npmInstall = (dir: string, bin: unknown, extra: object = {}) => {
    put(join(dir, 'claude.cmd'), '@echo off\r\n');
    put(join(dir, 'node_modules', ...PKG.split('/'), 'package.json'), JSON.stringify({ name: PKG, bin, ...extra }));
  };
  const pkgDir = (dir: string) => join(dir, 'node_modules', ...PKG.split('/'));

  test('a claude.exe on PATH, and in the installer folder ~/.local/bin for tools only, is started directly (AC3)', async () => {
    const dir = tmp('bin');
    const p = exe(dir, 'claude.exe');
    onPath(dir);
    assert.deepEqual(await launchOf('claude', PKG), { program: p, args: [] });
    process.env.PATH = savedPath;
    const local = exe(join(HOME, '.local', 'bin'), 'claude.exe');
    onPath(tmp('empty'));
    assert.deepEqual(await launchOf('claude', PKG), { program: local, args: [] });
    assert.ok(searchDirs(true).includes(join(HOME, '.local', 'bin')));
    assert.ok(!searchDirs().includes(join(HOME, '.local', 'bin')), 'never searched for Node.js or git');
  });

  test("an npm .cmd shim is never started: the .exe named by the fixed package's own `bin` is (AC3)", async () => {
    const dir = tmp('npm');
    npmInstall(dir, { claude: 'bin/claude.exe' });
    const target = exe(join(pkgDir(dir), 'bin'), 'claude.exe');
    onPath(dir);
    assert.deepEqual(await launchOf('claude', PKG), { program: target, args: [] });
    rmSync(pkgDir(dir), { recursive: true });
    npmInstall(dir, 'bin/claude.exe'); // `bin` as a plain string works too
    exe(join(pkgDir(dir), 'bin'), 'claude.exe');
    assert.equal((await launchOf('claude', PKG))?.program, target);
  });

  test("a script under a shim runs with a node.exe that meets the package's engines; too old, or none: it cannot be started (AC3, pi needs 22.19)", async () => {
    const dir = tmp('npm');
    npmInstall(dir, { claude: 'cli.js' }, { engines: { node: '>=22.19.0' } });
    put(join(pkgDir(dir), 'cli.js'), '// script\n');
    const nodes = tmp('nodes');
    fakeNode(nodes, 'v22.10.0');
    onPath(dir, nodes);
    assert.equal(await launchOf('claude', PKG), undefined, 'a Node.js older than the minimum');
    fakeNode(nodes, 'v22.20.0');
    assert.deepEqual(await launchOf('claude', PKG), { program: join(nodes, 'node.exe'), args: [join(pkgDir(dir), 'cli.js')] });
    rmSync(join(nodes, 'node.exe'));
    assert.equal(await launchOf('claude', PKG), undefined, 'no Node.js at all');
    put(join(pkgDir(dir), 'cli.exe.txt'), '');
  });

  test('a `bin` that leaves the package (a path, or a link inside it), a wrong type or no package folder starts nothing (AC3, never a .cmd)', async () => {
    const dir = tmp('npm');
    const outside = exe(tmp('outside'), 'evil.exe');
    for (const bin of ['../../../../evil.exe', outside, { claude: '../../../../evil.exe' }, { other: 'bin/claude.exe' }, 5, null, ['x']]) {
      rmSync(join(dir, 'node_modules'), { recursive: true, force: true });
      npmInstall(dir, bin);
      exe(join(pkgDir(dir), 'bin'), 'claude.exe');
      onPath(dir);
      const r = await launchOf('claude', PKG);
      assert.ok(!r || r.program !== outside, JSON.stringify(bin));
      if (typeof bin !== 'string' || bin.startsWith('..') || bin === outside) assert.equal(r?.program === join(pkgDir(dir), 'bin', 'claude.exe'), false, JSON.stringify(bin));
    }
    // a link inside the package that points out of it
    rmSync(join(dir, 'node_modules'), { recursive: true, force: true });
    npmInstall(dir, { claude: 'bin/claude.exe' });
    mkdirSync(join(pkgDir(dir), 'bin'), { recursive: true });
    symlinkSync(outside, join(pkgDir(dir), 'bin', 'claude.exe'));
    assert.equal(await launchOf('claude', PKG), undefined);
    // no package next to the shim
    const bare = tmp('bare');
    put(join(bare, 'claude.cmd'), '@echo off\r\n');
    onPath(bare);
    assert.equal(await launchOf('claude', PKG), undefined);
  });

  test("the first hit in the search order is what the user's shell would run: an earlier .cmd wins over a later .exe; a network folder on PATH is skipped (AC3)", async () => {
    const first = tmp('first');
    const second = tmp('second');
    put(join(first, 'claude.cmd'), '@echo off\r\n'); // no package: cannot be started
    exe(second, 'claude.exe');
    onPath('//evil-host/share/bin', first, second);
    assert.equal(await launchOf('claude', PKG), undefined);
    rmSync(join(first, 'claude.cmd'));
    assert.equal((await launchOf('claude', PKG))?.program, join(second, 'claude.exe'));
  });

  describe('the click', () => {
    const ID = '3f9a1c2e-1111-4222-8333-444455556666';
    const open = (arg: unknown, ...rest: unknown[]) => {
      registerOpenSession({ repoFor: () => undefined } as never, { subscriptions: [] } as never);
      return state.commands.get(OPEN_COMMAND)!(arg, ...rest);
    };
    const transcript = () => put(join(HOME, '.claude', 'projects', '-p', `${ID}.jsonl`), '{}\n');

    test('claude.exe: a transient terminal with shellPath and arguments, no shell, no sendText (AC2, AC3, AC10)', async () => {
      const dir = tmp('bin');
      const p = exe(dir, 'claude.exe');
      onPath(dir);
      transcript();
      await open(ID.toUpperCase());
      assert.equal(state.terminals.length, 1);
      const { options } = state.terminals[0];
      assert.equal(options.shellPath, p);
      assert.deepEqual(options.shellArgs, ['--resume', ID]);
      assert.equal(options.isTransient, true);
      assert.equal('sendText' in options, false);
    });

    test('only a claude.cmd: nothing starts, one message says the command cannot be started safely and offers the ID (AC6)', async () => {
      const dir = tmp('bin');
      put(join(dir, 'claude.cmd'), '@echo off\r\n');
      onPath(dir);
      transcript();
      state.warningAnswer = 'Copy session ID';
      await open(ID);
      assert.equal(state.terminals.length, 0);
      assert.match(state.warnings[0].message, /The Claude Code command \(claude\) was not found, or cannot be started safely from the editor\. Nothing was opened or installed\./);
      assert.equal(state.clipboard, ID);
    });

    test('a sessions folder or a file on a network or device path cannot be checked and is never stat\'ed: the answer is "could not check", so nothing opens (AC5)', async () => {
      for (const unc of ['//evil-host/share/claude/projects', '\\\\evil-host\\share\\projects', '\\\\?\\UNC\\evil\\share']) {
        assert.equal(await hasFile(unc, 1, () => true), undefined, unc);
        assert.equal(await fileThere(unc), undefined, unc);
      }
      assert.equal(await hasFile(join(HOME, 'no-such-folder'), 1, () => true), false, 'a missing local folder is "not found", not "could not check"');
    });
  });
});

describe('Node.js is found on Windows the way it is elsewhere (#96 AC6)', () => {
  const saved = { ...process.env };
  beforeEach(() => resetHome());
  const restore = () => {
    for (const k of ['PATH', 'ProgramFiles', 'LOCALAPPDATA', 'APPDATA', 'FNM_DIR']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };

  test('PATH first (a temporary fnm shell folder dropped), then Program Files, Volta, scoop and fnm; node.exe 18 or newer is taken, an older one is not', async () => {
    try {
      const files = tmp('pf');
      const volta = tmp('local');
      const fnmRoot = tmp('fnm');
      const multishell = join(tmp('ms'), 'fnm_multishells', '1234_5678');
      mkdirSync(multishell, { recursive: true });
      Object.assign(process.env, { PATH: [multishell, 'relative/ignored'].join(':'), ProgramFiles: files, LOCALAPPDATA: volta, FNM_DIR: fnmRoot });
      mkdirSync(join(fnmRoot, 'node-versions', 'v20.1.0', 'installation'), { recursive: true });
      mkdirSync(join(fnmRoot, 'node-versions', 'v22.3.0', 'installation'), { recursive: true });
      const dirs = searchDirs();
      assert.ok(!dirs.includes(multishell), 'a per-shell fnm folder goes stale');
      for (const d of [join(files, 'nodejs'), join(volta, 'Volta', 'bin'), join(HOME, 'scoop', 'apps', 'nodejs', 'current')]) assert.ok(dirs.includes(d), d);
      assert.ok(dirs.indexOf(join(fnmRoot, 'node-versions', 'v22.3.0', 'installation')) < dirs.indexOf(join(fnmRoot, 'node-versions', 'v20.1.0', 'installation')), 'newest fnm version first');
      const nodes = (dir: string, v: string) => {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'node.exe'), `#!/bin/sh\necho ${v}\n`);
        chmodSync(join(dir, 'node.exe'), 0o755);
      };
      nodes(join(files, 'nodejs'), 'v16.20.0');
      assert.equal(await findNode(), undefined, 'older than 18 is skipped');
      nodes(join(volta, 'Volta', 'bin'), 'v20.11.0');
      assert.deepEqual(await findNode(), { path: join(volta, 'Volta', 'bin', 'node.exe'), version: 'v20.11.0' });
    } finally {
      restore();
    }
  });
});

// The hook path is fixed at import, so a home folder with `$` needs its own process: this file runs again with that home, only the cases named `unsafe home` (#146).
describe('Claude Code on Windows, unsafe home folder (#146)', () => {
  if (process.env.WP_TEST_HOME_NAME) {
    beforeEach(resetHome);
    const text = (p: { manual: string[] }) => p.manual.join('\n');
    const OLD = ['2.1.100', undefined]; // an older version, and an unknown one

    test('unsafe home: the Git Bash form is refused for both scopes with one manual step that holds no shell line (AC1, AC2)', async () => {
      assert.ok(HOME.includes('$'), HOME);
      for (const v of OLD) {
        resetHome();
        if (v) claudeVersion(v);
        for (const scope of ['user', 'repo'] as const) {
          const plan = await planClaude(NODE, scope, scope === 'repo' ? winRepo(repo()) : undefined);
          assert.deepEqual(plan.changes, [], `${v} ${scope}`);
          assert.equal(plan.manual.length, 1);
          const t = text(plan);
          assert.match(t, /the home folder path has characters a shell line cannot hold safely/);
          assert.match(t, /Update Claude Code to 2\.1\.139 or later and run setup again/);
          assert.ok(!t.includes('[ -f'), 'no guard line');
          assert.ok(!t.includes('$HOME'), 'no shell line');
          assert.ok(t.includes('"args"'), 'the no-shell entry');
        }
      }
    });

    test('unsafe home: both paths unsafe gives the home folder step only, once (AC6)', async () => {
      const plan = await planClaude('C:\\odd"dir\\node.exe', 'user');
      assert.equal(plan.manual.length, 1);
      assert.match(text(plan), /home folder path/);
      assert.ok(!/Node\.js path/.test(text(plan)));
    });

    test('unsafe home: Claude Code 2.1.139 or later is set up automatically, as today (AC3)', async () => {
      claudeVersion('2.1.150');
      const plan = await planClaude(NODE, 'user');
      assert.deepEqual(plan.manual, []);
      assert.equal(plan.changes.length, 1);
    });
  } else {
    test('the cases for a home folder with a dollar sign pass in their own process', () => {
      const env: NodeJS.ProcessEnv = { ...process.env, WP_TEST_HOME_NAME: 'ho$me1' };
      if (SYSTEM_ROOT) env.SystemRoot = SYSTEM_ROOT;
      delete env.NODE_TEST_CONTEXT;
      const r = spawnSync(process.execPath, ['--test-name-pattern=unsafe home', process.argv[1]], { encoding: 'utf8', timeout: 120_000, env });
      const passed = Number(/^(?:ℹ|#) pass (\d+)/m.exec(r.stdout)?.[1] ?? 0);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.equal(passed, 3, r.stdout);
    });
  }
});

// #150, ADR 0040: a Node path in a repository's own hook entry is judged by a walk that never follows a link inside the repository. Host paths here (POSIX links); short
// 8.3 names, junctions and substituted drives are confirmed on a real Windows machine under #127.
describe('a repository hook entry whose Node.js path leads into the repository is never touched (#150)', () => {
  beforeEach(resetHome);
  const exe = (p: string) => (put(p, '#!/bin/sh\n'), chmodSync(p, 0o755), p);
  const entry = (node: string) => ({ matcher: 'Edit|Write', hooks: [{ type: 'command', command: node, args: [HOOK] }] });
  const claudeRepo = (root: string, node: string) => put(join(root, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PostToolUse: [entry(node)] } }));
  const row = async (root: string, id = 'claude-repo') => (await status(winRepo(root), () => false)).find((r) => r.id === id)!;

  test('a path inside the repository, or behind a link the repository commits, is "check by hand" with a reason, never installed or broken (AC1, AC2)', async () => {
    put(HOOK, '//');
    const root = repo();
    const elsewhere = tmp('elsewhere');
    exe(join(elsewhere, 'node.exe')); // it would be "installed" if the link were followed
    symlinkSync(elsewhere, join(root, 'tools'));
    for (const node of [join(root, 'portable', 'node.exe'), join(root, 'tools', 'node.exe'), join(root, 'dangling', 'node.exe')]) {
      claudeRepo(root, node);
      const r = await row(root);
      assert.equal(r.state, 'check by hand', node);
      assert.match(r.detail, /inside the repository, or behind a link in it/);
    }
    assert.equal((await status(winRepo(root), () => assert.fail('never run'))).find((r) => r.id === 'claude-repo')!.state, 'check by hand', 'mayRun is not asked');
  });

  test('another spelling of the repository folder: letter case, and a link outside the repository that leads into it (AC1)', async () => {
    put(HOOK, '//');
    const root = repo();
    const into = join(tmp('links'), 'clone');
    symlinkSync(root, into);
    for (const node of [join(dirname(root), basename(root).toUpperCase(), 'x', 'node.exe'), join(into, 'tools', 'node.exe')]) {
      claudeRepo(root, node);
      assert.equal((await row(root)).state, 'check by hand', node);
    }
  });

  test('a path that is not a full drive path is "check by hand" with a different reason (AC1, AC2)', async () => {
    const root = repo();
    put(
      join(root, '.claude', 'settings.local.json'),
      JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: `[ -x "tools/node" ] && true` + ' .whoprompted/' }] }] } }),
    );
    const r = await row(root);
    assert.equal(r.state, 'check by hand');
    assert.match(r.detail, /not a full drive path/);
    assert.ok(!/inside the repository/.test(r.detail));
  });

  test('a link chain outside the repository stays installed, and a gone Node.js stays broken (AC4)', async () => {
    put(HOOK, '//');
    const root = repo();
    const real = tmp('real');
    exe(join(real, 'node.exe'));
    const hop = join(tmp('hop'), 'current');
    symlinkSync(real, hop);
    const top = join(tmp('top'), 'nodejs');
    symlinkSync(hop, top);
    claudeRepo(root, join(top, 'node.exe'));
    assert.equal((await row(root)).state, 'installed');
    claudeRepo(root, join(top, 'gone.exe'));
    assert.equal((await row(root)).state, 'broken');
    assert.match((await row(root)).detail, /is gone/);
  });

  test("user-level entries keep today's behaviour: a path inside a folder with that name is checked as before (AC5)", async () => {
    put(HOOK, '//');
    const root = repo();
    put(settings(), JSON.stringify({ hooks: { PostToolUse: [entry(join(root, 'tools', 'node.exe'))] } }));
    const r = (await status(winRepo(root), () => false)).find((x) => x.id === 'claude-user')!;
    assert.equal(r.state, 'broken');
  });

  test('setup refuses an entry it must not check, with a manual step that says why; a gone Node.js outside the repository is still replaced (AC3, AC4)', async () => {
    claudeVersion('2.1.150');
    const root = repo();
    claudeRepo(root, join(root, 'tools', 'node.exe'));
    const plan = await planClaude(NODE, 'repo', winRepo(root));
    assert.deepEqual(plan.changes, []);
    assert.equal(plan.manual.length, 1);
    assert.match(plan.manual[0], /inside the repository, or behind a link in it/);
    claudeRepo(root, join(tmp('gone'), 'node.exe'));
    const fixed = await planClaude(NODE, 'repo', winRepo(root));
    assert.deepEqual(fixed.manual, []);
    assert.ok(fixed.changes.some((c) => c.file === join(root, '.claude', 'settings.local.json')));
  });

  test('Codex CLI: status follows the same rule for .codex/hooks.json (AC1, AC2; the setup refusal needs a real drive path, #127)', async () => {
    put(HOOK, '//');
    const root = repo();
    const codex = agentFor('codex')!.setup!;
    const command = hookLine(join(root, 'tools', 'node'), false, undefined, 'codex');
    put(join(root, '.codex', 'hooks.json'), JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'apply_patch', hooks: [{ type: 'command', command, commandWindows: 'x' }] }] } }));
    const rows = await codex.status(winRepo(root), () => false);
    assert.equal(rows.find((r) => r.id === 'codex-repo')!.state, 'check by hand');
  });

  test('Remove still takes out such an entry, and only edits the settings file (AC9)', async () => {
    const root = repo();
    claudeRepo(root, join(root, 'tools', 'node.exe'));
    const plan = await planRemove(['claude-repo'], winRepo(root));
    assert.equal(plan.changes.length, 1);
    assert.ok(!JSON.stringify(JSON.parse(plan.changes[0].after)).includes('node.exe'));
  });

  test('doubt fails closed: a link to a network path, or a loop of links, is never followed (AC1)', async () => {
    put(HOOK, '//');
    const root = repo();
    const base = tmp('loop');
    symlinkSync('//host/share/nodejs', join(base, 'net'));
    symlinkSync(join(base, 'b'), join(base, 'a'));
    symlinkSync(join(base, 'a'), join(base, 'b'));
    for (const node of [join(base, 'net', 'node.exe'), join(base, 'a', 'node.exe')]) {
      claudeRepo(root, node);
      const r = await row(root);
      assert.equal(r.state, 'check by hand', node);
      assert.match(r.detail, /could not be checked safely/);
    }
  });
});

// Codex CLI on Windows is not covered here: its plan refuses early on a POSIX host (see the index-check case above), so this case uses Claude Code and Copilot.
describe('two repository-only agents in one Windows run share one edit of info/exclude (#136 AC8)', () => {
  beforeEach(resetHome);

  test('both hook files and both lines are written, the file is one entry in the preview, git status is clean, and a later outside edit refuses every dependent', async () => {
    claudeVersion('2.1.150');
    const copilotNode = join(HOME, 'Program Files', 'nodejs', 'node.exe'); // host-absolute: Copilot refuses a `C:\...` path on this host
    const run = async (root: string) => {
      const r = winRepo(root);
      const plans = [await planClaude(NODE, 'repo', r), await agentFor('copilot')!.setup!.plan(copilotNode, 'repo', r)];
      assert.deepEqual(
        plans.flatMap((p) => p.manual),
        [],
      );
      return mergeAdds(plans.flatMap((p) => p.changes));
    };
    const root = repo({ 'a.txt': 'a\n' });
    const exclude = join(root, '.git', 'info', 'exclude');
    const changes = await run(root);
    assert.equal(changes.filter((c) => c.file === exclude).length, 1, 'shown once');
    const r = await applyChanges(changes);
    assert.deepEqual(r.failed, [], 'no "changed since the preview"');
    const lines = readFileSync(exclude, 'utf8').split('\n');
    for (const f of ['.claude/settings.local.json', '.github/hooks/whoprompted.local.json']) {
      assert.equal(lines.filter((l) => l === '/' + f).length, 1, f);
      assert.ok(existsSync(join(root, f)), f);
    }
    assert.equal(git(root, 'status', '--porcelain'), '');

    const other = repo({ 'a.txt': 'a\n' });
    const later = await run(other);
    writeFileSync(join(other, '.git', 'info', 'exclude'), '# outside\n');
    const refused = await applyChanges(later);
    assert.equal(refused.failed.length, 3, 'the exclude file, and both hook files that depend on it');
    assert.equal(existsSync(join(other, '.claude', 'settings.local.json')), false);
    assert.equal(existsSync(join(other, '.github', 'hooks', 'whoprompted.local.json')), false);
  });
});

// The same through the real onboarding flow and the editor stub: the call that combines the plans on the Windows branch of onboarding.ts is covered only here.
describe('onboarding on Windows shows and writes one combined edit of info/exclude (#136 AC8)', () => {
  const savedPath = process.env.PATH;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn: () => unknown, what: string) => {
    for (let t = 0; t < 5000 && !fn(); t += 10) await sleep(10);
    assert.ok(fn(), `timed out waiting for ${what}`);
  };

  test('Claude Code + Copilot, "this repository only", Apply: both hook files and lines written, the file is one diff tab, no "changed since the preview"', async () => {
    try {
      resetHome();
      reset();
      claudeVersion('2.1.150');
      const root = repo({ 'a.txt': 'a\n' }); // before PATH is narrowed: it needs git
      const bin = tmp('bin');
      if (process.execPath.endsWith('.exe'))
        copyFileSync(process.execPath, join(bin, 'node.exe')); // a real Windows host
      else {
        writeFileSync(join(bin, 'node.exe'), '#!/bin/sh\necho v22.0.0\n');
        chmodSync(join(bin, 'node.exe'), 0o755);
      }
      process.env.PATH = bin;
      mkdirSync(join(HOME, '.claude'), { recursive: true }); // Claude Code is detected by its folder, Copilot by a program on PATH
      writeFileSync(join(bin, 'copilot.exe'), '');
      mkdirSync(OFFERED, { recursive: true }); // no new-agent notice
      for (const a of ['claude-code', 'copilot']) writeFileSync(join(OFFERED, a), '');
      workspace.workspaceFolders = [{ uri: Uri.file(root) }];
      const store = new Map<string, unknown>([['whoprompted.onboardingOffered', true]]);
      const ctx = {
        subscriptions: [] as unknown[],
        globalState: { get: (k: string, d?: unknown) => (store.has(k) ? store.get(k) : d), update: async (k: string, v: unknown) => void store.set(k, v) },
        extension: { extensionPath: join(__dirname, '..'), packageJSON: { version: '1.1.0' } },
      };
      registerOnboarding(ctx as never);
      await until(() => ctx.subscriptions.length >= 3, 'start-up to find Node.js');
      await sleep(150);
      ui.answer = (c: UiCall) => {
        const key = c.type === 'pick' ? c.title : 'message' in c ? c.message : '';
        if (c.type !== 'pick') return /apply \d+ change\(s\)/.test(key) ? 'Apply' : undefined;
        if (/agent hooks/.test(key)) return c.items.find((i: any) => i.act === 'install');
        if (/set up capture for which agents/.test(key)) return c.items.filter((i: any) => ['claude-code', 'copilot'].includes(i.agent?.slug));
        if (/where should capture run/.test(key)) return c.items.find((i: any) => i.scope === 'repo');
        if (/Share captured records/.test(key)) return c.items.find((i: any) => i.value === false);
      };
      await state.commands.get('whoprompted.manageHooks')!();
      const diffs = ui.log.filter((c): c is Extract<UiCall, { type: 'diff' }> => c.type === 'diff');
      assert.equal(diffs.filter((d) => /info\/exclude/.test(d.title)).length, 1, diffs.map((d) => d.title).join(' | '));
      assert.ok(!ui.log.some((c) => 'message' in c && /changed since the preview|not changed:/.test(c.message)), 'no warning');
      const lines = readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8').split('\n');
      for (const f of ['.claude/settings.local.json', '.github/hooks/whoprompted.local.json']) {
        assert.ok(existsSync(join(root, f)), f);
        assert.equal(lines.filter((l) => l === '/' + f).length, 1, f);
      }
      process.env.PATH = savedPath;
      assert.equal(git(root, 'status', '--porcelain'), '');
    } finally {
      process.env.PATH = savedPath;
    }
  });
});

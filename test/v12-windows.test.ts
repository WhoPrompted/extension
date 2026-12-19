// Windows command lines and setup for Claude Code (#96), GitHub Copilot (#131) and Codex CLI (#132), without a Windows machine (the owner's hands-on checks are #127).
// The code decides `win` once, at import, so test/win/windows-cases.ts is bundled with `process.platform` set to 'win32' on its first line and run in a child process.
// Only the platform answer is faked (`path` and the file system are the host's): the cases are about what is written and refused, not about running PowerShell.
import './setup';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { agentFor } from '../src/extension/agents';
import { codexWindowsLine } from '../src/extension/agents/codex';
import { COPILOT_LINE, LAUNCHER } from '../src/extension/agents/copilot';
import { applyChanges, HOOK_HOME, repoInfo, status } from '../src/extension/install';
import { put, repo, resetHome } from './helpers';

const ROOT = resolve(__dirname, '..');

describe('Copilot off Windows: a hook file committed before 1.2 stays as it is (#131 AC7, AC12)', () => {
  test('a bash-only committed file counts as set up, is not flagged, and setup changes no repository file; the launcher is the only change', async () => {
    resetHome();
    const root = repo();
    const file = join(root, '.github', 'hooks', 'whoprompted.json');
    const old = JSON.stringify({ version: 1, hooks: { postToolUse: [{ type: 'command', bash: COPILOT_LINE, timeoutSec: 10 }] } }, null, 2) + '\n';
    put(file, old);
    const repoInfo_ = (await repoInfo(root))!;
    const plan = await agentFor('copilot')!.setup!.plan(process.execPath, 'commit', repoInfo_);
    assert.deepEqual(
      plan.changes.map((c) => c.file),
      [LAUNCHER],
      'only the per-machine launcher',
    );
    await applyChanges(plan.changes);
    put(join(HOOK_HOME, 'hook.js'), '// the stable copy\n');
    assert.equal(readFileSync(file, 'utf8'), old);
    const row = (await status(repoInfo_, () => false)).find((r) => r.id === 'copilot-shared')!;
    assert.equal(row.state, 'installed');
  });
});

describe('Windows, simulated (#96, #131, #132)', () => {
  test('the Windows cases pass in a child process that reports win32', () => {
    const outfile = join(ROOT, '.test-build', 'windows-cases.js'); // built by scripts/test.mjs
    assert.ok(existsSync(outfile), 'run the tests through `npm test`, which builds the Windows cases');
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // or the child would report to this runner instead of printing
    env.TEMP = env.TMP = tmpdir(); // os.tmpdir() reads these once it believes it is on Windows
    const r = spawnSync(process.execPath, [outfile], { encoding: 'utf8', timeout: 120_000, env });
    // `ℹ` from the spec reporter, `#` from TAP, which Node 22 prints when the output is not a terminal (CI).
    const passed = Number(/^(?:ℹ|#) pass (\d+)/m.exec(r.stdout)?.[1] ?? 0);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(passed >= 15, `the child ran its tests (${passed})\n${r.stdout}`);
  });

  describe('Codex: the line Codex runs on Windows (#132 AC3, ADR 0034)', () => {
    const NODE = 'C:\\Program Files\\nodejs\\node.exe';
    const HOOK = 'C:\\Users\\Jo Smith\\.whoprompted\\hook.js';

    test('it goes through cmd.exe by absolute path, guards both files, and relies on no environment variable', () => {
      const r = codexWindowsLine(NODE, HOOK, 'C:\\Windows');
      assert.deepEqual(r, { line: `C:\\Windows\\System32\\cmd.exe /d /c if exist "${NODE}" if exist "${HOOK}" "${NODE}" "${HOOK}" codex` });
      assert.deepEqual(codexWindowsLine(NODE, HOOK, 'C:\\Windows\\'), r, 'a trailing backslash on SystemRoot');
      assert.ok(!/%/.test((r as { line: string }).line));
    });

    test('a path that cmd or PowerShell would read as code, a network or device path, or a SystemRoot with a space is refused, never written as a line known not to run', () => {
      const why = (n: string, h: string, s: string | undefined) => (codexWindowsLine(n, h, s) as { why: string }).why;
      for (const bad of [
        'C:\\a&b\\node.exe',
        'C:\\a|b\\node.exe',
        'C:\\a"b\\node.exe',
        'C:\\a%PATH%\\node.exe',
        'C:\\a^b\\node.exe',
        'C:\\a$b\\node.exe',
        'C:\\a;b\\node.exe',
        'C:\\a,b\\node.exe',
        'C:\\a=b\\node.exe',
        'C:\\a\nb\\node.exe',
        'C:\\\u201cx\\node.exe',
      ]) {
        assert.match(why(bad, HOOK, 'C:\\Windows'), /the Node\.js path is not on a drive letter, or has characters/, JSON.stringify(bad));
        assert.match(why(NODE, bad.replace('node.exe', 'hook.js'), 'C:\\Windows'), /your home folder path/, JSON.stringify(bad));
      }
      for (const net of ['\\\\host\\share\\node.exe', '//host/share/node.exe', '\\\\?\\C:\\node.exe', 'node.exe', '/usr/bin/node', 'C:/forward/node.exe'])
        assert.ok(why(net, HOOK, 'C:\\Windows'), net);
      for (const root of [undefined, '', 'C:\\Win dows', '\\\\host\\share', 'Windows']) assert.match(why(NODE, HOOK, root), /SystemRoot/, String(root));
    });
  });
});

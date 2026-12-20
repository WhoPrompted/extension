// Import this FIRST in every test file. It points HOME and every config location at a throwaway folder before any
// src/ module is loaded (install.ts reads homedir() at import time), so no test can touch the real home or the real git config.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export const SANDBOX = realpathSync(mkdtempSync(join(tmpdir(), 'whoprompted-test-')));
process.on('exit', () => rmSync(SANDBOX, { recursive: true, force: true }));
export const HOME = join(SANDBOX, process.env.WP_TEST_HOME_NAME ?? 'home'); // a name with `$` lets a test cover an unusual home folder (#146)
mkdirSync(HOME, { recursive: true });
// No background maintenance: git starts it detached after a commit, and it adds a lock file or prunes a half-made worktree while a test looks.
writeFileSync(join(SANDBOX, 'gitconfig'), '[maintenance]\n\tauto = false\n');

Object.assign(process.env, {
  HOME,
  USERPROFILE: HOME,
  XDG_CONFIG_HOME: join(SANDBOX, 'xdg'),
  GIT_CONFIG_GLOBAL: join(SANDBOX, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_TERMINAL_PROMPT: '0',
});
for (const k of ['CLAUDE_CONFIG_DIR', 'NVM_DIR', 'FNM_DIR', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete process.env[k];

// Fail loudly rather than write to a real home folder.
assert.equal(homedir(), HOME, 'test sandbox: HOME override did not take effect');

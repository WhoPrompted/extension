// The CI rules of #52 and #35 that a later edit could silently undo. Text checks, no YAML parser (not a dependency).
import './setup';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const ROOT = resolve(__dirname, '..');
const wf = (n: string) => readFileSync(resolve(ROOT, '.github', 'workflows', n), 'utf8');
const ci = wf('ci.yml');
const publish = wf('publish.yml');
/** The text of one job: from its `  name:` line to the next job or the end. */
const job = (text: string, name: string) => text.split(new RegExp(`^ {2}${name}:$`, 'm'))[1]?.split(/^ {2}[a-z0-9-]+:$/m)[0] ?? '';

test('every action is pinned to a full commit SHA with its version beside it, no movable tag (#35, #52 AC6)', () => {
  const uses = [...ci.matchAll(/^\s*- uses: (\S+)(.*)$/gm), ...publish.matchAll(/^\s*- uses: (\S+)(.*)$/gm)];
  assert.ok(uses.length >= 10);
  for (const [, ref, rest] of uses) {
    assert.match(ref, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, ref);
    assert.match(rest, /^\s+# v\d/, `${ref}: version comment`);
  }
});

test('CI: a PR into main runs the release suite, dev follows .claude/phase; Node 18 runs on PRs into main only (#52 AC1, AC2, AC4, AC5)', () => {
  const checks = job(ci, 'checks');
  assert.match(checks, /PHASE: \$\{\{ github\.event_name == 'pull_request' && github\.base_ref == 'main' && 'release' \|\| '' \}\}/);
  assert.match(checks, /run: node \.claude\/hooks\/run-checks\.mjs \$PHASE$/m);
  const node18 = job(ci, 'hook-node18');
  assert.match(node18, /if: github\.event_name == 'pull_request' && github\.base_ref == 'main'/);
  assert.match(node18, /node-version: 18/);
  assert.match(node18, /run: node scripts\/smoke-hook\.mjs/);
  assert.doesNotMatch(ci, /macos/i); // AC5: no macOS job
  assert.match(ci, /pull_request:\n\s+branches: \[dev, main\]/);
});

test('publish: the full release checks run in the token-free package job; both store jobs need it (#52 AC3)', () => {
  assert.match(job(publish, 'package'), /run-checks\.mjs release/);
  assert.ok(job(publish, 'package').indexOf('run-checks.mjs release') < job(publish, 'package').indexOf('npm run package'));
  for (const j of ['marketplace', 'openvsx']) {
    assert.match(job(publish, j), /needs: package/, j);
    assert.doesNotMatch(job(publish, j), /run-checks/, j); // the jobs holding tokens run no repo code beyond the artifact
  }
  assert.doesNotMatch(job(publish, 'package'), /VSCE_PAT|OVSX_PAT/);
});

// #153: a refusal because the Node.js path (or, on Windows, the home folder path) is unsafe for a shell line gives the reason and the fix and no line built from that path.
import './setup';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { agentFor } from '../src/extension/agents';
import { planSharing, repoInfo, windowsPlan } from '../src/extension/install';
import { put, repo, resetHome } from './helpers';

const part = (slug: string) => agentFor(slug)!.setup!;
const BAD = ['/tmp/no"de', '/tmp/no$de', '/tmp/no`de', '/tmp/no\\de', '/tmp/no\nde'];
const REASON = /characters a shell line cannot hold safely: `"`, `\$`, a backtick, `\\` or a line break\. Install Node\.js at a path without them, then run setup again/;

describe('unsafe Node.js path: manual step with no line (#153)', () => {
  beforeEach(resetHome);

  for (const slug of ['claude-code', 'codex']) {
    test(`${slug}: the step names the reason and the fix, holds no entry and no path; user and repository scope (AC1, AC2, AC5)`, async () => {
      for (const bad of BAD) {
        for (const scope of ['user', 'repo'] as const) {
          const r = scope === 'repo' ? (await repoInfo(repo()))! : undefined;
          const plan = await part(slug).plan(bad, scope, r);
          assert.deepEqual(plan.changes, [], `${slug} ${scope} ${JSON.stringify(bad)}`);
          assert.equal(plan.manual.length, 1);
          const t = plan.manual[0];
          assert.match(t, REASON);
          assert.ok(!t.includes('```'), 'no fence');
          assert.ok(!t.includes('hook.js') && !t.includes('"command"'), 'no entry');
          assert.ok(!t.includes(bad) && !t.includes(JSON.stringify(bad).slice(1, -1)), 'not the unsafe path');
        }
      }
    });
  }

  test('other refusals still show the entry, built from a safe path (AC11)', async () => {
    for (const slug of ['claude-code', 'codex']) {
      const file = part(slug).files()[0];
      put(file, '// not json\n');
      const plan = await part(slug).plan(process.execPath, 'user');
      assert.match(plan.manual[0], /not plain JSON/);
      assert.ok(plan.manual[0].includes('```json') && plan.manual[0].includes('hook.js'), slug);
    }
  });

  test('git pre-commit step: reason and fix, no line (AC9); other refusals keep the line', async () => {
    const info = (await repoInfo(repo()))!;
    for (const bad of BAD) {
      const plan = await planSharing(bad, info);
      const t = plan.manual.filter((m) => m.startsWith('### Git hook')).join('\n');
      assert.match(t, REASON);
      assert.ok(!t.includes('```') && !t.includes('share'), 'no line');
      assert.ok(!t.includes(bad));
    }
    const root = repo();
    put(join(root, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n');
    const old = await planSharing(process.execPath, (await repoInfo(root))!);
    assert.ok(!old.manual.some((m) => /characters a shell line/.test(m)));
  });

  test('windowsPlan: a safe path keeps the line; a `$` or backtick in the Node.js path or the home folder path gives a reasoned step with no line (AC9, AC10)', () => {
    const R = { root: 'C:\\r', commonDir: 'C:\\r\\.git' };
    const git = (p: ReturnType<typeof windowsPlan>) => p.manual.find((m) => m.startsWith('### Git hook'))!;
    const ok = git(windowsPlan('C:\\Program Files\\nodejs\\node.exe', 'C:/Users/me/.whoprompted/hook.js', undefined, R));
    assert.ok(ok.includes('"C:/Program Files/nodejs/node.exe" "C:/Users/me/.whoprompted/hook.js" share || true'), 'a normal Windows path is never refused');
    for (const c of ['$', '`']) {
      const n = git(windowsPlan(`C:\\a${c}b\\node.exe`, 'C:/Users/me/.whoprompted/hook.js', undefined, R));
      assert.match(n, /Node\.js path has characters a shell line cannot hold safely: `\$` or a backtick\. Install Node\.js at a path without them, then run setup again/);
      assert.ok(!n.includes('```') && !n.includes(`a${c}b`));
      const h = git(windowsPlan('C:\\Program Files\\nodejs\\node.exe', `C:/Users/m${c}e/.whoprompted/hook.js`, undefined, R));
      assert.match(h, /home folder path has characters a shell line cannot hold safely: `\$` or a backtick\. Use a home folder path without them, then run setup again/);
      assert.ok(!h.includes('```') && !h.includes(`m${c}e`));
    }
    assert.ok(
      windowsPlan('C:\\a$b\\node.exe', 'C:/h/hook.js', undefined, R).manual.some((m) => m.startsWith('### Ignore')),
      'the ignore lines stay',
    );
  });
});

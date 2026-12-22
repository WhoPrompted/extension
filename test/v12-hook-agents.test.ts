// #123 harden criteria H1 to H3 and AC2 (the 4 MB limit): Codex and Copilot capture read a path the model supplied. They run the real capture code
// against temp repositories next to each other, as a prompt-injected agent would try to reach one clone from another.
import './setup';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { capture } from '../src/hooks/capture';
import { MAX_BYTES } from '../src/hooks/repo';
import { git, put, tmp } from './helpers';

/** A repository named `name` inside `parent`, so two of them are siblings (`../other/f.txt` from one reaches the other). */
function clone(parent: string, name: string, files: Record<string, string>) {
  const root = join(parent, name);
  mkdirSync(root, { recursive: true });
  git(root, 'init', '-q', '-b', 'main');
  for (const [f, text] of Object.entries(files)) put(join(root, f), text);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  return root;
}
const pending = (root: string) => {
  const d = join(root, '.git', 'whoprompted', 'pending');
  return existsSync(d)
    ? readdirSync(d)
        .filter((n) => n.endsWith('.json') && !n.startsWith('.'))
        .map((n) => JSON.parse(readFileSync(join(d, n), 'utf8')))
    : [];
};
const patch = (...body: string[]) => ['*** Begin Patch', ...body, '*** End Patch'].join('\n');
const codexEv = (cwd: string, p: string, id: string) => ({
  hook_event_name: 'PostToolUse',
  tool_name: 'apply_patch',
  tool_use_id: id,
  session_id: 'sess-cx',
  model: 'gpt-5-codex',
  cwd,
  tool_input: { command: p },
});
const copilotEv = (cwd: string, toolName: string, toolArgs: unknown, id: string) => ({ toolName, toolArgs: JSON.stringify(toolArgs), cwd, sessionId: 'cs-1', toolCallId: id });
const LINE = 'an injected line that is long enough to count';

describe('a path the model supplies cannot reach another clone (#123 H1, H2)', () => {
  test('Codex: ../<sibling clone>/f.txt records nothing in either clone, for an update, an added file and a move (H1)', () => {
    const parent = tmp('siblings');
    const root = clone(parent, 'project', { 'a.ts': 'first long line of the file\n' });
    const other = clone(parent, 'other-clone', { 'f.txt': 'one\ntwo\n' });
    capture(codexEv(root, patch('*** Update File: ../other-clone/f.txt', '@@', ` one`, `+${LINE}`), 'c1'), 'codex');
    capture(codexEv(root, patch('*** Add File: ../other-clone/g.txt', `+${LINE}`), 'c2'), 'codex');
    capture(codexEv(root, patch('*** Update File: a.ts', '*** Move to: ../other-clone/f.txt', '@@', ` first long line of the file`, `+${LINE}`), 'c3'), 'codex');
    assert.deepEqual(pending(root), []);
    assert.deepEqual(pending(other), []);
    // the same patch for a file inside the project does record, so the empty result above is the path check and not a broken fixture
    put(join(root, 'a.ts'), `first long line of the file\n${LINE}\n`);
    capture(codexEv(root, patch('*** Update File: a.ts', '@@', ` first long line of the file`, `+${LINE}`), 'c4'), 'codex');
    assert.equal(pending(root).length, 1);
    assert.deepEqual(pending(other), []);
  });

  test('Copilot: ../<sibling clone>/f.txt records nothing in either clone (H1 for the other agent)', () => {
    const parent = tmp('siblings');
    const root = clone(parent, 'project', { 'a.ts': 'first long line of the file\n' });
    const other = clone(parent, 'other-clone', { 'f.txt': 'one\ntwo\n' });
    put(join(other, 'f.txt'), `one\n${LINE}\n`);
    capture(copilotEv(root, 'str_replace_editor', { command: 'str_replace', path: '../other-clone/f.txt', old_str: 'two', new_str: LINE }, 'c1'), 'copilot');
    capture(copilotEv(root, 'create', { path: '../other-clone/g.txt', file_text: LINE }, 'c2'), 'copilot');
    assert.deepEqual(pending(root), []);
    assert.deepEqual(pending(other), []);
  });

  test('a symlink inside the project that points outside it: nothing is recorded in either place, for Codex and Copilot (H2)', { skip: process.platform === 'win32' }, () => {
    const parent = tmp('siblings');
    const root = clone(parent, 'project', { 'a.ts': 'first long line of the file\n' });
    const other = clone(parent, 'other-clone', { 'f.txt': 'one\ntwo\n' });
    symlinkSync(other, join(root, 'link')); // a folder link, and a file link
    symlinkSync(join(other, 'f.txt'), join(root, 'file-link.txt'));
    put(join(other, 'f.txt'), `one\n${LINE}\n`);
    capture(codexEv(root, patch('*** Update File: link/f.txt', '@@', ' one', `+${LINE}`), 'c1'), 'codex');
    capture(codexEv(root, patch('*** Update File: file-link.txt', '@@', ' one', `+${LINE}`), 'c2'), 'codex');
    capture(codexEv(root, patch('*** Add File: link/new.txt', `+${LINE}`), 'c3'), 'codex');
    capture(copilotEv(root, 'str_replace_editor', { command: 'str_replace', path: 'link/f.txt', old_str: 'two', new_str: LINE }, 'c4'), 'copilot');
    capture(copilotEv(root, 'str_replace_editor', { command: 'str_replace', path: 'file-link.txt', old_str: 'two', new_str: LINE }, 'c5'), 'copilot');
    capture(copilotEv(root, 'create', { path: 'link/new.txt', file_text: LINE }, 'c6'), 'copilot');
    assert.deepEqual(pending(root), []);
    assert.deepEqual(pending(other), []);
  });
});

describe('an edit to a file over 4 MB is not recorded (#123 AC2, H3)', () => {
  const big = (n = MAX_BYTES + 1) => 'a line that repeats to make the file large\n'.repeat(Math.ceil(n / 40) + 1).slice(0, n);

  test('Codex: the big file records nothing, the other files of the same patch still do; the hook prints nothing and does not throw', () => {
    const root = clone(tmp('p'), 'project', { 'small.ts': 'first long line of the file\n' });
    put(join(root, 'big.ts'), big());
    assert.ok(readFileSync(join(root, 'big.ts')).length > MAX_BYTES);
    assert.doesNotThrow(() =>
      capture(codexEv(root, patch('*** Update File: big.ts', '@@', ' a line that repeats to make the file large', `+${LINE}`, '*** Add File: small.ts', `+${LINE}`), 'c1'), 'codex'),
    );
    assert.deepEqual(
      pending(root).map((r) => r.file),
      ['small.ts'],
    );
  });

  test('Codex: after a Move to, the size is checked on the new path; the limit is over 4 MB, not 4 MB', () => {
    const root = clone(tmp('p'), 'project', { 'old.ts': 'first long line of the file\n' });
    put(join(root, 'moved-big.ts'), big());
    capture(codexEv(root, patch('*** Update File: old.ts', '*** Move to: moved-big.ts', '@@', ' a line that repeats to make the file large', `+${LINE}`), 'c1'), 'codex');
    assert.deepEqual(pending(root), [], 'the new path is the big one');
    put(join(root, 'edge.ts'), big(MAX_BYTES));
    assert.equal(readFileSync(join(root, 'edge.ts')).length, MAX_BYTES);
    capture(codexEv(root, patch('*** Add File: edge.ts', `+${LINE}`), 'c2'), 'codex');
    assert.equal(pending(root).length, 1, 'exactly 4 MB is recorded as before');
  });

  test('Copilot: a str_replace, a create and a multi-file replacement on a big file record nothing; a small one beside them does', () => {
    const root = clone(tmp('p'), 'project', { 'small.ts': 'first long line of the file\nsecond long line of the file\n' });
    put(join(root, 'big.ts'), big() + 'the replacement long line\n');
    capture(copilotEv(root, 'str_replace_editor', { command: 'str_replace', path: 'big.ts', old_str: 'x', new_str: 'the replacement long line' }, 'c1'), 'copilot');
    capture(copilotEv(root, 'create', { path: 'big.ts', file_text: 'the replacement long line' }, 'c2'), 'copilot');
    put(join(root, 'small.ts'), 'first long line of the file\nthe replacement long line\n');
    capture(
      copilotEv(
        root,
        'str_replace_editor',
        {
          replacements: [
            { command: 'str_replace', path: 'big.ts', old_str: 'x', new_str: 'the replacement long line' },
            { command: 'str_replace', path: 'small.ts', old_str: 'second long line of the file', new_str: 'the replacement long line' },
          ],
        },
        'c3',
      ),
      'copilot',
    );
    assert.deepEqual(
      pending(root).map((r) => r.file),
      ['small.ts'],
    );
  });

  test('Claude Code has no size limit (the limit is for the agents that are read after the edit)', () => {
    const root = clone(tmp('p'), 'project', { 'a.ts': 'x\n' });
    const text = big();
    put(join(root, 'big.ts'), text);
    capture({
      hook_event_name: 'PostToolUse',
      tool_name: 'Write',
      tool_use_id: 'toolu_big',
      session_id: '11111111-2222-3333-4444-555555555555',
      transcript_path: '',
      tool_input: { file_path: join(root, 'big.ts'), content: text },
      tool_response: { filePath: join(root, 'big.ts'), type: 'create', structuredPatch: [], content: text },
    });
    assert.equal(pending(root).length, 1);
  });
});

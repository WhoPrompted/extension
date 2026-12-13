// #15 (ADR 0023): a person's typed rewrite of an agent line is credited to "a person" and written where the 1.0.x readers never look.
// Credit needs keyboard evidence: a short insertion at an empty caret, in the active editor of a focused window, confirmed by a Keyboard selection change at once.
import './setup';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { registerRewrites } from '../src/extension/rewrites';
import { Repo, type Entry } from '../src/extension/store';
import { hash, lineHash } from '../src/hooks/spool';
import { repo as mkRepo } from './helpers';
import { events, EventEmitter, Position, Range, reset, Selection, TextEditorSelectionChangeKind, window } from './vscode-stub';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const L = (n: string) => `const value${n}Long = compute${n}();`;
const BLOCK = [L('One'), L('Two'), L('Three')];

describe('typed rewrites (#15)', () => {
  let root: string;
  let text: string[];
  let version: number;
  let index: Map<string, Entry[]>;
  const personDir = () => join(root, '.git', 'whoprompted', 'person');
  const file = () => join(root, 'a.ts');
  const stored = () => (existsSync(personDir()) ? readdirSync(personDir()).filter((n) => n.endsWith('.json')) : []);
  const recordOf = () => JSON.parse(readFileSync(join(personDir(), stored()[0]), 'utf8').trim());

  const document: any = {
    get uri() {
      return { scheme: 'file', fsPath: file(), toString: () => `file://${file()}` };
    },
    get version() {
      return version;
    },
    get lineCount() {
      return text.length;
    },
    isDirty: true,
    getText: () => text.join('\n'),
    lineAt: (i: number) => ({ text: text[i], range: { end: new Position(i, text[i].length) } }),
  };
  const editor: any = { document, selections: [] as Selection[], selection: { active: new Position(0, 0) }, setDecorations() {} };
  const caret = (line: number, ch: number) => new Selection(new Position(line, ch), new Position(line, ch));

  async function start(): Promise<{ type(line: number, ch: number, ins: string, o?: { kind?: number; wait?: number; reason?: number }): Promise<void> }> {
    reset();
    root = mkRepo({ 'a.ts': BLOCK.join('\n') + '\n' });
    text = [...BLOCK];
    version = 1;
    index = new Map([['a.ts', [{ ms: Date.now() - 3_600_000, start: 1, end: 3, hash: hash(BLOCK), lines: BLOCK.map(lineHash), ai: true, tool: 'claude-code', session: 's' }]]]);
    editor.selections = [caret(1, 5)];
    window.activeTextEditor = editor;
    const store = { repoFor: () => ({ root, index, personDir: personDir() }), onDidChange: new EventEmitter<void>().event };
    const ctx = { subscriptions: [] as { dispose(): void }[] };
    registerRewrites(store as never, ctx as never);
    return {
      // One typed character, the way VS Code reports it: the text change, then (at once) the selection change that follows it.
      async type(line, ch, ins, o = {}) {
        const before = editor.selections;
        text[line] = text[line].slice(0, ch) + ins + text[line].slice(ch);
        version++;
        events.document.fire({ document, contentChanges: [{ range: new Range(new Position(line, ch), new Position(line, ch)), rangeLength: 0, text: ins }], reason: o.reason } as never);
        if (o.wait) await sleep(o.wait);
        editor.selections = [caret(line, ch + ins.length)];
        events.selection.fire({ textEditor: editor, kind: o.kind ?? TextEditorSelectionChangeKind.Keyboard, selections: editor.selections } as never);
        void before;
      },
    };
  }
  beforeEach(() => {
    window.state.focused = true;
  });

  test('typing into an agent line writes a record of that line under person/, as mixed authorship with line hashes, about half a second later; the agent file is untouched', async () => {
    const t = await start();
    editor.selections = [caret(1, 18)];
    events.selection.fire({ textEditor: editor, kind: TextEditorSelectionChangeKind.Mouse, selections: editor.selections } as never); // the caret was placed by the mouse
    await t.type(1, 18, 'X');
    assert.deepEqual(stored(), [], 'not written at once: it waits for more typing');
    await sleep(700);
    assert.deepEqual(stored(), [createHash('sha256').update('a.ts').digest('hex') + '.json']);
    const rec = recordOf();
    assert.equal(rec.version, '0.1');
    assert.equal(rec.files[0].path, 'a.ts');
    assert.equal(rec.files[0].conversations[0].contributor.type, 'mixed');
    assert.deepEqual(rec.files[0].conversations[0].ranges, [{ start_line: 2, end_line: 2, content_hash: hash([text[1]]) }]);
    assert.deepEqual(rec.metadata['io.github.whoprompted'].line_hashes, [[lineHash(text[1])]]);
    assert.ok(!('tool' in rec), 'it names nobody');
    assert.ok(!JSON.stringify(rec).includes('"ai"'));
    // the store reads it back as a person's record, and the 1.0.x readers never see it (it is not in pending/, inflight/ or .agent-trace/)
    const r = await new Promise<Repo>((resolve) => {
      const x: Repo = new Repo(root, join(root, '.git'), () => resolve(x));
    });
    r.dispose();
    const e = r.index.get('a.ts')!.filter((x) => x.person);
    assert.equal(e.length, 1);
    assert.deepEqual([e[0].ai, e[0].start, e[0].end, e[0].lines], [false, 2, 2, [lineHash(text[1])]]);
    assert.ok(!existsSync(join(root, '.git', 'whoprompted', 'pending')));
  });

  test('every other kind of edit credits nobody: a paste, a late or mouse confirmation, an unfocused window, an undo, typing on a line no agent wrote (#15 AC5)', async () => {
    const cases: [string, (t: Awaited<ReturnType<typeof start>>) => Promise<void>][] = [
      ['a paste of more than two characters', (t) => t.type(1, 5, 'pasted text')],
      ['a Mouse selection change after the edit', (t) => t.type(1, 5, 'X', { kind: TextEditorSelectionChangeKind.Mouse })],
      ['a Command selection change after the edit', (t) => t.type(1, 5, 'X', { kind: TextEditorSelectionChangeKind.Command })],
      ['the confirmation arrives too late', (t) => t.type(1, 5, 'X', { wait: 80 })],
      ['an undo or redo (the event has a reason)', (t) => t.type(1, 5, 'X', { reason: 1 })],
      ['a window that is not focused', async (t) => ((window.state.focused = false), t.type(1, 5, 'X'))],
      ['a line the agent did not write', async (t) => (text.push('// a human line'), editor.selections.push(caret(3, 0)), (editor.selections = [caret(3, 3)]), t.type(3, 3, 'X'))],
    ];
    for (const [name, run] of cases) {
      const t = await start();
      window.state.focused = true;
      await run(t);
      await sleep(650);
      assert.deepEqual(stored(), [], name);
    }
  });

  test('a credited line keeps its credit when a line is inserted above it, and the record follows it to its new place (#15 AC7)', async () => {
    const t = await start();
    await t.type(1, 5, 'X');
    // Enter at the end of the first line: a new empty line appears above the credited one
    text.splice(1, 0, '');
    version++;
    events.document.fire({ document, contentChanges: [{ range: new Range(new Position(0, text[0].length), new Position(0, text[0].length)), rangeLength: 0, text: '\n' }] } as never);
    await sleep(700);
    assert.deepEqual(
      recordOf().files[0].conversations[0].ranges.map((r: any) => [r.start_line, r.end_line]),
      [[3, 3]],
    );
  });
});

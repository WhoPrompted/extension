import './setup';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { beforeEach, test, describe } from 'node:test';
import { COPY_COMMAND, MAX_MATCH_LINES, register } from '../src/extension/attribution';
import { OPEN_COMMAND } from '../src/extension/session';
import type { Entry } from '../src/extension/store';
import { hash, lineHash } from '../src/hooks/spool';
import { config, EventEmitter, events, Position, reset, state, window } from './vscode-stub';

describe('attribution', () => {
  const ROOT = join('/', 'work', 'proj');
  const FILE = join(ROOT, 'a.ts');
  const UUID = '3f9a1c2e-1111-4222-8333-444455556666';
  const HOUR = 3_600_000;

  let index: Map<string, Entry[]>;
  beforeEach(() => {
    reset();
    index = new Map();
  });

  function fakeDoc(text: string[], version = 1, scheme = 'file', fsPath = FILE) {
    return {
      uri: { scheme, fsPath },
      version,
      lineCount: text.length,
      getText: () => text.join('\n'),
      lineAt: (i: number) => ({ text: text[i], range: { end: new Position(i, text[i].length) } }),
    };
  }

  /** An entry for `text` lines starting at 1-based `start`, with per-line hashes unless `perLine` is false. */
  function entry(text: string[], o: Partial<Entry> & { start?: number; perLine?: boolean } = {}): Entry {
    const start = o.start ?? 1;
    const { perLine = true, ...rest } = o;
    return {
      ms: Date.now() - 2 * HOUR,
      start,
      end: start + text.length - 1,
      hash: hash(text),
      lines: perLine ? text.map(lineHash) : undefined,
      ai: true,
      tool: 'claude-code',
      model: 'anthropic/claude-opus-5-5',
      session: UUID,
      ...rest,
    };
  }

  function setup() {
    const store = { repoFor: () => ({ root: ROOT, index }), onDidChange: new EventEmitter<void>().event };
    const ctx = { subscriptions: [] as { dispose(): void }[] };
    register(store as never, ctx as never);
    return { ctx, store };
  }
  const hover = (doc: ReturnType<typeof fakeDoc>, line: number) =>
    state.hoverProviders[0].provideHover(doc, new Position(line, 0)) as { contents: { value: string; isTrusted?: { enabledCommands: string[] } | boolean } } | undefined;
  const links = (v: string) => v.match(/\]\(command:/g)?.length ?? 0;

  // ---- hover text and the one action (#3 AC1, AC2, AC13; #11 AC1, AC6, AC7) ----

  test('hover shows agent, model, session and age for a verified line (#3 AC1)', () => {
    index.set('a.ts', [entry(['const longValueName = 1;'])]);
    setup();
    const h = hover(fakeDoc(['const longValueName = 1;']), 0)!;
    assert.match(h.contents.value, /^Claude Code · claude\\-opus\\-5\\-5 · session 3f9a1c2e\\-1111\\-4222\\-8333\\-444455556666 · 2 hours ago/);
  });

  test('no model on the record: "model unknown", never a guess (#3 AC2); other agent names show as is (#3 AC1)', () => {
    index.set('a.ts', [entry(['const longValueName = 1;'], { model: undefined, tool: 'some-agent', session: 'abc123def456' })]);
    setup();
    const v = hover(fakeDoc(['const longValueName = 1;']), 0)!.contents.value;
    assert.match(v, /^some\\-agent · model unknown · session abc123de · /);
  });

  test("hover offers exactly one action; Open session only for an ID in its own agent's resume format; links are enabled by exact command (#11 AC1, AC6, AC7, #97 AC1, AC9)", () => {
    const text = ['const longValueName = 1;'];
    const cases: { e: Partial<Entry>; label?: string; command?: string; slug?: string }[] = [
      { e: {}, label: 'Open session', command: OPEN_COMMAND, slug: 'claude-code' },
      { e: { session: UUID.toUpperCase() }, label: 'Open session', command: OPEN_COMMAND, slug: 'claude-code' },
      { e: { session: 'abc.def:1_2-3' }, label: 'Copy session ID', command: COPY_COMMAND }, // valid for copy, not a UUID
      { e: { tool: 'other-agent' }, label: 'Copy session ID', command: COPY_COMMAND }, // an agent with no resume command keeps copy even with a UUID
      // every agent with a resume command opens its own ID format, and passes its own slug (#97 AC1)
      { e: { tool: 'codex' }, label: 'Open session', command: OPEN_COMMAND, slug: 'codex' },
      { e: { tool: 'copilot' }, label: 'Open session', command: OPEN_COMMAND, slug: 'copilot' },
      { e: { tool: 'pi' }, label: 'Open session', command: OPEN_COMMAND, slug: 'pi' },
      { e: { tool: 'opencode', session: 'ses_01HXyz' }, label: 'Open session', command: OPEN_COMMAND, slug: 'opencode' },
      { e: { tool: 'opencode' }, label: 'Copy session ID', command: COPY_COMMAND }, // a UUID is not an opencode ID
      { e: { tool: 'claude-code', session: 'ses_01HXyz' }, label: 'Copy session ID', command: COPY_COMMAND }, // nor is an opencode ID a Claude Code one
      { e: { session: 'has space' } }, // malformed: no action
      { e: { session: 'x]'.repeat(5) } },
      { e: { session: undefined } },
      { e: { session: 'a'.repeat(129) } }, // str() caps at 200, SESSION_ID at 128
    ];
    for (const c of cases) {
      reset();
      index.set('a.ts', [entry(text, c.e)]);
      setup();
      const v = hover(fakeDoc(text), 0)!.contents;
      if (!c.command) {
        assert.equal(links(v.value), 0, JSON.stringify(c.e));
        assert.equal(v.isTrusted, undefined, JSON.stringify(c.e));
        continue;
      }
      assert.equal(links(v.value), 1, JSON.stringify(c.e));
      assert.ok(v.value.includes(`[${c.label}](command:${c.command}?`));
      assert.deepEqual(v.isTrusted, { enabledCommands: [c.command] });
      const arg = JSON.parse(decodeURIComponent(v.value.split('?')[1].replace(/\)$/, '')));
      assert.deepEqual(arg, c.slug ? [c.e.session ?? UUID, c.slug] : [c.e.session ?? UUID]); // Open session also carries the agent's fixed slug
    }
  });

  test('untrusted record text cannot add markdown, links, or commands (ADR 0006)', () => {
    const evil = '[click](command:workbench.action.terminal.sendSequence) <img src=x onerror=1>';
    index.set('a.ts', [entry(['const longValueName = 1;'], { model: evil, tool: evil, session: undefined })]);
    setup();
    const h = hover(fakeDoc(['const longValueName = 1;']), 0)!.contents;
    assert.equal(links(h.value), 0);
    assert.ok(!h.value.includes('](command:'));
    assert.equal(h.isTrusted, undefined);
  });

  test('Copy session ID command writes only a well-formed id to the clipboard (#3 AC13)', async () => {
    setup();
    const copy = state.commands.get(COPY_COMMAND)!;
    await copy('abc-123');
    assert.equal(state.clipboard, 'abc-123');
    state.clipboard = '';
    for (const bad of ['has space', '', 7, null, { a: 1 }, 'x'.repeat(200)]) await copy(bad);
    assert.equal(state.clipboard, '');
  });

  // ---- which lines are attributed (#3 AC6-AC8, #5) ----

  const BLOCK = ['function total(items) {', '  let sum = 0;', '  for (const i of items) sum += i.price;', '  return sum;', '}'];

  test('lines with no record, files outside a repository, and non-file documents show nothing (#3 AC6, AC11)', () => {
    index.set('a.ts', [entry(BLOCK)]);
    setup();
    assert.equal(hover(fakeDoc(['something else entirely']), 0), undefined);
    const store = { repoFor: () => undefined, onDidChange: new EventEmitter<void>().event };
    state.hoverProviders.length = 0;
    register(store as never, { subscriptions: [] } as never);
    assert.equal(hover(fakeDoc(BLOCK), 0), undefined);
  });

  test('inserting lines above keeps the attribution at the new line numbers (#5 AC1)', () => {
    index.set('a.ts', [entry(BLOCK)]);
    setup();
    const doc = fakeDoc(['// new header', '', '// more', ...BLOCK]);
    assert.equal(hover(doc, 0), undefined);
    assert.ok(hover(doc, 3)); // "function total"
    assert.ok(hover(doc, 5));
    assert.ok(hover(doc, 7)); // the closing "}" next to a matched line
  });

  // #45: capture hashes the agent's lines and drops content_hash when the file shifted before it ran.
  const AGENT = ['alphaOperation();', 'betaOperation();', 'gammaOperation();'];
  const HEAD = Array.from({ length: 9 }, (_, i) => `head ${i + 1};`);
  const shifted = (o: { start: number; hash?: string } = { start: 10 }) => entry(AGENT, { start: o.start, hash: o.hash });

  test("lines inserted above before capture: the agent's lines at their new place are attributed, the old positions are not (#45 AC10)", () => {
    index.set('a.ts', [shifted({ start: 10 })]); // as capture writes it: positions 10-12, no content_hash
    setup();
    const doc = fakeDoc(['new 1;', 'new 2;', 'new 3;', ...HEAD, ...AGENT, 'tail;']);
    for (const i of [12, 13, 14]) assert.ok(hover(doc, i), `line ${i + 1}`);
    for (const i of [6, 7, 8]) assert.equal(hover(doc, i), undefined, `line ${i + 1}`);
  });

  test('a formatter re-indent keeps the lines attributed; a rewritten line loses only itself (#45 AC10)', () => {
    index.set('a.ts', [shifted()]);
    setup();
    const reindented = fakeDoc([...HEAD, ...AGENT.map((l) => '    ' + l), 'tail;']);
    for (const i of [9, 10, 11]) assert.ok(hover(reindented, i), `line ${i + 1}`);
    const rewritten = fakeDoc([...HEAD, 'alphaOperation();', 'betaOperation(1);', 'gammaOperation();', 'tail;'], 2);
    assert.ok(hover(rewritten, 9));
    assert.match(hover(rewritten, 10)!.contents.value, /^changed since Claude Code wrote it/); // between two anchors of the record, same line count (#80)
    assert.ok(hover(rewritten, 11));
    for (const i of [0, 8, 12]) assert.equal(hover(rewritten, i), undefined, `line ${i + 1}`);
  });

  test('cut and paste elsewhere keeps it; a copy is attributed on both places (#5 AC2, AC3)', () => {
    index.set('a.ts', [entry(BLOCK)]);
    setup();
    const doc = fakeDoc(['// human', ...BLOCK, '// human', ...BLOCK]);
    for (const i of [1, 2, 3, 4, 7, 8, 9]) assert.ok(hover(doc, i), `line ${i}`);
    assert.equal(hover(doc, 0), undefined);
    assert.equal(hover(doc, 6), undefined);
  });

  test('changing one line removes that line only; whitespace-only changes keep it; undo restores it (#5 AC4, AC5)', () => {
    index.set('a.ts', [entry(BLOCK)]);
    setup();
    const edited = [...BLOCK];
    edited[1] = '  let total = 0;'; // content change
    const doc = fakeDoc(edited, 2);
    assert.match(hover(doc, 1)!.contents.value, /^changed since/); // the changed line is not credited as written by the agent; #80 labels it
    assert.ok(hover(doc, 0));
    assert.ok(hover(doc, 3));
    const reindented = fakeDoc(
      BLOCK.map((l) => '\t' + l.replace(/ {2}/g, '    ')),
      3,
    );
    assert.ok(hover(reindented, 1));
    const inString = fakeDoc(['const message = "a b";'], 4);
    index.set('a.ts', [entry(['const message = "ab";'])]);
    assert.ok(hover(inString, 0)); // "whitespace-only" includes whitespace inside string literals (#5 plan)
    index.set('a.ts', [entry(BLOCK)]);
    assert.ok(hover(fakeDoc(BLOCK, 5), 1)); // back to the agent's exact text
  });

  test('weak lines ("}" or blank) are attributed only next to a matched line of the same record, never alone (#5 AC9, ADR 0008)', () => {
    index.set('a.ts', [entry(['if (conditionHolds) {', '  performAction();', '}'])]);
    setup();
    const doc = fakeDoc(['}', '', 'if (conditionHolds) {', '  performAction();', '}', '', '}']);
    assert.equal(hover(doc, 0), undefined);
    assert.equal(hover(doc, 1), undefined);
    assert.ok(hover(doc, 4));
    assert.equal(hover(doc, 5), undefined);
    assert.equal(hover(doc, 6), undefined);
  });

  test('the newest matching record wins, and a newer human record hides the agent (#3 AC8, #5 AC6)', () => {
    const t = ['const sameValueHere = 1;'];
    index.set('a.ts', [entry(t, { session: 'old-session', ms: 1_000 }), entry(t, { session: UUID, ms: 5_000 })]);
    setup();
    assert.ok(hover(fakeDoc(t), 0)!.contents.value.includes(UUID));
    reset();
    index.set('a.ts', [entry(t, { ms: 1_000 }), entry(t, { ms: 5_000, ai: false })]);
    setup();
    assert.equal(hover(fakeDoc(t), 0), undefined);
  });

  test('entries without line hashes need the whole range, at its position, with a sha256 hash (#3 AC7, ADR 0006)', () => {
    const t = ['alphaOperation();', 'betaOperation();'];
    index.set('a.ts', [entry(t, { perLine: false })]);
    setup();
    assert.ok(hover(fakeDoc(t), 1)); // same place
    assert.equal(hover(fakeDoc(['// moved', ...t]), 2), undefined); // moved: no per-line hashes to follow it
    assert.equal(hover(fakeDoc(['alphaOperation();', 'BETA();']), 0), undefined); // one line changed: the whole range fails
    assert.equal(hover(fakeDoc(['alphaOperation();']), 0), undefined); // doc shorter than the range
    for (const h of [undefined, 'md5:abc', 'abc']) {
      reset();
      index.set('a.ts', [entry(t, { perLine: false, hash: h })]);
      setup();
      assert.equal(hover(fakeDoc(t), 0), undefined, String(h));
    }
  });

  test(`documents above ${MAX_MATCH_LINES} lines fall back to the whole-range check at the recorded position (ADR 0006)`, () => {
    const t = ['alphaOperation();', 'betaOperation();'];
    index.set('a.ts', [entry(t, { start: 3 })]);
    setup();
    const filler = Array.from({ length: MAX_MATCH_LINES + 1 }, (_, i) => `f${i}`);
    const big = fakeDoc([...filler.slice(0, 2), ...t, ...filler.slice(2)]);
    assert.ok(hover(big, 3)); // in place: shown
    const moved = fakeDoc([...filler.slice(0, 5), ...t, ...filler.slice(5)]);
    assert.equal(hover(moved, 6), undefined); // moved: matching is off for big files
  });

  // ---- end-of-line annotation (#3 AC4, AC5) ----

  function editor(doc: ReturnType<typeof fakeDoc>, line: number) {
    const decorations: { range: unknown; renderOptions: { after: { contentText: string } } }[][] = [];
    const ed = { document: doc, selection: { active: { line } }, setDecorations: (_t: unknown, o: never) => decorations.push(o) };
    window.activeTextEditor = ed;
    return { ed, last: () => decorations[decorations.length - 1] };
  }

  test('the annotation shows a short form on the cursor line, follows the cursor, and respects the setting (#3 AC4, AC5)', () => {
    index.set('a.ts', [entry(['const longValueName = 1;', 'const otherValueName = 2;'])]);
    const { ed, last } = editor(fakeDoc(['const longValueName = 1;', 'plain']), 0);
    setup();
    assert.match(last()[0].renderOptions.after.contentText, /^Claude Code · 3f9a1c2e · 2 hours ago$/); // no model, no full id
    ed.selection.active.line = 1;
    events.selection.fire();
    assert.deepEqual(last(), []);
    ed.selection.active.line = 0;
    config.values['whoprompted.annotation.enabled'] = false;
    events.configuration.fire({ affectsConfiguration: (s) => s === 'whoprompted.annotation.enabled' });
    assert.deepEqual(last(), []);
    config.values['whoprompted.annotation.enabled'] = true;
    events.configuration.fire({ affectsConfiguration: () => true });
    assert.equal(last().length, 1);
  });

  test('no annotation for non-file documents or without an editor', () => {
    index.set('a.ts', [entry(['const longValueName = 1;'])]);
    const { last } = editor(fakeDoc(['const longValueName = 1;'], 1, 'untitled'), 0);
    setup();
    assert.deepEqual(last(), []);
    window.activeTextEditor = undefined;
    events.activeEditor.fire();
  });
});

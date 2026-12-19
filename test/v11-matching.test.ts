// How lines are matched and labelled since 1.0.1: short and repeated lines (#57, ADR 0022), "changed since" (#80, ADR 0024), a person's typed rewrite (#15, ADR 0023)
// and the bounds on matching work (#32, ADR 0021). Same style as attribution.test.ts: the real hover and annotation code against the `vscode` stub.
import './setup';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { MAX_MATCH_LINES, MAX_MATCH_STEPS, MAX_RANGE_LINES_PER_EVENT, register } from '../src/extension/attribution';
import type { Entry } from '../src/extension/store';
import { hash, isShort, lineHash, SHORT_MAX } from '../src/hooks/spool';
import { EventEmitter, Position, reset, state, window } from './vscode-stub';

describe('matching and labels (1.1)', () => {
  const FILE = join('/', 'work', 'proj', 'a.ts');
  const HOUR = 3_600_000;
  const L = (n: number | string) => `const valueNumber${n} = compute(${n});`; // a line that is not short, distinct per n
  let index: Map<string, Entry[]>;
  beforeEach(() => {
    reset();
    index = new Map();
    editor = undefined;
  });

  const doc = (text: string[], version = 1) => ({
    uri: { scheme: 'file', fsPath: FILE },
    version,
    lineCount: text.length,
    getText: () => text.join('\n'),
    lineAt: (i: number) => ({ text: text[i], range: { end: new Position(i, text[i].length) } }),
  });
  const entry = (text: string[], o: Partial<Entry> & { start?: number; perLine?: boolean } = {}): Entry => {
    const { start = 1, perLine = true, ...rest } = o;
    return {
      ms: Date.now() - 2 * HOUR,
      start,
      end: start + text.length - 1,
      hash: hash(text),
      lines: perLine ? text.map(lineHash) : undefined,
      ai: true,
      tool: 'claude-code',
      model: 'anthropic/claude-opus-5-5',
      session: 'old-session-id',
      ...rest,
    };
  };
  let editor: any;
  const setup = (...entries: Entry[]) => {
    reset();
    window.activeTextEditor = editor;
    index.set('a.ts', entries);
    const store = { repoFor: () => ({ root: join('/', 'work', 'proj'), index }), onDidChange: new EventEmitter<void>().event };
    register(store as never, { subscriptions: [] } as never);
  };
  const hover = (d: ReturnType<typeof doc>, line: number) => (state.hoverProviders[0].provideHover(d, new Position(line, 0)) as { contents: { value: string } } | undefined)?.contents.value;
  const shown = (d: ReturnType<typeof doc>) =>
    d
      .getText()
      .split('\n')
      .flatMap((_, i) => (hover(d, i) !== undefined ? [i] : []));

  test('the line classes: at most 12 letters or digits is short, so blanks, punctuation and "return false;" are short (#57 AC1)', () => {
    assert.equal(SHORT_MAX, 12);
    for (const s of ['', '}', '  ', 'return false;', 'if err != nil {', 'return nil, err']) assert.equal(isShort(s), true, s);
    for (const s of ['return result123;', L(1), 'def __init__(self, value):']) assert.equal(isShort(s), false, s);
    assert.equal(isShort('日本語のテキスト'), true);
    assert.equal(isShort('日本語のテキストを書いています毎日'), false); // letters outside ASCII count
  });

  test('a short line a person typed elsewhere shows no agent; the agent edit made only of short lines shows nothing even in place (#57 AC2, ADR 0022 accepted losses)', () => {
    const short = ['if err != nil {', '  return err', '}'];
    setup(entry(short), entry([L(1), 'return false;', L(2)]));
    assert.deepEqual(shown(doc(short)), [], 'all short: no block');
    assert.deepEqual(shown(doc(['x', 'return false;', 'y'])), [], 'a short line alone, elsewhere');
  });

  test('a block needs two or more lines and one that is not short; then every line of it shows, short ones too (#57 AC3)', () => {
    setup(entry([L(1), 'return false;', '}']));
    assert.deepEqual(shown(doc([L(1), 'return false;', '}'])), [0, 1, 2]);
    assert.deepEqual(shown(doc(['// x', 'return false;', '}'])), [], 'the long line changed: the two short lines are no block');
    setup(entry([L(1), L(2)]));
    assert.deepEqual(shown(doc([L(1), '// between', L(2)])), [0, 2], 'not adjacent: each is a unique long line, matched alone (b)');
  });

  test('a unique long line follows the agent anywhere; typing a copy of it elsewhere makes it repeated, and both show nothing (#57 AC4, ADR 0022 consequences)', () => {
    setup(entry([L(7)]));
    assert.deepEqual(shown(doc(['// top', '// more', L(7)])), [2]);
    assert.deepEqual(shown(doc([L(7), '// a person copied it', L(7)])), []);
  });

  test("two sessions' copies each show their own block's session, not the newest match (#57 AC5)", () => {
    // Session B (newer) also wrote the first line's text, as the start of another block. The buffer holds A's block untouched.
    const a = entry([L(1), L(2), L(3)], { session: 'alpha-session', ms: 1_000 });
    const b = entry([L(1), L(8), L(9)], { session: 'bravo-session', ms: 5_000 });
    setup(a, b);
    const d = doc([L(1), L(2), L(3)]);
    for (const i of [0, 1, 2]) assert.match(hover(d, i)!, /alpha\\-se/, `line ${i}`);
    const both = doc([L(1), L(2), L(3), '// gap', L(1), L(8), L(9)]);
    assert.match(hover(both, 0)!, /alpha\\-se/);
    assert.match(hover(both, 4)!, /bravo\\-se/);
  });

  test('records with no line hashes keep the whole-range check; a person record or a human record never makes a block of agent lines (#57)', () => {
    setup(entry([L(1), L(2)], { perLine: false }));
    assert.deepEqual(shown(doc([L(1), L(2)])), [0, 1]);
    assert.deepEqual(shown(doc(['// moved', L(1), L(2)])), []);
  });

  test('the hover names each agent and the model its own part reads from the local record; a record with no model says "model unknown" (#88, #89, #92, #54 AC4)', () => {
    const pend = (model: unknown, extra: object = {}) => ({ id: 'i', timestamp: 't', session_id: 's', file: 'a.ts', ranges: [], model, ...extra }) as never;
    const t = [L('m1')];
    const cases: [string, unknown, RegExp][] = [
      ['codex', 'gpt-5-codex', /^Codex CLI · gpt\\-5\\-codex · session /],
      ['opencode', 'anthropic/claude-x', /^opencode · claude\\-x · session /],
      ['pi', 'openai/gpt-5', /^pi · gpt\\-5 · session /],
      ['codex', '', /^Codex CLI · model unknown · session /],
      ['copilot', '', /^GitHub Copilot · model unknown · session /],
    ];
    for (const [tool, model, want] of cases) {
      setup(entry(t, { tool, model: undefined, pending: pend(model, { call: 'tc-none' }) }));
      const v = hover(doc(t), 0)!;
      assert.match(v, want, tool);
      assert.ok(v.includes('](command:whoprompted.copySessionId'), `${tool}: a session ID that is not in the agent's resume format keeps Copy session ID`);
    }
    setup(entry(t, { tool: 'someagent', model: undefined, pending: undefined }));
    assert.match(hover(doc(t), 0)!, /^someagent · model unknown/, 'an agent with no part: its bare name');
  });

  // ---- #80 ----

  const CODE = [L(1), L(2), L(3), L(4), L(5)];
  test('lines between two anchors of one record, as many as the record has between them, say "changed since <agent> wrote it" (#80)', () => {
    setup(entry(CODE));
    const one = doc([CODE[0], CODE[1], 'something a person typed over line three', CODE[3], CODE[4]]);
    assert.match(hover(one, 2)!, /^changed since Claude Code wrote it\n\nClaude Code · claude\\-opus\\-5\\-5 · session old\\-sess/);
    const two = doc([CODE[0], 'person line one', 'person line two', CODE[3], CODE[4]], 2);
    assert.match(hover(two, 1)!, /^changed since Claude Code/);
    assert.match(hover(two, 2)!, /^changed since Claude Code/);
    assert.equal(hover(two, 0)!.startsWith('changed since'), false, 'the anchors keep the plain text');
  });

  test('no label when the number of lines differs, at the top or bottom of the block, or when the record is not an agent (#80)', () => {
    setup(entry(CODE));
    assert.equal(hover(doc([CODE[0], CODE[1], 'x1', 'x2', CODE[3], CODE[4]]), 2), undefined, 'two lines for one');
    assert.equal(hover(doc([CODE[0], CODE[1], CODE[3], CODE[4]]), 1)!.startsWith('changed'), false);
    assert.equal(hover(doc(['// a new first line', CODE[0], CODE[1], CODE[2]]), 0), undefined, 'above the block');
    assert.equal(hover(doc([CODE[0], CODE[1], CODE[2], '// a new last line']), 3), undefined, 'below the block');
    setup(entry(CODE, { ai: false }));
    assert.equal(hover(doc([CODE[0], CODE[1], 'typed over', CODE[3], CODE[4]]), 2), undefined, 'a human record never labels');
  });

  test('the end-of-line note adds "changed since" on a changed line (#80)', () => {
    setup(entry(CODE));
    const d = doc([CODE[0], CODE[1], 'typed over line three of it', CODE[3], CODE[4]]);
    const notes: any[] = [];
    editor = { document: d, selection: { active: { line: 2 } }, setDecorations: (_: unknown, o: any) => notes.push(o) };
    setup(entry(CODE)); // register with the editor open: annotate() runs once
    assert.match(notes[notes.length - 1][0].renderOptions.after.contentText, /^Claude Code · old-sess · 2 hours ago · changed since$/);
  });

  // ---- #15 ----

  const person = (text: string[], o: Partial<Entry> = {}) => entry(text, { ai: false, person: true, tool: 'unknown', session: undefined, model: undefined, ms: Date.now() - 1000, ...o });

  test('a person\'s rewrite says "a person · rewrote it", names nobody and offers no session action (#15 AC4, ADR 0023)', () => {
    setup(person([L('mine')]));
    const v = hover(doc([L('mine')]), 0)!;
    assert.match(v, /^a person · rewrote it/);
    assert.ok(!v.includes('](command:') && !/session|model|Claude/.test(v));
    const notes: any[] = [];
    editor = { document: doc([L('mine')]), selection: { active: { line: 0 } }, setDecorations: (_: unknown, o: any) => notes.push(o) };
    setup(person([L('mine')]));
    assert.match(notes[notes.length - 1][0].renderOptions.after.contentText, /^a person · rewrote it/);
  });

  test("an untouched agent line never shows a person, even when a person's rewrite elsewhere has the same text; only a line no agent record matches does (#15 AC8, ADR 0023)", () => {
    const agent = entry([L('same'), L('b')], { ms: Date.now() - 5 * HOUR });
    setup(agent, person([L('same')])); // the person's record is newer
    const d = doc([L('same'), L('b'), '// elsewhere', L('p1')]);
    assert.match(hover(d, 0)!, /^Claude Code/, 'the agent line stays the agent');
    setup(agent, person([L('p1')]));
    assert.match(hover(d, 3)!, /^a person/);
    setup(agent, person([L('same')]));
    const typedOver = doc(['// the first line of the agent block was removed', L('b'), '// x', L('same')], 3);
    assert.match(hover(typedOver, 3)!, /^Claude Code/, "an agent's line outranks a person's line with the same text (ADR 0023)");
  });

  // ---- #32 ----

  test('matching work per version is bounded: past MAX_MATCH_STEPS the lines not reached show nothing and the call still ends (#32 AC, ADR 0021/0022)', () => {
    assert.ok(MAX_MATCH_STEPS >= 1_000_000);
    const pair = [L('rep'), L('rep2')];
    const many = Array.from({ length: 1500 }, (_, i) => entry(pair, { ms: Date.now() - i }));
    const text = Array.from({ length: 1000 }, () => pair).flat();
    setup(...many);
    const t = performance.now();
    const d = doc(text);
    const first = hover(d, 0);
    assert.ok(performance.now() - t < 5000, 'bounded');
    assert.ok(first, 'the first lines are reached');
    assert.equal(hover(d, text.length - 2), undefined, 'the last lines are not reached once the budget is spent');
  });

  test('whole-range checks hash at most MAX_RANGE_LINES_PER_EVENT lines per event: a newer range that fails uses the budget, an older one that would verify then shows nothing (#32, ADR 0021)', () => {
    const n = MAX_MATCH_LINES + 10_000; // a document above MAX_MATCH_LINES uses whole ranges only
    assert.ok(n * 2 > MAX_RANGE_LINES_PER_EVENT);
    const text = Array.from({ length: n }, (_, i) => `line ${i}`);
    const good = entry(text, { perLine: false, ms: 1_000 });
    const bad = { ...entry(text.slice(0, -1), { perLine: false, ms: 2_000 }), hash: hash(['not the text']) }; // newer, a different range, does not verify
    setup(bad, good);
    assert.equal(hover(doc(text), 5), undefined);
    setup(good);
    assert.ok(hover(doc(text), 5), 'alone, the same range verifies');
  });
});

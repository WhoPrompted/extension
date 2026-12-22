// Hover and end-of-line annotation (ADR 0006, 0008, 0022): a line is shown only if its content matches a record's line hash in the open buffer.
import { relative } from 'node:path';
import * as vscode from 'vscode';
import { hash, isShort, lineHash } from '../hooks/spool';
import { hookAgent } from '../hooks/agents';
import { agentFor } from './agents';
import { OPEN_COMMAND } from './agents/claude-code';
import type { Entry, Store } from './store';

export const COPY_COMMAND = 'whoprompted.copySessionId';
export const SESSION_ID = /^[A-Za-z0-9._:-]{1,128}$/;

// Matching hashes every buffer line per keystroke (about 35 ms at 50,000 lines). Bigger files use the whole-range check (ADR 0006).
export const MAX_MATCH_LINES = 50_000;

// Block matching takes at most this many steps (candidate lines, then lines walked) per document version. Past it, lines not yet reached show nothing (ADR 0022).
export const MAX_MATCH_STEPS = 1_000_000;

// Entries are used newest first (a stable sort, so on equal times the first in load order wins, as before; ADR 0021).
// A whole-range check hashes at most this many lines per event; past that the line shows nothing.
export const MAX_RANGE_LINES_PER_EVENT = 100_000;

// The same budget in characters, so a file of very long lines (minified) cannot stall the hash either (ADR 0021, 2026-12-12 note).
export const MAX_RANGE_CHARS_PER_EVENT = 8_000_000;

// Per document version, the hash of each range by "start:end": many records for one range cost one hash, and typing re-hashes only what is under the cursor.
const hashed = new WeakMap<vscode.TextDocument, { version: number; byRange: Map<string, string> }>();

// undefined: not enough budget left to check this range.
function matches(doc: vscode.TextDocument, e: Entry, left: { n: number; chars: number }): boolean | undefined {
  if (!e.hash?.startsWith('sha256:') || e.end > doc.lineCount) return false;
  let perDoc = hashed.get(doc);
  if (perDoc?.version !== doc.version) hashed.set(doc, (perDoc = { version: doc.version, byRange: new Map() }));
  const key = `${e.start}:${e.end}`;
  let h = perDoc.byRange.get(key);
  if (h === undefined) {
    if (e.end - e.start + 1 > left.n) return undefined;
    left.n -= e.end - e.start + 1;
    const lines: string[] = [];
    for (let i = e.start - 1; i < e.end; i++) {
      const t = doc.lineAt(i).text;
      if ((left.chars -= t.length) < 0) return undefined; // before hashing
      lines.push(t);
    }
    perDoc.byRange.set(key, (h = hash(lines)));
  }
  return h === e.hash;
}

// Entry e's k-th line (0-based) equals a buffer line; r is e's place in the newest-first order (ADR 0022).
interface Hit {
  e: Entry;
  k: number;
  r: number;
}
// A person's records (ADR 0023) are matched in their own pass, after the others: an agent's line always outranks a person's line with the same text.
interface Sub {
  readonly byHash: Map<string, Hit[]>; // built on first use: files over MAX_MATCH_LINES never need it
}
interface Index {
  main: Sub; // every record but a person's
  person: Sub;
  sorted: Entry[]; // the file's entries but a person's, newest first
  whole: Entry[]; // those without line hashes
}
const indexes = new WeakMap<Entry[], Index>(); // per index load: a keystroke does not rebuild it
// found: the record each line shows; pos: that line's place in it plus one, 0 when not known to be a single place (ADR 0024).
// person: the person's record a line shows when no other record matches it.
interface Matched {
  found: (Entry | undefined)[];
  pos: Int32Array;
  person: (Entry | undefined)[];
}
export type Snapshot = Matched & { version: number; entries: Entry[] };
const matched = new WeakMap<vscode.TextDocument, Snapshot>();
const NONE: Entry[] = []; // one array for "no records", so the per-version cache holds

function subIndex(sorted: Entry[]): Sub {
  let byHash: Map<string, Hit[]> | undefined;
  return {
    get byHash() {
      if (!byHash) {
        byHash = new Map();
        sorted.forEach((e, r) =>
          e.lines?.forEach((h, k) => {
            const l = byHash!.get(h);
            if (l) l.push({ e, k, r });
            else byHash!.set(h, [{ e, k, r }]);
          }),
        );
      }
      return byHash;
    },
  };
}

function indexFor(entries: Entry[]): Index {
  let idx = indexes.get(entries);
  if (!idx) {
    const all = [...entries].sort((a, b) => b.ms - a.ms);
    const sorted = all.filter((e) => !e.person);
    idx = { main: subIndex(sorted), person: subIndex(all.filter((e) => e.person)), sorted, whole: sorted.filter((e) => !e.lines) };
    indexes.set(entries, idx);
  }
  return idx;
}

// Per document version, the record each buffer line shows (ADR 0022, which amends ADR 0008):
// (a) the block covering it: a run of two or more buffer lines equal, in order, to consecutive lines of one record range, with a line that is not short.
//     The longest run wins, then the newest record.
// (b) else a line that is neither short nor repeated in the buffer: the newest record line with its hash, anywhere in the file.
// Runs start only at non-short lines and each is walked once, so the work is about the line hashes of the file; MAX_MATCH_STEPS bounds crafted packs.
function matchLines(doc: vscode.TextDocument, entries: Entry[]): Snapshot {
  const done = matched.get(doc);
  if (done?.version === doc.version && done.entries === entries) return done;
  const idx = indexFor(entries);
  let found: (Entry | undefined)[] = [];
  let pos = new Int32Array(doc.lineCount);
  const person: (Entry | undefined)[] = [];
  if (idx.main.byHash.size || idx.person.byHash.size) {
    const text = doc.getText().split('\n');
    const h = text.map(lineHash);
    const short = text.map(isShort);
    const count = new Map<string, number>();
    for (const x of h) count.set(x, (count.get(x) ?? 0) + 1);
    const budget = { left: MAX_MATCH_STEPS };
    ({ found, pos } = scan(idx.main, h, short, count, budget));
    if (idx.person.byHash.size) scan(idx.person, h, short, count, budget).found.forEach((e, i) => !found[i] && (person[i] = e));
  }
  const m = { version: doc.version, entries, found, pos, person };
  matched.set(doc, m);
  return m;
}

function scan(sub: Sub, h: string[], short: boolean[], count: Map<string, number>, budget: { left: number }) {
  const found: (Entry | undefined)[] = [];
  const pos = new Int32Array(h.length);
  const len = new Int32Array(h.length); // per line, the winning run's length and its record's rank
  const rank = new Int32Array(h.length);
  const ends = new Map<number, number>(); // per record and diagonal (i - k), where the last run walked there ended
  walk: for (let i = 0; i < h.length; i++) {
    if (short[i]) continue;
    for (const { e, k, r } of sub.byHash.get(h[i]) ?? []) {
      // shortcut: running out of steps drops every line not yet reached, not only this run; fine for crafted packs, a real file stays far below it.
      if (--budget.left < 0) break walk;
      const l = e.lines!;
      // A run of two or more needs a matching neighbour; most hits of a repeated line have none and cost no more than this.
      if (!(i > 0 && k > 0 && h[i - 1] === l[k - 1]) && !(i + 1 < h.length && k + 1 < l.length && h[i + 1] === l[k + 1])) continue;
      const diag = r * 2 ** 21 + (i - k + 2 ** 20);
      if ((ends.get(diag) ?? -1) >= i) continue; // inside a run already walked
      let a = i;
      let ka = k;
      while (a > 0 && ka > 0 && h[a - 1] === l[ka - 1]) {
        a--;
        ka--;
        budget.left--;
      }
      let b = i;
      let kb = k;
      while (b + 1 < h.length && kb + 1 < l.length && h[b + 1] === l[kb + 1]) {
        b++;
        kb++;
        budget.left--;
      }
      budget.left -= b - a + 1;
      if (budget.left < 0) break walk;
      ends.set(diag, b);
      if (b > a)
        for (let j = a; j <= b; j++)
          if (!len[j] || b - a + 1 > len[j] || (b - a + 1 === len[j] && r < rank[j])) {
            len[j] = b - a + 1;
            rank[j] = r;
            found[j] = e;
            pos[j] = ka + (j - a) + 1;
          }
    }
  }
  h.forEach((x, i) => {
    if (found[i] || short[i] || count.get(x) !== 1) return;
    const hits = sub.byHash.get(x);
    const top = hits?.[0];
    if (!top) return;
    found[i] = top.e;
    if (hits.filter((y) => y.e === top.e).length === 1) pos[i] = top.k + 1; // a hash repeated inside the record has no single place
  });
  return { found, pos };
}

// ADR 0024: an unmatched line between two anchors of one record, with as many lines as the record has between them, is that record's line changed since.
function changedSince(m: Matched, whole: Entry[], line: number, count: number): Entry | undefined {
  let i = line;
  while (i >= 0 && !m.found[i]) i--;
  let j = line;
  while (j < count && !m.found[j]) j++;
  const e = m.found[i];
  // shortcut: a whole-range record anywhere over the run blocks the label rather than being checked line by line; upgrade if other producers need it.
  if (!e?.ai || m.found[j] !== e || !m.pos[i] || m.pos[j] <= m.pos[i] || j - i !== m.pos[j] - m.pos[i] || whole.some((w) => w.start <= j && w.end >= i + 2)) return undefined;
  return e;
}

// The newest matching entry for the 0-based line, if it is AI-written. Entries without line hashes
// (other producers) keep the whole-range check at their recorded position (ADR 0006).
// Per line, the record each line shows, for the tracker of typed rewrites (rewrites.ts); undefined for a file outside a repository or over MAX_MATCH_LINES.
export function matchedFor(store: Store, doc: vscode.TextDocument): Snapshot | undefined {
  const repo = store.repoFor(doc.uri.fsPath);
  if (!repo || doc.lineCount > MAX_MATCH_LINES) return undefined;
  return matchLines(doc, repo.index.get(relative(repo.root, doc.uri.fsPath).split('\\').join('/')) ?? NONE);
}

function lookup(store: Store, doc: vscode.TextDocument, line: number): { entry: Entry; changed: boolean } | undefined {
  const repo = store.repoFor(doc.uri.fsPath);
  if (!repo) return undefined;
  const rel = relative(repo.root, doc.uri.fsPath).split('\\').join('/');
  const entries = repo.index.get(rel) ?? NONE;
  const big = doc.lineCount > MAX_MATCH_LINES;
  const m = big ? undefined : matchLines(doc, entries);
  let hit = m?.found[line];
  // Whole ranges, newest first, only those newer than the line answer; the first that verifies wins (ADR 0021).
  const left = { n: MAX_RANGE_LINES_PER_EVENT, chars: MAX_RANGE_CHARS_PER_EVENT };
  const idx = indexFor(entries);
  for (const e of big ? idx.sorted : idx.whole) {
    if (hit && e.ms <= hit.ms) break;
    if (e.start > line + 1 || line + 1 > e.end) continue;
    const ok = matches(doc, e, left);
    if (ok === undefined) return undefined; // a newer range might verify, so show nothing
    if (ok) {
      hit = e;
      break;
    }
  }
  if (hit) return hit.ai ? { entry: hit, changed: false } : undefined;
  const person = m?.person[line]; // only a line no other record matches (ADR 0023)
  if (person) return { entry: person, changed: false };
  const e = m && changedSince(m, idx.whole, line, doc.lineCount);
  return e && { entry: e, changed: true };
}

const PERSON = 'a person';
const agentName = (tool: string) => agentFor(tool)?.name ?? tool; // no part: the bare name

function model(e: Entry): string {
  let m = e.model?.replace(/^[^/]*\//, '');
  if (!m && e.pending) {
    m = hookAgent(e.tool)
      ?.model?.(e.pending, true)
      .model_id?.replace(/^[^/]*\//, ''); // only the agent's own part finds its model; it never waits for a read (ADR 0026)
  }
  return m ?? 'model unknown';
}

function ago(ms: number): string {
  const rtf = new Intl.RelativeTimeFormat(vscode.env.language, { numeric: 'auto' });
  const s = (ms - Date.now()) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536000],
    ['month', 2592000],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [u, n] of units) if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), u);
  return rtf.format(Math.round(s), 'second');
}

// Record text is untrusted: appendText escapes it, the link label is fixed, and exactly one command is enabled:
// Open session when the agent has a resume command and the ID has its format, else Copy session ID (ADR 0006, 0010, 0035).
function hoverFor(e: Entry, changed: boolean): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  md.supportHtml = false;
  if (e.person) return md.appendText(`${PERSON} · rewrote it ${ago(e.ms)}`); // names nobody, no session action (ADR 0023)
  if (changed) md.appendText(`changed since ${agentName(e.tool)} wrote it\n\n`);
  const agent = e.session ? agentFor(e.tool) : undefined;
  const open = !!(e.session && agent?.resume?.id.test(e.session));
  md.appendText([agentName(e.tool), model(e), ...(e.session ? [`session ${open ? e.session : e.session.slice(0, 8)}`] : []), ago(e.ms)].join(' · '));
  const command = open ? OPEN_COMMAND : COPY_COMMAND;
  if (e.session && (open || SESSION_ID.test(e.session))) {
    md.isTrusted = { enabledCommands: [command] };
    // The slug is the fixed list's own (agent.slug), never the record's text; the command checks both again.
    md.appendMarkdown(`\n\n[${open ? 'Open session' : 'Copy session ID'}](command:${command}?${encodeURIComponent(JSON.stringify(open ? [e.session, agent!.slug] : [e.session]))})`);
  }
  return md;
}

export function register(store: Store, context: vscode.ExtensionContext): void {
  const enabled = () => vscode.workspace.getConfiguration('whoprompted').get<boolean>('annotation.enabled', true);
  const note = vscode.window.createTextEditorDecorationType({
    after: { color: new vscode.ThemeColor('editorCodeLens.foreground'), margin: '0 0 0 2em' },
  });

  const annotate = () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const line = editor.selection.active.line;
    const hit = enabled() && editor.document.uri.scheme === 'file' ? lookup(store, editor.document, line) : undefined;
    const e = hit?.entry;
    const end = editor.document.lineAt(line).range.end;
    const text = e?.person
      ? `${PERSON} · rewrote it ${ago(e.ms)}`
      : e && [agentName(e.tool), ...(e.session ? [e.session.slice(0, 8)] : []), ago(e.ms), ...(hit?.changed ? ['changed since'] : [])].join(' · ');
    editor.setDecorations(note, e ? [{ range: new vscode.Range(end, end), renderOptions: { after: { contentText: text } } }] : []);
  };

  context.subscriptions.push(
    note,
    vscode.commands.registerCommand(COPY_COMMAND, (id: unknown) => {
      if (typeof id === 'string' && SESSION_ID.test(id)) void vscode.env.clipboard.writeText(id);
    }),
    vscode.languages.registerHoverProvider(
      { scheme: 'file' },
      {
        provideHover(doc, pos) {
          const hit = lookup(store, doc, pos.line);
          return hit && new vscode.Hover(hoverFor(hit.entry, hit.changed));
        },
      },
    ),
    store.onDidChange(annotate),
    vscode.window.onDidChangeTextEditorSelection(annotate),
    vscode.window.onDidChangeActiveTextEditor(annotate),
    vscode.workspace.onDidChangeTextDocument(annotate),
    vscode.workspace.onDidChangeConfiguration((c) => c.affectsConfiguration('whoprompted.annotation.enabled') && annotate()),
  );
  annotate();
}

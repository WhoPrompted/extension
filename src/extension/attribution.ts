// Hover and end-of-line annotation (ADR 0006, 0008): a line is shown only if its content matches a record's line hash in the open buffer.
import { relative } from 'node:path';
import * as vscode from 'vscode';
import { hash, isStrong, lineHash } from '../hooks/spool';
import { hookAgent } from '../hooks/agents';
import { agentFor } from './agents';
import type { Entry, Store } from './store';

export const COPY_COMMAND = 'whoprompted.copySessionId';
export const SESSION_ID = /^[A-Za-z0-9._:-]{1,128}$/;

// Matching hashes every buffer line per keystroke (about 35 ms at 50,000 lines). Bigger files use the whole-range check (ADR 0006).
export const MAX_MATCH_LINES = 50_000;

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

// Entry e's k-th line (0-based) equals a buffer line (ADR 0008).
interface Hit {
  e: Entry;
  k: number;
}
// Hits in entry order, so pos[0] is the newest. In a chain: the hits whose lines so far equal a buffer's strong line and the weak lines after it.
interface Node {
  pos: Hit[];
  kids?: Map<string, Node>; // by the next line's hash, built on first use
}
interface Index {
  readonly byHash: Map<string, Hit[]>; // built on first use: files over MAX_MATCH_LINES never need it
  roots: [Map<string, Node>, Map<string, Node>]; // by the strong line's hash, for chains going forward and backward
  sorted: Entry[]; // the file's entries, newest first
  whole: Entry[]; // those without line hashes
}
const indexes = new WeakMap<Entry[], Index>(); // per index load: a keystroke does not rebuild it
const matched = new WeakMap<vscode.TextDocument, { version: number; entries: Entry[]; found: (Entry | undefined)[] }>();

function indexFor(entries: Entry[]): Index {
  let idx = indexes.get(entries);
  if (!idx) {
    const sorted = [...entries].sort((a, b) => b.ms - a.ms);
    let byHash: Map<string, Hit[]> | undefined;
    idx = {
      get byHash() {
        if (!byHash) {
          byHash = new Map();
          for (const e of sorted)
            e.lines?.forEach((h, k) => {
              const l = byHash!.get(h);
              if (l) l.push({ e, k });
              else byHash!.set(h, [{ e, k }]);
            });
        }
        return byHash;
      },
      roots: [new Map(), new Map()],
      sorted,
      whole: sorted.filter((e) => !e.lines),
    };
    indexes.set(entries, idx);
  }
  return idx;
}

function root(idx: Index, h: string, d: 1 | -1): Node | undefined {
  const roots = idx.roots[d === 1 ? 0 : 1];
  const pos = idx.byHash.get(h);
  if (pos && !roots.has(h)) roots.set(h, { pos });
  return roots.get(h);
}

// The hits of n whose next line, one step in direction d, has hash h.
function step(n: Node, h: string, d: 1 | -1): Node | undefined {
  if (!n.kids) {
    n.kids = new Map();
    for (const p of n.pos) {
      const g = p.e.lines![p.k + d];
      if (g === undefined) continue;
      const kid = n.kids.get(g);
      if (kid) kid.pos.push({ e: p.e, k: p.k + d });
      else n.kids.set(g, { pos: [{ e: p.e, k: p.k + d }] });
    }
  }
  return n.kids.get(h);
}

// Per document version, the newest entry whose line hash matches each buffer line. A strong line matches anywhere in the file.
// A weak line ("}", blank) matches only as the next or previous line of a matched line of the same record range, in order (ADR 0008).
// One walk per direction over the buffer; the work does not grow with the number of entries that match (ADR 0021).
function matchLines(doc: vscode.TextDocument, entries: Entry[]): (Entry | undefined)[] {
  const done = matched.get(doc);
  if (done?.version === doc.version && done.entries === entries) return done.found;
  const idx = indexFor(entries);
  const found: (Entry | undefined)[] = [];
  if (idx.byHash.size) {
    const text = doc.getText().split('\n');
    const h = text.map(lineHash);
    text.forEach((t, i) => isStrong(t) && (found[i] = idx.byHash.get(h[i])?.[0].e));
    for (const d of [1, -1] as const) {
      let n: Node | undefined;
      for (let i = d === 1 ? 0 : text.length - 1; i >= 0 && i < text.length; i += d) {
        if (isStrong(text[i])) n = root(idx, h[i], d);
        else {
          n = n && step(n, h[i], d);
          const e = n?.pos[0].e;
          // Strictly newer: on a tie the forward answer stays, as it comes first today.
          if (e && (!found[i] || e.ms > found[i]!.ms)) found[i] = e;
        }
      }
    }
  }
  matched.set(doc, { version: doc.version, entries, found });
  return found;
}

// The newest matching entry for the 0-based line, if it is AI-written. Entries without line hashes
// (other producers) keep the whole-range check at their recorded position (ADR 0006).
function lookup(store: Store, doc: vscode.TextDocument, line: number): Entry | undefined {
  const repo = store.repoFor(doc.uri.fsPath);
  if (!repo) return undefined;
  const rel = relative(repo.root, doc.uri.fsPath).split('\\').join('/');
  const entries = repo.index.get(rel) ?? [];
  const big = doc.lineCount > MAX_MATCH_LINES;
  let hit = big ? undefined : matchLines(doc, entries)[line];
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
  return hit?.ai ? hit : undefined;
}

const agentName = (tool: string) => agentFor(tool)?.name ?? tool; // no part: the bare name

function model(e: Entry): string {
  let m = e.model?.replace(/^[^/]*\//, '');
  if (!m && e.pending) {
    m = hookAgent(e.tool)?.model?.(e.pending, true).model_id?.replace(/^[^/]*\//, ''); // only the agent's own part finds its model; it never waits for a read (ADR 0026)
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
// the agent's own session action (Open session for Claude Code with a UUID session) or Copy session ID (ADR 0006, 0010).
function hoverFor(e: Entry): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  md.supportHtml = false;
  const opens = e.session ? agentFor(e.tool)?.openCommand?.(e.session) : undefined;
  const open = !!opens;
  md.appendText([agentName(e.tool), model(e), ...(e.session ? [`session ${open ? e.session : e.session.slice(0, 8)}`] : []), ago(e.ms)].join(' · '));
  const command = opens ?? COPY_COMMAND;
  if (e.session && (open || SESSION_ID.test(e.session))) {
    md.isTrusted = { enabledCommands: [command] };
    md.appendMarkdown(`\n\n[${open ? 'Open session' : 'Copy session ID'}](command:${command}?${encodeURIComponent(JSON.stringify([e.session]))})`);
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
    const e = enabled() && editor.document.uri.scheme === 'file' ? lookup(store, editor.document, line) : undefined;
    const end = editor.document.lineAt(line).range.end;
    const text = e && [agentName(e.tool), ...(e.session ? [e.session.slice(0, 8)] : []), ago(e.ms)].join(' · ');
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
          const e = lookup(store, doc, pos.line);
          return e && new vscode.Hover(hoverFor(e));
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

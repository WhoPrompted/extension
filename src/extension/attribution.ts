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

// Per document version, so typing re-hashes only the entries under the cursor.
const verified = new WeakMap<vscode.TextDocument, WeakMap<Entry, { version: number; ok: boolean }>>();

function matches(doc: vscode.TextDocument, e: Entry): boolean {
  if (!e.hash?.startsWith('sha256:') || e.end > doc.lineCount) return false;
  let perDoc = verified.get(doc);
  if (!perDoc) verified.set(doc, (perDoc = new WeakMap()));
  const hit = perDoc.get(e);
  if (hit?.version === doc.version) return hit.ok;
  const lines: string[] = [];
  for (let i = e.start - 1; i < e.end; i++) lines.push(doc.lineAt(i).text);
  const ok = hash(lines) === e.hash;
  perDoc.set(e, { version: doc.version, ok });
  return ok;
}

// Entry e's k-th line (0-based) equals a buffer line (ADR 0008).
interface Hit {
  e: Entry;
  k: number;
}
const byHash = new WeakMap<Entry[], Map<string, Hit[]>>(); // per index load: a keystroke does not rebuild it
const matched = new WeakMap<vscode.TextDocument, { version: number; entries: Entry[]; hits: (Hit[] | undefined)[] }>();

function hashIndex(entries: Entry[]): Map<string, Hit[]> {
  let idx = byHash.get(entries);
  if (!idx) {
    byHash.set(entries, (idx = new Map()));
    for (const e of entries)
      e.lines?.forEach((h, k) => {
        const l = idx!.get(h);
        if (l) l.push({ e, k });
        else idx!.set(h, [{ e, k }]);
      });
  }
  return idx;
}

// Per document version, hit lists for every buffer line. A strong line matches anywhere in the file. A weak line
// ("}", blank) matches only as the next or previous line of a matched line of the same record range, in order.
function matchLines(doc: vscode.TextDocument, entries: Entry[]): (Hit[] | undefined)[] {
  const done = matched.get(doc);
  if (done?.version === doc.version && done.entries === entries) return done.hits;
  const idx = hashIndex(entries);
  const hits: (Hit[] | undefined)[] = [];
  if (idx.size) {
    const text = doc.getText().split('\n');
    const h = text.map(lineHash);
    text.forEach((t, i) => isStrong(t) && (hits[i] = idx.get(h[i])));
    const extend = (i: number, d: 1 | -1) => {
      const prev = hits[i - d];
      if (!prev || isStrong(text[i])) return;
      const next = (idx.get(h[i]) ?? []).filter((c) => prev.some((p) => p.e === c.e && p.k + d === c.k));
      if (next.length) hits[i] = [...(hits[i] ?? []), ...next];
    };
    for (let i = 1; i < text.length; i++) extend(i, 1);
    for (let i = text.length - 2; i >= 0; i--) extend(i, -1);
  }
  matched.set(doc, { version: doc.version, entries, hits });
  return hits;
}

// The newest matching entry for the 0-based line, if it is AI-written. Entries without line hashes
// (other producers) keep the whole-range check at their recorded position (ADR 0006).
function lookup(store: Store, doc: vscode.TextDocument, line: number): Entry | undefined {
  const repo = store.repoFor(doc.uri.fsPath);
  if (!repo) return undefined;
  const rel = relative(repo.root, doc.uri.fsPath).split('\\').join('/');
  const entries = repo.index.get(rel) ?? [];
  const big = doc.lineCount > MAX_MATCH_LINES;
  const found = (big ? [] : (matchLines(doc, entries)[line] ?? [])).map((c) => c.e);
  found.push(...entries.filter((e) => (big || !e.lines) && e.start <= line + 1 && line + 1 <= e.end && matches(doc, e)));
  const hit = found.reduce<Entry | undefined>((a, b) => (!a || b.ms > a.ms ? b : a), undefined);
  return hit?.ai ? hit : undefined;
}

const agentName = (tool: string) => agentFor(tool)?.name ?? tool; // no part: the bare name

function model(e: Entry): string {
  let m = e.model?.replace(/^[^/]*\//, '');
  if (!m && e.pending) {
    m = hookAgent(e.tool)?.model?.(e.pending).model_id?.replace(/^[^/]*\//, ''); // only the agent's own part finds its model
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

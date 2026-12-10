// Hover and end-of-line annotation (ADR 0006): a range is shown only if its hash matches the open buffer.
import { relative } from 'node:path';
import * as vscode from 'vscode';
import { hash } from '../hooks/spool';
import { resolveTurn } from '../hooks/transcript';
import type { Entry, Store } from './store';

export const COPY_COMMAND = 'whoprompted.copySessionId';
export const SESSION_ID = /^[A-Za-z0-9._:-]{1,128}$/;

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

// The newest verified entry covering the 0-based line, if it is AI-written.
function lookup(store: Store, doc: vscode.TextDocument, line: number): Entry | undefined {
  const repo = store.repoFor(doc.uri.fsPath);
  if (!repo) return undefined;
  const rel = relative(repo.root, doc.uri.fsPath).split('\\').join('/');
  const hit = (repo.index.get(rel) ?? [])
    .filter((e) => e.start <= line + 1 && line + 1 <= e.end)
    .sort((a, b) => b.ms - a.ms)
    .find((e) => matches(doc, e));
  return hit?.ai ? hit : undefined;
}

const agentName = (tool: string) => (tool === 'claude-code' ? 'Claude Code' : tool);

function model(e: Entry): string {
  let m = e.model?.replace(/^[^/]*\//, '');
  if (!m && e.pending) {
    const t = resolveTurn(e.pending).model;
    if (t && !t.startsWith('<')) m = t; // "<synthetic>" is not a real model
  }
  return m ?? 'model unknown';
}

function ago(ms: number): string {
  const rtf = new Intl.RelativeTimeFormat(vscode.env.language, { numeric: 'auto' });
  const s = (ms - Date.now()) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [u, n] of units) if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), u);
  return rtf.format(Math.round(s), 'second');
}

// Record text is untrusted: appendText escapes it, the link label is fixed, and only COPY_COMMAND is enabled (ADR 0006).
function hoverFor(e: Entry): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  md.supportHtml = false;
  md.isTrusted = { enabledCommands: [COPY_COMMAND] };
  md.appendText([agentName(e.tool), model(e), ...(e.session ? [`session ${e.session.slice(0, 8)}`] : []), ago(e.ms)].join(' · '));
  if (e.session && SESSION_ID.test(e.session))
    md.appendMarkdown(`\n\n[Copy session ID](command:${COPY_COMMAND}?${encodeURIComponent(JSON.stringify([e.session]))})`);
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
    vscode.languages.registerHoverProvider({ scheme: 'file' }, {
      provideHover(doc, pos) {
        const e = lookup(store, doc, pos.line);
        return e && new vscode.Hover(hoverFor(e));
      },
    }),
    store.onDidChange(annotate),
    vscode.window.onDidChangeTextEditorSelection(annotate),
    vscode.window.onDidChangeActiveTextEditor(annotate),
    vscode.workspace.onDidChangeTextDocument(annotate),
    vscode.workspace.onDidChangeConfiguration((c) => c.affectsConfiguration('whoprompted.annotation.enabled') && annotate()),
  );
  annotate();
}

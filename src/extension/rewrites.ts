// Credit typed rewrites to "a person" (ADR 0023, spike #81). VS Code's stable API cannot say what made an edit, so a change counts as typed only on
// keyboard evidence: it is at a caret, at most two characters, in the active editor of a focused window, and the next event is a Keyboard selection change.
// Everything else credits nobody. Credited lines are written to <git-dir>/whoprompted/person/, which the 1.0.x readers and the share stage never read.
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as vscode from 'vscode';
import { META_KEY, hash, lineHash } from '../hooks/spool';
import { matchedFor, type Snapshot } from './attribution';
import type { Store } from './store';

const CONFIRM_MS = 10; // observed in #81: 1.4 to 3.4 ms
const WRITE_MS = 500; // the record is read back by the watcher, so a label shows about 1 s after the last typed change
const MAX_TYPED = 2;
const BREAK = /\r\n|\r|\n/g;
const ENTER = /^(\r\n|\r|\n)[ \t]*$/;

interface Tracked {
  doc: vscode.TextDocument;
  credit: Map<number, number>; // 0-based line -> the batch time it was credited
  touched: boolean; // false: the credit is only what the records show, and is read again whenever they reload
  seeded?: unknown; // the entries the credit was read from
  prev?: Snapshot; // what each line showed at the document's last version, before the next change
  batch?: number; // the time shared by lines credited since the last write
  timer?: NodeJS.Timeout;
  write: boolean; // the records are out of date
  dir?: string;
  rel?: string;
}

const breaks = (text: string) => (text.match(BREAK) ?? []).length;

// Every change is at an empty caret of the editor's selections before the change, and is a short insertion without a line break or a 1-for-1 overtype.
function isTyped(changes: readonly vscode.TextDocumentContentChangeEvent[], before: readonly vscode.Selection[] | undefined): boolean {
  if (!before) return false;
  return changes.every((c) => {
    const r = c.range;
    if (r.start.line !== r.end.line || breaks(c.text) || !before.some((s) => s.isEmpty && s.active.isEqual(r.start))) return false;
    return r.isEmpty ? c.text.length >= 1 && c.text.length <= MAX_TYPED : c.rangeLength === 1 && c.text.length === 1;
  });
}

// Moves the credited lines through one event's changes (ADR 0023 rule 3). A line a change touches keeps its credit only if the change leaves it one
// line and `keep` holds (active editor of a focused window, document dirty); a break added after a line's last character leaves the line as it was.
function remap(credit: Map<number, number>, changes: readonly vscode.TextDocumentContentChangeEvent[], doc: vscode.TextDocument, keep: boolean) {
  const cs = [...changes].sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character);
  const delta = (c: vscode.TextDocumentContentChangeEvent) => breaks(c.text) - (c.range.end.line - c.range.start.line);
  const next = new Map<number, number>();
  let edited = false;
  let ci = 0;
  let shift = 0;
  for (const line of [...credit.keys()].sort((a, b) => a - b)) {
    while (ci < cs.length && cs[ci].range.end.line < line) shift += delta(cs[ci++]);
    let ok = true;
    for (let k = ci; k < cs.length && cs[k].range.start.line <= line; k++) {
      const c = cs[k];
      const one = c.range.start.line === c.range.end.line && !breaks(c.text);
      const enter = c.range.isEmpty && ENTER.test(c.text) && c.range.start.line === line && line + shift + 1 < doc.lineCount && doc.lineAt(line + shift + 1).text.trim() === '';
      if (enter) continue;
      edited = true;
      if (!(one && keep)) ok = false;
    }
    if (ok) next.set(line + shift, credit.get(line)!);
  }
  return { credit: next, edited };
}

export function registerRewrites(store: Store, context: vscode.ExtensionContext): void {
  const tracked = new Map<string, Tracked>();
  const selections = new WeakMap<vscode.TextEditor, readonly vscode.Selection[]>();
  let pending: { doc: vscode.TextDocument; at: number; lines: number[] } | undefined;

  const active = (doc: vscode.TextDocument) => vscode.window.activeTextEditor?.document === doc;

  // Re-reads what each line shows; while nothing has been credited here, the credit is whatever the records say.
  function snapshot(t: Tracked) {
    const m = matchedFor(store, t.doc);
    t.prev = m;
    if (m && !t.touched && t.seeded !== m.entries) {
      t.seeded = m.entries;
      t.credit = new Map();
      m.person.forEach((e, i) => e && t.credit.set(i, e.ms));
    }
  }

  function follow(doc: vscode.TextDocument): Tracked | undefined {
    if (doc.uri.scheme !== 'file') return undefined;
    const key = doc.uri.toString();
    let t = tracked.get(key);
    if (!t) {
      const repo = store.repoFor(doc.uri.fsPath);
      if (!repo) return undefined;
      t = { doc, credit: new Map(), touched: false, write: false, rel: relative(repo.root, doc.uri.fsPath).split('\\').join('/') };
      tracked.set(key, t);
    }
    t.dir ??= store.repoFor(doc.uri.fsPath)?.personDir;
    return t;
  }

  // Rewrites the document's person file from the credit now held: only current lines, one record per batch (ADR 0023 rule 4).
  function flush(t: Tracked, last = false) {
    clearTimeout(t.timer);
    t.timer = undefined;
    if (!t.write) return;
    t.dir ??= store.repoFor(t.doc.uri.fsPath)?.personDir;
    if (!t.dir || !t.rel) {
      if (!last) t.timer = setTimeout(() => flush(t), WRITE_MS); // the git dir is still being resolved
      return;
    }
    t.write = false;
    t.batch = undefined; // the next typed change starts a new batch
    try {
      const groups = new Map<number, number[]>();
      for (const [line, ms] of t.credit) if (line < t.doc.lineCount) groups.set(ms, [...(groups.get(ms) ?? []), line]);
      const records: string[] = [];
      for (const [ms, lines] of groups) {
        lines.sort((a, b) => a - b);
        const ranges: { start_line: number; end_line: number; content_hash: string }[] = [];
        const hashes: string[][] = [];
        for (let i = 0; i < lines.length; ) {
          let j = i;
          while (j + 1 < lines.length && lines[j + 1] === lines[j] + 1) j++;
          const text = lines.slice(i, j + 1).map((l) => t.doc.lineAt(l).text);
          ranges.push({ start_line: lines[i] + 1, end_line: lines[j] + 1, content_hash: hash(text) });
          hashes.push(text.map(lineHash));
          i = j + 1;
        }
        records.push(
          JSON.stringify({
            version: '0.1',
            id: randomUUID(),
            timestamp: new Date(ms).toISOString(),
            files: [{ path: t.rel, conversations: [{ contributor: { type: 'mixed' }, ranges }] }],
            metadata: { [META_KEY]: { line_hashes: hashes } },
          }),
        );
      }
      const name = createHash('sha256').update(t.rel).digest('hex') + '.json';
      const file = join(t.dir, name);
      if (!records.length) {
        try {
          unlinkSync(file);
        } catch {
          // none written yet
        }
        return;
      }
      mkdirSync(t.dir, { recursive: true });
      const tmp = join(t.dir, `.${name}.tmp`);
      writeFileSync(tmp, records.join('\n') + '\n');
      renameSync(tmp, file);
    } catch {
      // best effort: the label is local and the next change writes again
    }
  }

  function later(t: Tracked) {
    t.write = true;
    clearTimeout(t.timer);
    t.timer = setTimeout(() => flush(t), WRITE_MS);
  }

  function onChange(e: vscode.TextDocumentChangeEvent) {
    if (!e.contentChanges.length) return;
    pending = undefined; // a confirming selection change must be the very next event
    const t = tracked.get(e.document.uri.toString());
    if (!t) return;
    const doc = e.document;
    const keep = active(doc) && vscode.window.state.focused && doc.isDirty;
    const prev = t.prev;
    const before = t.credit.size;
    const r = remap(t.credit, e.contentChanges, doc, keep);
    t.credit = r.credit;
    if (before) t.touched = true;
    if (r.edited || t.credit.size !== before) later(t);
    if (keep && e.reason === undefined && prev?.version === doc.version - 1 && isTyped(e.contentChanges, selections.get(vscode.window.activeTextEditor!))) {
      // Only lines that showed an agent or a person before the change can be credited; a new line shows nothing (ADR 0023 rule 2).
      const lines = [...new Set(e.contentChanges.map((c) => c.range.start.line))].filter((l) => t.credit.has(l) || prev.found[l]?.ai || prev.person[l]);
      if (lines.length) pending = { doc, at: performance.now(), lines };
    }
    snapshot(t);
  }

  function onSelection(e: vscode.TextEditorSelectionChangeEvent) {
    const p = pending;
    if (p && e.textEditor.document === p.doc) {
      pending = undefined;
      const t = tracked.get(p.doc.uri.toString());
      if (t && e.kind === vscode.TextEditorSelectionChangeKind.Keyboard && performance.now() - p.at <= CONFIRM_MS && e.textEditor === vscode.window.activeTextEditor) {
        t.batch ??= Date.now();
        for (const l of p.lines) {
          if (l >= p.doc.lineCount || t.prev?.found[l]?.ai) continue; // typed back to the agent's own text: the agent shows
          if (!t.credit.has(l)) t.credit.set(l, t.batch);
        }
        t.touched = true;
        later(t);
      }
    }
    selections.set(e.textEditor, e.selections);
  }

  const watch = (editor: vscode.TextEditor | undefined) => {
    if (!editor) return;
    selections.set(editor, editor.selections);
    const t = follow(editor.document);
    if (t) snapshot(t);
  };

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument(onChange),
    vscode.window.onDidChangeTextEditorSelection(onSelection),
    vscode.window.onDidChangeActiveTextEditor(watch),
    vscode.window.onDidChangeVisibleTextEditors((l) => l.forEach((x) => selections.has(x) || selections.set(x, x.selections))),
    vscode.workspace.onDidCloseTextDocument((d) => {
      const t = tracked.get(d.uri.toString());
      if (!t) return;
      flush(t, true);
      tracked.delete(d.uri.toString());
    }),
    store.onDidChange(() => {
      const d = vscode.window.activeTextEditor?.document;
      const t = d && tracked.get(d.uri.toString());
      if (t) snapshot(t);
    }),
    // Deactivate: write what is waiting.
    { dispose: () => tracked.forEach((t) => flush(t, true)) },
  );
  vscode.window.visibleTextEditors.forEach((x) => selections.set(x, x.selections));
  watch(vscode.window.activeTextEditor);
}

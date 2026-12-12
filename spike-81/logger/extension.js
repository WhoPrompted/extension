// Throwaway spike for issue #81. Logs edit events with NO document text, NO clipboard text, NO real paths.
const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LOG = path.join(os.tmpdir(), 'whoprompted-81-events.log');
const KIND = { 1: 'Keyboard', 2: 'Mouse', 3: 'Command' };
const REASON = { 1: 'Undo', 2: 'Redo' };
// Row labels shown in the status bar; keep in step with the checklist on issue #81.
const ROWS = [
  'typing letters', 'Backspace', 'Delete', 'Enter', 'paste (Cmd+V)', 'cut (Cmd+X)', 'dead key / IME (Option+E then E)',
  'multi-cursor typing', 'auto-close brackets and quotes', 'snippet insert + Tab stops', 'toggle comment (Cmd+/)',
  'move line (Option+Down)', 'copy line (Shift+Option+Down)', 'indent (Cmd+])', 'find + replace, single', 'Replace All',
  'drag and drop of text', 'undo (Cmd+Z)', 'redo (Cmd+Shift+Z)', 'suggest widget accept, word/symbol',
  'suggest widget accept, AI item', 'inline suggestion accept (Tab)', 'next edit suggestion accept', 'format on type',
  'format on save', 'quick fix', 'rename (F2)', 'edit from a second window', 'Copilot agent request 1',
  'Copilot inline chat request 2', 'Claude Code diff accept', 'reload from disk', 'prober timer while you type',
  'prober automatic suite',
];

const t0 = process.hrtime.bigint();
const now = () => Number((process.hrtime.bigint() - t0) / 1000n) / 1000; // ms, monotonic
let seq = 0, row = -1, lastChangeAt = -1, lastKbSelAt = -1, status;
const ids = new Map();
const docId = (d) => { const k = d.uri.toString(); if (!ids.has(k)) ids.set(k, 'd' + (ids.size + 1)); return ids.get(k); };
const prevSel = new Map();
let saveWindow = null;

function w(o) {
  const line = JSON.stringify({ n: ++seq, t: +now().toFixed(2), row: row + 1, focus: vscode.window.state.focused, ...o });
  fs.appendFileSync(LOG, line + '\n');
}
const sels = (a) => a.map((s) => [s.anchor.line, s.anchor.character, s.active.line, s.active.character]);

function activate(ctx) {
  fs.writeFileSync(LOG, '');
  w({
    ev: 'start', vscode: vscode.version, os: `${os.platform()} ${os.release()}`,
    // only the extensions the spike is about: the owner's other extensions stay private
    exts: vscode.extensions.all.filter((e) => /copilot|claude|vim|spike81/i.test(e.id)).map((e) => `${e.id}@${e.packageJSON.version}`),
  });
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 1000);
  status.text = 'Spike81: no row yet';
  status.show();

  ctx.subscriptions.push(
    vscode.commands.registerCommand('spike81.nextRow', () => {
      row += 1;
      status.text = `Spike81 row ${row + 1}: ${ROWS[row] || '(end)'}`;
      w({ ev: 'ROW', label: ROWS[row] || 'end' });
    }),
    vscode.commands.registerCommand('spike81.log', (label) => w({ ev: 'MARK', label: String(label).slice(0, 80) })),
    vscode.commands.registerCommand('spike81.clear', () => { fs.writeFileSync(LOG, ''); seq = 0; }),
    vscode.window.onDidChangeWindowState((s) => w({ ev: 'focus', focused: s.focused })),
    vscode.window.onDidChangeActiveTextEditor((e) => w({ ev: 'activeEditor', doc: e && docId(e.document), scheme: e && e.document.uri.scheme })),
    vscode.workspace.onWillSaveTextDocument((e) => { saveWindow = docId(e.document); w({ ev: 'willSave', doc: saveWindow, reason: e.reason }); }),
    vscode.workspace.onDidSaveTextDocument((d) => { w({ ev: 'didSave', doc: docId(d) }); saveWindow = null; }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.scheme === 'output') return;
      const t = now();
      const ae = vscode.window.activeTextEditor;
      const sinceKb = lastKbSelAt < 0 ? null : +(t - lastKbSelAt).toFixed(2);
      lastChangeAt = t;
      w({
        ev: 'doc', doc: docId(e.document), scheme: e.document.uri.scheme, reason: REASON[e.reason] || null,
        inActive: !!ae && ae.document === e.document,
        visible: vscode.window.visibleTextEditors.some((x) => x.document === e.document),
        inSave: saveWindow === docId(e.document), sinceKb, caret: ae && ae.document === e.document ? sels(ae.selections) : null,
        // lengths and line counts only, never the inserted text
        ch: e.contentChanges.map((c) => ({
          s: [c.range.start.line, c.range.start.character], e: [c.range.end.line, c.range.end.character],
          del: c.rangeLength, ins: c.text.length, insLines: c.text.split('\n').length - 1,
        })),
      });
    }),
    vscode.window.onDidChangeTextEditorSelection((e) => {
      if (e.textEditor.document.uri.scheme === 'output') return;
      const t = now();
      const kind = KIND[e.kind] || null;
      const id = docId(e.textEditor.document);
      const sinceChange = lastChangeAt < 0 ? null : +(t - lastChangeAt).toFixed(2);
      if (kind === 'Keyboard') lastKbSelAt = t;
      w({ ev: 'sel', doc: id, kind, inActive: vscode.window.activeTextEditor === e.textEditor, before: prevSel.get(id) || null, after: sels(e.selections), sinceChange });
      prevSel.set(id, sels(e.selections));
    }),
  );
}
module.exports = { activate };

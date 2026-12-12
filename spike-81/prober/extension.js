// Throwaway spike for issue #81. A SEPARATE extension that edits the way "another extension" would.
// Runs once on startup if the flag file exists (so an agent can drive it), or from the command palette.
const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FLAG = path.join(os.tmpdir(), 'whoprompted-81-autorun');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mark = (s) => vscode.commands.executeCommand('spike81.log', s);
const ex = (c, ...a) => vscode.commands.executeCommand(c, ...a);
const P = (l, c) => new vscode.Position(l, c);
const caretAt = (ed, l, c) => { ed.selection = new vscode.Selection(P(l, c), P(l, c)); };

async function step(label, fn, wait = 500) {
  await mark(`PROBE ${label}`);
  try {
    const a = vscode.window.activeTextEditor; // put widget focus back in the editor (chat input grabs it)
    if (a && !/^3[23] /.test(label)) await vscode.window.showTextDocument(a.document, { viewColumn: a.viewColumn, preserveFocus: false });
    await ex('workbench.action.focusActiveEditorGroup');
    await sleep(100);
    await fn();
  } catch (e) { await mark(`ERR ${label}: ${String(e.message || e).slice(0, 60)}`); }
  await sleep(wait);
}

async function openDummy(name) {
  const root = vscode.workspace.workspaceFolders[0].uri;
  return vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, name)));
}

async function run(agentRun) {
  // Agent run only: the chat view grabs widget focus in an unfocused window, so `type` lands in the chat box.
  if (agentRun) { await vscode.workspace.getConfiguration('chat').update('disableAIFeatures', true, vscode.ConfigurationTarget.Workspace); await sleep(2000); }
  const ed = await openDummy('dummy-81.js');
  const uri = ed.document.uri;
  // The chat view grabs focus on startup, and `type` goes to the focused widget, not activeTextEditor.
  await ex('workbench.action.closeAuxiliaryBar');
  await ex('workbench.action.closePanel');
  await ex('workbench.action.focusFirstEditorGroup');
  await sleep(5000);
  await ex('spike81.nextRow'); // also smoke-tests the owner's row marker
  await step('00a organizeImports code action', async () => { await ex('editor.action.codeAction', { kind: 'source.organizeImports', apply: 'first' }); }, 2000);
  await step('00b rename provider result applied as workspace edit', async () => {
    const i = ed.document.getText().indexOf('alpha');
    const we = await ex('vscode.executeDocumentRenameProvider', uri, ed.document.positionAt(i + 1), 'alpha81');
    await vscode.workspace.applyEdit(we);
  }, 1500);
  await step('01 TextEditor.edit insert at caret', async () => { caretAt(ed, 1, 0); await ed.edit((b) => b.insert(P(1, 0), 'Q')); });
  await step('02 TextEditor.edit insert away from caret', async () => { caretAt(ed, 1, 0); await ed.edit((b) => b.insert(P(7, 0), 'R')); });
  await step('03 workspace.applyEdit insert at caret', async () => { caretAt(ed, 2, 0); const e = new vscode.WorkspaceEdit(); e.insert(uri, P(2, 0), 'S'); await vscode.workspace.applyEdit(e); });
  await step('04 workspace.applyEdit insert away from caret', async () => { caretAt(ed, 2, 0); const e = new vscode.WorkspaceEdit(); e.insert(uri, P(7, 0), 'T'); await vscode.workspace.applyEdit(e); });
  await step('05 executeCommand type "a"', async () => { caretAt(ed, 3, 0); await ex('type', { text: 'a' }); });
  await step('06 executeCommand type "b" x3 in a row', async () => { for (const c of 'bcd') { await ex('type', { text: c }); } });
  await step('07 executeCommand type newline', async () => { await ex('type', { text: '\n' }); });
  await step('08 executeCommand deleteLeft', async () => { await ex('deleteLeft'); });
  await step('09 executeCommand deleteRight', async () => { caretAt(ed, 3, 0); await ex('deleteRight'); });
  await step('10 executeCommand tab', async () => { caretAt(ed, 3, 0); await ex('tab'); });
  await step('11 clipboardPasteAction (clipboard holds dummy text)', async () => {
    const saved = await vscode.env.clipboard.readText(); // restored below; never logged
    await vscode.env.clipboard.writeText('PASTE81');
    caretAt(ed, 4, 0);
    await ex('editor.action.clipboardPasteAction');
    await sleep(300);
    await vscode.env.clipboard.writeText(saved);
  });
  await step('12 clipboardCutAction (select first 3 chars of line 5)', async () => {
    const saved = await vscode.env.clipboard.readText();
    ed.selection = new vscode.Selection(P(5, 0), P(5, 3));
    await ex('editor.action.clipboardCutAction');
    await sleep(300);
    await vscode.env.clipboard.writeText(saved);
  });
  await step('13 insertSnippet with tab stops', async () => { caretAt(ed, 6, 0); await ex('editor.action.insertSnippet', { snippet: 'if (${1:c}) {\n\t${2:d}\n}$0' }); });
  await step('14 jumpToNextSnippetPlaceholder', async () => { await ex('jumpToNextSnippetPlaceholder'); });
  await step('15 leaveSnippet', async () => { await ex('leaveSnippet'); });
  await step('16 toggle comment', async () => { caretAt(ed, 2, 0); await ex('editor.action.commentLine'); });
  await step('17 move line down', async () => { await ex('editor.action.moveLinesDownAction'); });
  await step('18 copy line down', async () => { await ex('editor.action.copyLinesDownAction'); });
  await step('19 indent lines', async () => { await ex('editor.action.indentLines'); });
  await step('20 outdent lines', async () => { await ex('editor.action.outdentLines'); });
  await step('21 delete line', async () => { await ex('editor.action.deleteLines'); });
  await step('22 undo', async () => { await ex('undo'); });
  await step('23 redo', async () => { await ex('redo'); });
  await step('24 find + replace one', async () => {
    caretAt(ed, 0, 0);
    await ex('editor.actions.findWithArgs', { searchString: 'foo', replaceString: 'bar81', isRegex: false });
    await sleep(500);
    await ex('editor.action.replaceOne');
  }, 800);
  await step('25 find + replace all', async () => { await ex('editor.action.replaceAll'); }, 800);
  await ex('closeFindWidget');
  await step('26 formatDocument', async () => { await ex('editor.action.formatDocument'); }, 1500);
  await step('27 formatSelection', async () => { ed.selection = new vscode.Selection(P(3, 0), P(5, 0)); await ex('editor.action.formatSelection'); }, 1500);
  await step('30 type "}" with formatOnType (settings.json)', async () => { ed.selection = new vscode.Selection(P(4, 0), P(4, 0)); await ex('type', { text: 'if(x){' }); await ex('type', { text: '\n' }); await ex('type', { text: '}' }); }, 1500);
  await step('31 format on save (formatOnSave on, dirty doc, save command)', async () => { await ex('workbench.action.files.save'); }, 2000);
  await step('32 edit in unfocused split (other-81.js, active editor is dummy-81.js)', async () => {
    const other = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.joinPath(uri, '..', 'other-81.js')), { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false });
    const first = await vscode.window.showTextDocument(ed.document, { viewColumn: ed.viewColumn, preserveFocus: false });
    await other.edit((b) => b.insert(P(0, 0), 'U'));
    await sleep(300);
    await first.edit((b) => b.insert(P(0, 0), 'V')); // control: edit in the active editor
  }, 1000);
  await step('33 applyEdit on a document that is not visible (hidden-81.js)', async () => {
    const d = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(uri, '..', 'hidden-81.js'));
    const e = new vscode.WorkspaceEdit(); e.insert(d.uri, P(0, 0), 'W'); await vscode.workspace.applyEdit(e);
  });
  await step('34 timer: TextEditor.edit at caret every 200ms x10', async () => { const a = vscode.window.activeTextEditor; for (let i = 0; i < 10; i++) { await a.edit((b) => b.insert(a.selection.active, 'Z')); await sleep(200); } });
  await step('35 timer: executeCommand type at caret every 200ms x10', async () => { for (let i = 0; i < 10; i++) { await ex('type', { text: 'Y' }); await sleep(200); } });
  await step('36 reload from disk (file written outside the editor)', async () => {
    await ex('workbench.action.files.save');
    await sleep(500);
    fs.appendFileSync(uri.fsPath, '// disk81\n');
  }, 3000);
  await mark('PROBE DONE');
}

async function timer() {
  const a = vscode.window.activeTextEditor;
  await mark('PROBE timer-while-typing start');
  for (let i = 0; i < 50; i++) { await a.edit((b) => b.insert(a.selection.active, 'Z')); await sleep(200); }
  await mark('PROBE timer-while-typing end');
}

function activate(ctx) {
  ctx.subscriptions.push(vscode.commands.registerCommand('spike81prober.run', () => run(false)), vscode.commands.registerCommand('spike81prober.timer', timer));
  if (fs.existsSync(FLAG)) {
    fs.unlinkSync(FLAG);
    setTimeout(() => run(true).then(() => sleep(1000)).then(() => ex('workbench.action.closeWindow')), 3000);
  }
}
module.exports = { activate };

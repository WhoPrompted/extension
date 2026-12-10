import * as vscode from 'vscode';
import { register } from './attribution';
import { Store } from './store';

export function activate(context: vscode.ExtensionContext): void {
  const store = new Store();
  context.subscriptions.push(
    store,
    vscode.commands.registerCommand('whoprompted.hello', () => {
      vscode.window.showInformationMessage('WhoPrompted is active. Agent attribution is not built yet.');
    }),
  );
  register(store, context);
}

export function deactivate(): void {}

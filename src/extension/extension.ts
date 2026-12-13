import * as vscode from 'vscode';
import { register } from './attribution';
import { registerOnboarding } from './onboarding';
import { registerRewrites } from './rewrites';
import { registerOpenSession } from './session';
import { Store } from './store';

export function activate(context: vscode.ExtensionContext): void {
  const store = new Store();
  context.subscriptions.push(
    store,
    vscode.workspace.onDidChangeWorkspaceFolders(() => store.release()),
    vscode.workspace.onDidCloseTextDocument((d) => store.release(d)),
  );
  register(store, context);
  registerRewrites(store, context);
  registerOpenSession(store, context);
  registerOnboarding(context);
}

export function deactivate(): void {}

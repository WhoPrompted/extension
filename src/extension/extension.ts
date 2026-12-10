import * as vscode from 'vscode';
import { register } from './attribution';
import { registerOnboarding } from './onboarding';
import { registerOpenSession } from './session';
import { Store } from './store';

export function activate(context: vscode.ExtensionContext): void {
  const store = new Store();
  context.subscriptions.push(store);
  register(store, context);
  registerOpenSession(store, context);
  registerOnboarding(context);
}

export function deactivate(): void {}

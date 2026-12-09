import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('whoprompted.hello', () => {
      vscode.window.showInformationMessage('WhoPrompted is active. Agent attribution is not built yet.');
    }),
  );
}

export function deactivate(): void {}

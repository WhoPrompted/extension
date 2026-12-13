// Open a Claude Code session in a VS Code terminal (#11, ADR 0010). The ID comes from an untrusted record:
// it must be a UUID, it never reaches a shell (shellPath + shellArgs, no sendText), and no path is taken from a record.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { claudeDir, OPEN_COMMAND, UUID } from './agents/claude-code';
import { find } from './node';
import type { Store } from './store';

export { OPEN_COMMAND, UUID }; // defined in Claude Code's part, which cannot import this file (it imports vscode)

// Only checks that <config>/projects/*/<id>.jsonl exists; the transcript is never read.
function onThisMachine(id: string): boolean {
  const projects = join(claudeDir(), 'projects');
  try {
    return readdirSync(projects).some((d) => existsSync(join(projects, d, `${id}.jsonl`)));
  } catch {
    return false;
  }
}

async function fallback(message: string, id: string): Promise<void> {
  if ((await vscode.window.showWarningMessage(message, 'Copy session ID')) === 'Copy session ID') await vscode.env.clipboard.writeText(id);
}

export function registerOpenSession(store: Store, context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(OPEN_COMMAND, async (arg: unknown) => {
      if (typeof arg !== 'string' || !UUID.test(arg)) return;
      const id = arg.toLowerCase();
      if (process.platform === 'win32')
        // find() may return claude.cmd, which shellPath cannot run (ADR 0010, #7)
        return fallback('Opening a session from the hover is not supported on Windows yet.', id);
      if (!onThisMachine(id)) return fallback("This session was not found on this machine (recorded elsewhere, or removed by Claude Code's cleanup).", id);
      const claude = find('claude');
      if (!claude) return fallback('Claude Code is not installed (the claude command was not found).', id);
      const doc = vscode.window.activeTextEditor?.document;
      const cwd = doc && store.repoFor(doc.uri.fsPath)?.root;
      vscode.window.createTerminal({ name: 'Claude Code session', shellPath: claude, shellArgs: ['--resume', id], cwd }).show();
    }),
  );
}

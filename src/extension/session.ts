// Open a Claude Code session in a VS Code terminal (#11, ADR 0010). The ID comes from an untrusted record:
// it must be a UUID, it never reaches a shell (shellPath + shellArgs, no sendText), and no path is taken from a record.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import * as vscode from 'vscode';
import { find } from './node';
import type { Store } from './store';

export const OPEN_COMMAND = 'whoprompted.openSession';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only checks that <config>/projects/*/<id>.jsonl exists; the transcript is never read.
function onThisMachine(id: string): boolean {
  const env = process.env.CLAUDE_CONFIG_DIR;
  const projects = join(env && isAbsolute(env) ? env : join(homedir(), '.claude'), 'projects');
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
      if (process.platform === 'win32') // find() may return claude.cmd, which shellPath cannot run (ADR 0010, #7)
        return fallback('Opening a session from the hover is not supported on Windows yet.', id);
      if (!onThisMachine(id))
        return fallback('This session was not found on this machine (recorded elsewhere, or removed by Claude Code\'s cleanup).', id);
      const claude = find('claude');
      if (!claude) return fallback('Claude Code is not installed (the claude command was not found).', id);
      const doc = vscode.window.activeTextEditor?.document;
      const cwd = doc && store.repoFor(doc.uri.fsPath)?.root;
      vscode.window.createTerminal({ name: 'Claude Code session', shellPath: claude, shellArgs: ['--resume', id], cwd }).show();
    }),
  );
}

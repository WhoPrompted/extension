// Open an agent's session in a VS Code terminal (#11, #97, ADR 0010, 0035). The session ID and the agent's slug come from an untrusted record:
// both are checked again here on every click (the slug only selects an entry of the fixed agent list, the ID must match that agent's format),
// the agent starts with shellPath + shellArgs and no shell (never sendText, never a .cmd), and no path is taken from a record.
import * as vscode from 'vscode';
import { agentFor } from './agents';
import { OPEN_COMMAND, UUID } from './agents/claude-code';
import { launchOf } from './node';
import type { Store } from './store';

export { OPEN_COMMAND, UUID }; // defined in Claude Code's part, which cannot import this file (it imports vscode)

async function fallback(message: string, id: string): Promise<void> {
  if ((await vscode.window.showWarningMessage(message, 'Copy session ID')) === 'Copy session ID') await vscode.env.clipboard.writeText(id);
}

export function registerOpenSession(store: Store, context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    // `slug` is missing in a link made before 1.2: that means Claude Code.
    vscode.commands.registerCommand(OPEN_COMMAND, async (arg: unknown, slug: unknown = 'claude-code') => {
      const agent = typeof slug === 'string' ? agentFor(slug) : undefined;
      const r = agent?.resume;
      if (!agent || !r || typeof arg !== 'string' || !r.id.test(arg)) return;
      const id = r.lower ? arg.toLowerCase() : arg;
      const tool = await launchOf(agent.cli!, r.pkg);
      const found = await r.exists(id, tool);
      if (found === false) return fallback(`${agent.name} did not find this session in ${r.where()} on this machine (recorded elsewhere, moved, archived or removed). Nothing was opened.`, id);
      if (!tool) return fallback(`The ${agent.name} command (${agent.cli}) was not found, or cannot be started safely from the editor. Nothing was opened or installed.`, id);
      if (found === undefined) return fallback(`Could not check whether ${agent.name} has this session on this machine, so nothing was opened.`, id);
      const doc = vscode.window.activeTextEditor?.document;
      const cwd = doc && store.repoFor(doc.uri.fsPath)?.root;
      // isTransient: the editor does not start this terminal again after a reload or restart, so only a click starts an agent.
      vscode.window.createTerminal({ name: `${agent.name} session`, shellPath: tool.program, shellArgs: [...tool.args, ...r.args(id)], cwd, env: tool.env, isTransient: true }).show();
    }),
  );
}

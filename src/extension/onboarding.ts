// First-run onboarding (#4, ADR 0007): find agents, ask scope, preview every change, back up, write. Each agent's part supplies its own choices and plan (ADR 0017); Claude Code is the only complete one.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { lstat, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import * as vscode from 'vscode';
import { findRepo } from '../hooks/repo';
import {
  applyChanges,
  BACKUPS,
  HOOK_HOME,
  isGitConfig,
  findSpools,
  isWindows,
  type Item,
  planRemove,
  planRemoveRecorded,
  windowsManual,
  planRestore,
  planSharing,
  type Plan,
  readIndex,
  recordEditor,
  type Repo,
  repoInfo,
  type Scope,
  status,
  syncHook,
  syncLauncher,
  windowsPlan,
  outside,
} from './install';
import { AGENTS, supported } from './agents';
import { type EditorAgent, mergeAdds, readHook } from './setup';
import { find, findNode, MIN_NODE, type NodeInfo } from './node';
import { claim, hasOfferedFolder, hasSetupMarker, SETUP } from './offered';

const K = {
  offered: 'whoprompted.onboardingOffered',
  nodeMissing: 'whoprompted.nodeMissing',
  sharing: 'whoprompted.sharingOfferedRepos', // keyed by git common dir
};
const SCHEME = 'whoprompted-preview';
const NODE_URL = 'https://nodejs.org/en/download';
const tilde = (p: string) => p.replace(homedir(), '~');

// P0 agents (docs/product.md) are listed in ./agents. Only ones with a complete part can be selected; the rest are listed when detected (#6 adds them).
// Files and PATH only: no agent process is started.
export const detect = () =>
  AGENTS.filter((a) => (a.cli && find(a.cli, true)) || (a.dir && existsSync(isAbsolute(a.dir) ? a.dir : join(homedir(), a.dir))) || (a.ext && vscode.extensions.getExtension(a.ext)));

// ---- preview ----

const docs = new Map<string, string>();
let seq = 0;
const previewUri = (side: string, file: string) => vscode.Uri.from({ scheme: SCHEME, path: `/${++seq}/${side}/${basename(file)}` });

async function review(plan: Plan, message?: string): Promise<boolean> {
  for (const c of plan.changes) {
    const before = previewUri('before', c.file);
    const after = previewUri('after', c.file);
    docs.set(before.toString(), c.before ?? '');
    docs.set(after.toString(), c.after);
    const tag = (c.commit ? ' - you will commit this' : '') + (c.before === undefined ? ' - new file' : '');
    await vscode.commands.executeCommand('vscode.diff', before, after, `${c.label}${tag}`, { preview: false });
  }
  const files = plan.changes.map((c) => tilde(c.file)).join(', ');
  // Not modal: a modal would cover the diff tabs the user is meant to read. Dismissing resolves undefined = cancel;
  // a notification with buttons is not auto-closed, and if its toast hides it stays in the notification centre.
  const pick = await vscode.window.showInformationMessage(
    message ?? `WhoPrompted: apply ${plan.changes.length} change(s) shown in the diff tabs? (${files}). Existing files are backed up to ${tilde(BACKUPS)}/ first.`,
    'Apply',
    'Cancel',
  );
  return pick === 'Apply';
}

const openManual = async (sections: string[], title = 'manual steps') =>
  vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'markdown', content: `# WhoPrompted: ${title}\n\n${sections.join('\n\n')}\n` }));

// Preview, approval, write, report. Returns true if something was written.
async function execute(ctx: vscode.ExtensionContext, plan: Plan, install = true): Promise<void> {
  if (!plan.changes.length && !plan.manual.length) {
    vscode.window.showInformationMessage('WhoPrompted is already set up here. Nothing to change.');
    return;
  }
  if (plan.changes.length) {
    if (!(await review(plan))) {
      vscode.window.showInformationMessage('WhoPrompted: nothing was changed.');
      return;
    }
    try {
      if (install) {
        await syncHook(ctx.extension.extensionPath, ctx.extension.packageJSON.version);
        if (!existsSync(join(HOOK_HOME, 'hook.js'))) throw new Error(`${tilde(HOOK_HOME)}/hook.js is missing`);
        await recordEditor(ctx.extension.extensionPath).catch(() => {}); // Windows records here too: uninstall needs it to find the last editor (ADR 0011)
      }
    } catch (e: any) {
      vscode.window.showErrorMessage(`WhoPrompted: could not install the hook file, nothing was changed (${e?.message ?? e}).`);
      return;
    }
    const r = await applyChanges(plan.changes);
    if (r.done.length) {
      const bk = r.backups.length ? ` Backups of the previous files are in ${tilde(BACKUPS)}/.` : '';
      vscode.window.showInformationMessage(`WhoPrompted: ${r.done.length} change(s) applied.${bk}`);
    }
    if (r.failed.length) {
      vscode.window.showWarningMessage(`WhoPrompted: not changed: ${r.failed.map((f) => `${tilde(f.change.file)} (${f.error})`).join('; ')}`);
    }
  }
  if (plan.manual.length) await openManual(plan.manual);
}

// ---- onboarding ----

const pick = <T extends vscode.QuickPickItem>(items: T[], title: string) => vscode.window.showQuickPick(items, { title });

async function currentRepo(): Promise<Repo | undefined> {
  for (const f of vscode.workspace.workspaceFolders ?? []) {
    const r = f.uri.scheme === 'file' && findRepo(join(f.uri.fsPath, 'x'));
    if (r) return isWindows ? { root: r.root, commonDir: r.gitDir } : repoInfo(r.root); // no git process on Windows
  }
}

async function markSharingOffered(ctx: vscode.ExtensionContext, repo: Repo) {
  const list = ctx.globalState.get<string[]>(K.sharing, []);
  if (!list.includes(repo.commonDir)) await ctx.globalState.update(K.sharing, [...list, repo.commonDir]);
}

// `only`: the slugs a start-up notice named (#18). The picker is limited to them and the repository sharing question is skipped (that offer has its own path).
async function runOnboarding(ctx: vscode.ExtensionContext, node: NodeInfo, only?: string[]): Promise<void> {
  const repo = await currentRepo();
  const found = detect().filter((a) => !only || (a.slug && only.includes(a.slug)));
  if (!found.some((a) => a.setup)) {
    vscode.window.showInformationMessage(
      `WhoPrompted found no supported agent. Supported so far: ${supported()
        .map((a) => a.name)
        .join(', ')}.`,
    );
    return;
  }
  // Unsupported agents appear as headers: listed, never selectable.
  const items: (vscode.QuickPickItem & { agent?: EditorAgent })[] = found.map((a) =>
    a.setup
      ? { label: a.name, description: 'detected', picked: true, agent: a }
      : { label: `${a.name}: detected, ${a.slug ? 'macOS and Linux only for now' : 'not supported yet'}`, kind: vscode.QuickPickItemKind.Separator },
  );
  const agents = await vscode.window.showQuickPick(items, { title: 'WhoPrompted: set up capture for which agents?', canPickMany: true });
  if (!agents) return;

  const scopes = new Map<EditorAgent, Scope>();
  for (const { agent } of agents) {
    if (!agent?.setup) continue;
    const s = await pick(
      agent.setup.choices(repo).map((c) => ({ ...c, description: tilde(c.description) })),
      `${agent.name}: where should capture run?`,
    );
    if (!s) return;
    scopes.set(agent, s.scope);
  }

  let sharing = false;
  if (repo && !only) {
    const s = await pick(
      [
        { label: 'Yes, set up sharing', description: 'git commit hook for this clone + .gitignore and .gitattributes lines you will commit', value: true },
        { label: 'No', value: false },
      ],
      `Share captured records with commits in ${basename(repo.root)}?`,
    );
    if (!s) return;
    sharing = s.value;
    await markSharingOffered(ctx, repo); // it was offered; never offered again automatically
  }
  if (!scopes.size && !sharing) return;

  if (isWindows) {
    // Windows: what has no automatic setup there stays a manual step; Claude Code, Copilot, opencode and pi are written (no shell, no git).
    const plan = windowsPlan(node.path, join(HOOK_HOME, 'hook.js'), [...scopes].find(([a]) => !a.setup!.windows)?.[1], sharing ? repo : undefined);
    for (const [a, s] of scopes) {
      if (!a.setup!.windows) continue;
      const p = await a.setup!.plan(node.path, s, repo);
      plan.changes.push(...p.changes);
      plan.manual.push(...p.manual);
    }
    plan.changes = mergeAdds(plan.changes);
    await execute(ctx, plan);
    return;
  }
  const plans = await Promise.all([...[...scopes].map(([a, s]) => a.setup!.plan(node.path, s, repo)), sharing && repo ? planSharing(node.path, repo) : undefined]);
  const plan: Plan = { changes: [], manual: [] };
  // eslint-disable-next-line @typescript-eslint/no-unused-expressions -- comma expression, kept as written
  for (const p of plans) if (p) (plan.changes.push(...p.changes), plan.manual.push(...p.manual));
  plan.changes = mergeAdds(plan.changes);
  await execute(ctx, plan);
}

// AC10: a repository without sharing setup is offered it once.
async function offerSharing(ctx: vscode.ExtensionContext, node: NodeInfo): Promise<void> {
  const repo = await currentRepo();
  if (!repo || ctx.globalState.get<string[]>(K.sharing, []).includes(repo.commonDir)) return;
  const plan = isWindows ? undefined : await planSharing(node.path, repo);
  if (!plan?.changes.length) return;
  await markSharingOffered(ctx, repo);
  const a = await vscode.window.showInformationMessage(
    `WhoPrompted: share which agent wrote what with commits in ${basename(repo.root)}? Every change is shown before it is applied.`,
    'Review changes',
    'No',
  );
  if (a === 'Review changes') await execute(ctx, plan);
}

async function offerOnboarding(ctx: vscode.ExtensionContext, node: NodeInfo): Promise<void> {
  await claim(SETUP); // also the Node-returned re-offer: a later window is not a first run (ADR 0039)
  for (const a of detect()) if (a.setup && a.slug) await claim(a.slug); // the first-run offer covers what is found now (ADR 0030, decision 3)
  const a = await vscode.window.showInformationMessage('WhoPrompted can set up capture for your AI coding agents. Every change is shown and backed up before it is applied.', 'Set up', 'Not now');
  if (a === 'Set up') await runOnboarding(ctx, node);
}

// The user's own files first, then the repository's, which are read only through `readHook`'s symlink check.
async function hasHookIn(a: EditorAgent, repo?: Repo): Promise<boolean> {
  const own = a.setup!.files().length;
  for (const [i, f] of a.setup!.files(repo).entries()) if (a.setup!.hasHook(await readHook(f, i < own ? undefined : repo?.root).catch(() => undefined))) return true;
  return false;
}

// #18, ADR 0030: one notice for supported agents that are installed, not set up, and never offered on this machine. Claimed before it shows, so closing it counts.
async function offerNewAgents(ctx: vscode.ExtensionContext, node: NodeInfo): Promise<void> {
  const repo = await currentRepo();
  const fresh: EditorAgent[] = [];
  for (const a of detect()) {
    if (!a.setup || !a.slug) continue;
    const set = await hasHookIn(a, repo);
    const got = await claim(a.slug); // an agent already set up is claimed silently, so a later Remove stays quiet
    if (got && !set) fresh.push(a);
  }
  if (!fresh.length) return;
  const names = fresh.map((a) => a.name);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  const a = await vscode.window.showInformationMessage(
    `WhoPrompted can now capture edits from ${list}, found on this machine. Every change is shown and backed up before it is applied.`,
    'Set up',
    "Don't ask again",
  );
  if (a === 'Set up')
    await runOnboarding(
      ctx,
      node,
      fresh.map((x) => x.slug!),
    );
}

// ---- Node.js (AC2) ----

// An error, not a warning, and no way to hide it: without Node.js nothing is captured.
async function nodeMessage(): Promise<void> {
  const a = await vscode.window.showErrorMessage(`WhoPrompted needs Node.js ${MIN_NODE}+ to capture edits. Install it, then reload the window.`, 'Install Node.js');
  if (a === 'Install Node.js') vscode.env.openExternal(vscode.Uri.parse(NODE_URL));
}

// ---- Manage agent hooks (#13) ----

type Act = 'install' | 'remove' | 'restore' | 'wipe';
type ActItem = vscode.QuickPickItem & { act?: Act };

// The status view reads a Node path out of hook commands, some of them in repository files. It runs that path (`node --version`) only in a
// trusted workspace, and only if it is absolute and outside every workspace folder and repository, where a clone cannot have put a file.
export function mayRun(repo: Repo | undefined) {
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  const roots = [...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath), ...(repo ? [repo.root] : [])].map(real);
  // A folder has several spellings on macOS (letter case, Unicode form, `/System/Volumes/Data`, `/.vol/<device>/2/`) that text comparison
  // calls different. Device and inode are the same for all of them (ADR 0018). bigint: some inodes exceed 2^53.
  const id = (p: string) => {
    try {
      const s = statSync(p, { bigint: true });
      return `${s.dev}:${s.ino}`;
    } catch {
      return undefined;
    }
  };
  const rootIds = new Set(roots.map(id));
  return (node: string) => {
    if (!vscode.workspace.isTrusted || !isAbsolute(node)) return false;
    const n = real(node);
    for (let p = n; ; p = dirname(p)) {
      const i = id(p);
      if (i && rootIds.has(i)) return false;
      if (dirname(p) === p) break;
    }
    return roots.every((r) => outside(relative(r, n)));
  };
}

async function removeFlow(ctx: vscode.ExtensionContext, repo: Repo | undefined): Promise<void> {
  const found = (await status(repo, mayRun(repo))).filter((s) => s.state === 'installed' || s.state === 'broken' || (s.state === 'check by hand' && s.id.endsWith('-repo'))); // a repository entry with a Node path that is not checked (#150) can still be removed
  if (!found.length) {
    if (isWindows) return execute(ctx, await planRemove([], repo), false); // the manual steps; no hook was found to pick from
    return void vscode.window.showInformationMessage('WhoPrompted: nothing to remove here.');
  }
  const items = found.map((s) => ({ label: s.label, description: s.state, detail: s.detail, id: s.id, picked: true }));
  const chosen = await vscode.window.showQuickPick(items, { title: 'Remove which WhoPrompted hooks?', canPickMany: true });
  if (!chosen?.length) return;
  const plan = await planRemove(
    chosen.map((c) => c.id as Item),
    repo,
  );
  if (!plan.changes.length && !plan.manual.length) return void vscode.window.showInformationMessage('WhoPrompted: nothing to remove here.');
  await execute(ctx, plan, false);
}

async function restoreFlow(ctx: vscode.ExtensionContext): Promise<void> {
  const entries = (await readIndex()).reverse();
  if (!entries.length) return void vscode.window.showInformationMessage('WhoPrompted: there are no backups yet.');
  const items = entries.map((e) => ({
    label: new Date(e.time).toLocaleString(),
    description: e.original,
    detail: !e.backup
      ? 'WhoPrompted created this file: restoring deletes it.'
      : isGitConfig(e.original)
        ? 'Restores the whole git config. This also reverts any remotes, upstreams and other settings changed since this backup. To take out only the hook, use Remove.'
        : undefined,
    entry: e,
  }));
  const chosen = await vscode.window.showQuickPick(items, { title: 'Restore which backup? (newest first; a diff is shown before anything is written)' });
  if (!chosen) return;
  let change;
  try {
    change = await planRestore(chosen.entry);
  } catch (e: any) {
    // A deleted backup file, or a symlinked target.
    return void vscode.window.showWarningMessage(
      e?.code === 'ENOENT' ? `WhoPrompted: the backup file is gone (${e.path ?? chosen.entry.backup}), so it cannot be restored.` : `WhoPrompted: not restored. ${e?.message ?? e}`,
    );
  }
  if (!change) return void vscode.window.showInformationMessage('WhoPrompted: that file already matches the backup. Nothing to restore.');
  await execute(ctx, { changes: [change], manual: [] }, false);
}

// #115, ADR 0031: every recorded hook, the uncommitted records (spools) it can find, ~/.whoprompted and this editor's saved state. Never a committed file.
async function removeAllFlow(ctx: vscode.ExtensionContext, repo: Repo | undefined): Promise<void> {
  const [{ changes, skipped: skippedHooks }, { spools, skipped }] = await Promise.all([planRemoveRecorded(), findSpools(repo)]);
  // Not planRemove's output: its lead-in ("nothing was changed") describes a Remove, not this action, which does delete the loader files listed above.
  const manual = isWindows ? [`### Windows: delete these by hand\n\n${windowsManual()}`] : [];
  const skipList = [...skippedHooks.map((s) => `${s.file} (${s.why})`), ...skipped];
  const list = (items: string[]) => (items.length ? items.map((i) => `- \`${i}\``).join('\n') : '- none found');
  await openManual([
    `### Remove all data\n\nNothing is deleted until you confirm in the notification. This cannot be undone.\n\n**Will be deleted**\n\nHooks recorded in the backup index, in every clone (each is shown as a diff):\n\n${list(changes.map((c) => c.file))}\n\nUncommitted records (clones in the backup index, and the open repository, with their worktrees):\n\n${list(spools)}\n\nWhoPrompted's home folder, last: \`${HOOK_HOME}\`, with the hook copies, **all backups**, the editor list and the offered-agent notes.\n\nThis editor's saved state for WhoPrompted.` +
      (skipList.length ? `\n\n**Will be skipped (left in place, named again in the result)**\n\n${list(skipList)}` : ''),
    `**Warnings**\n\n- Backups are deleted too, so **Restore from a backup** can no longer undo any change WhoPrompted made.\n- Any other editor on this machine that still has WhoPrompted loses its hooks as well.`,
    `**Stays**\n\n- Committed \`.agent-trace/\` records, committed hook files (for example the committed Copilot hook file), and the committed \`.gitignore\` and \`.gitattributes\` lines.\n- Hooks you added by hand outside the recorded places.\n- Uncommitted records in clones WhoPrompted never set up sharing in (capture writes them in any repository an agent edits; they are not searched for).\n- Other editors' saved state for WhoPrompted.\n- Uncommitted \`.agent-trace/\` files in a working tree.`,
    ...manual,
  ]);
  const ok = await review(
    { changes, manual: [] },
    `WhoPrompted: remove ALL data as listed in the open document? Hooks (diffs shown), ${spools.length} uncommitted record folder(s) and ${tilde(HOOK_HOME)}/ are deleted, backups included, so Restore can no longer undo anything. Other editors with WhoPrompted lose their hooks too. Cannot be undone.`,
  );
  if (!ok) return void vscode.window.showInformationMessage('WhoPrompted: nothing was removed.');

  const removed: string[] = [];
  const skippedNow = [...skipList];
  const failed: string[] = [];
  const r = await applyChanges(changes);
  removed.push(...r.done.map((c) => c.file));
  failed.push(...r.failed.map((f) => `${f.change.file} (${f.error})`));
  const wipe = async (path: string) => {
    try {
      await rm(path, { recursive: true, force: true });
      removed.push(path);
    } catch (e: any) {
      failed.push(`${path} (${e?.message ?? e})`);
    }
  };
  for (const s of spools) await wipe(s);
  // Last, after the hooks: a hook left behind is already inert once hook.js is gone (ADR 0007 guard; a Windows exec-form entry shows a hook error instead, ADR 0032). `rm -r` on a symlink removes only the link, so a link is never "removed".
  const home = await lstat(HOOK_HOME).catch(() => undefined);
  if (home?.isSymbolicLink()) skippedNow.push(`${HOOK_HOME} (a symlink)`);
  else if (home) await wipe(HOOK_HOME);
  try {
    for (const k of Object.values(K)) await ctx.globalState.update(k, undefined);
    removed.push("this editor's saved state");
  } catch (e: any) {
    failed.push(`saved state (${e?.message ?? e})`);
  }
  // Names go in the document (it can be long); the notification stays short.
  const names = (items: string[]) => items.map((i) => `- \`${i}\``).join('\n');
  // If the document cannot open, the deletions already ran: the notification must still appear, and must not point at it.
  const opened = await openManual(
    [
      removed.length ? `**Removed**\n\n${names(removed)}` : '',
      skippedNow.length ? `**Skipped (left in place)**\n\n${names(skippedNow)}` : '',
      failed.length ? `**NOT removed (failed)**\n\n${names(failed)}` : '',
    ].filter(Boolean),
    'Remove all data: result',
  ).then(
    () => true,
    () => false,
  );
  const text = `WhoPrompted: removed ${removed.length} item(s)${skippedNow.length ? `, skipped ${skippedNow.length}` : ''}${failed.length ? `, ${failed.length} NOT removed` : ''}${opened ? ' (names in the open document)' : ''}. Uninstall the extension now, before reloading: a reload, or another editor with WhoPrompted starting, recreates ${tilde(HOOK_HOME)}/ and offers setup again.`;
  if (skippedNow.length || failed.length) vscode.window.showWarningMessage(text);
  else vscode.window.showInformationMessage(text);
}

async function manageHooks(ctx: vscode.ExtensionContext): Promise<void> {
  const repo = await currentRepo();
  const icon = { installed: '$(check)', 'not installed': '$(circle-slash)', broken: '$(warning)', 'check by hand': '$(question)' };
  const items: ActItem[] = [
    { label: 'Status', kind: vscode.QuickPickItemKind.Separator },
    ...(await status(repo, mayRun(repo))).map((s): ActItem => ({
      label: `${icon[s.state]} ${s.label}`,
      description: s.state,
      detail: s.state === 'broken' ? `${s.detail}. Select to set up again.` : s.detail || undefined,
      act: s.state === 'broken' ? 'install' : undefined,
    })),
    { label: 'Actions', kind: vscode.QuickPickItemKind.Separator },
    { label: 'Set up or repair...', act: 'install' },
    { label: 'Remove...', detail: 'The committed .gitignore and .gitattributes lines stay: they are shared with your team.', act: 'remove' },
    { label: 'Restore from a backup...', act: 'restore' },
    { label: 'Remove all data...', detail: 'Removes every hook WhoPrompted recorded, its backups, uncommitted records and saved state. Run it before uninstalling the extension.', act: 'wipe' },
  ];
  const a = await vscode.window.showQuickPick(items, {
    title: 'WhoPrompted: agent hooks',
    placeHolder: 'Uninstalling the extension removes these hooks at the next start of the last editor that has it; until then they keep running.',
  });
  if (a?.act === 'remove') return removeFlow(ctx, repo);
  if (a?.act === 'restore') return restoreFlow(ctx);
  if (a?.act === 'wipe') return removeAllFlow(ctx, repo);
  if (a?.act === 'install') {
    const node = await findNode();
    return node ? runOnboarding(ctx, node) : nodeMessage();
  }
}

async function hooksInstalled(repo?: Repo): Promise<boolean> {
  for (const a of supported()) if (await hasHookIn(a, repo)) return true;
  return false;
}

const lacksHook = async (repo?: Repo) => {
  for (const a of detect()) if (a.setup && a.slug && !(await hasHookIn(a, repo))) return true;
  return false;
};

// ADR 0039: the first-run offer is made once per machine. Agents already set up are claimed silently; with none left, nothing is shown
// and no marker is spent. Only the window that creates `.setup` shows the offer. Returns true when this load is done (the offer ran or could not be claimed).
async function firstRun(ctx: vscode.ExtensionContext, node: NodeInfo): Promise<boolean> {
  const repo = await currentRepo();
  let lacking = false;
  for (const a of detect()) {
    if (!a.setup || !a.slug) continue;
    if (await hasHookIn(a, repo)) await claim(a.slug);
    else lacking = true;
  }
  if (!lacking) return false;
  const won = await claim(SETUP);
  if (won === undefined) return true; // the home cannot be written: show nothing this load
  if (!won) return false; // another window made the offer: carry on to the notice
  await offerOnboarding(ctx, node);
  return true;
}

async function startup(ctx: vscode.ExtensionContext): Promise<void> {
  const g = ctx.globalState;
  const offeredAtStart = hasOfferedFolder();
  // Keep the stable hook copy current (ADR 0007, decision 1), on every OS: Windows hooks point at it too (ADR 0032).
  await syncHook(ctx.extension.extensionPath, ctx.extension.packageJSON.version).catch(() => {});
  await recordEditor(ctx.extension.extensionPath).catch(() => {}); // ADR 0011: lets the uninstall script find the last editor
  const node = await findNode();
  if (node) await syncLauncher(node.path).catch(() => {}); // Copilot's launcher follows the current Node.js, only if a setup made it
  if (!node) {
    await g.update(K.nodeMissing, true);
    void nodeMessage(); // an error on every window load, never hidden (AC12, #96)
    return;
  }
  ctx.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => void offerSharing(ctx, node)));
  const wasMissing = g.get<boolean>(K.nodeMissing, false);
  // Read before anything here can create ~/.whoprompted/offered (ADR 0039). The home folder is the machine's, unlike `globalState`, which belongs to the editor on the user's computer.
  const first = !offeredAtStart || (!!vscode.env.remoteName && !hasSetupMarker());
  if (wasMissing) {
    // AC2c: Node is back and hooks are already there: they resume on their own, no re-offer.
    const repo = await currentRepo();
    if (await hooksInstalled(repo)) await g.update(K.nodeMissing, false);
    else if (await lacksHook(repo)) {
      await g.update(K.nodeMissing, false);
      await offerOnboarding(ctx, node); // the onboarding flow itself asks about this repository's sharing
      return;
    } // else no supported agent is detected: nothing to offer, no .setup spent. The flag stays set, so the load where an agent appears offers (AC8, AC7)
  } else if (first) {
    if (await firstRun(ctx, node)) return;
  } else if (!hasSetupMarker() && hasOfferedFolder()) await claim(SETUP); // a local 1.1 machine: already offered, written silently
  await offerNewAgents(ctx, node).catch(() => {}); // a failure here must not hide the sharing offer
  await offerSharing(ctx, node);
}

export function registerOnboarding(ctx: vscode.ExtensionContext): void {
  const provider: vscode.TextDocumentContentProvider = { provideTextDocumentContent: (uri) => docs.get(uri.toString()) ?? '' };
  ctx.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, provider),
    vscode.commands.registerCommand('whoprompted.manageHooks', () => manageHooks(ctx)),
  );
  // Off the activation path; a failure here must not break hover.
  startup(ctx).catch(() => {});
}

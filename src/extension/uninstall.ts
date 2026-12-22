// `vscode:uninstall` script (ADR 0011). VS Code runs it with plain Node at the editor's next start after the uninstall and kills it after 5 s.
// No vscode import, no UI, no shell. It trusts only files the backup index lists (local files WhoPrompted wrote itself).
import { readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { applyChanges, EDITORS, HOOK_HOME, planRemoveRecorded } from './install';

const real = (p: string) => realpath(p).catch(() => p);
const holdsWhoPrompted = (folder: string) =>
  readdir(folder).then(
    (names) => names.some((n) => /\.whoprompted-\d/i.test(n)),
    () => false,
  );

async function main(): Promise<void> {
  // This script lives in <editor extensions folder>/<publisher>.whoprompted-<version>/dist/, which still exists: skip our own folder.
  // Compared by real path on both sides: the extensions folder can be reached through a symlink.
  const own = await real(dirname(dirname(dirname(__filename))));
  let recorded: unknown;
  try {
    recorded = JSON.parse(await readFile(EDITORS, 'utf8'));
  } catch {
    return; // missing or corrupt: we cannot tell whether another editor still needs the hooks, so remove nothing
  }
  if (!Array.isArray(recorded)) return;
  const names = recorded.filter((f): f is string => typeof f === 'string');
  const others = (await Promise.all(names.map(async (f) => ((await real(f)) === own ? undefined : f)))).filter((f): f is string => !!f);
  const still = (await Promise.all(others.map(async (f) => ((await holdsWhoPrompted(f)) ? f : undefined)))).filter((f): f is string => !!f);
  await writeFile(EDITORS, JSON.stringify(still, null, 2) + '\n', { mode: 0o600 }).catch(() => {});
  if (still.length) return; // last editor out does the clean-up

  // First, so that if the clock runs out every entry left behind (also hand-added ones) is already inert (ADR 0007 guard; a Windows exec-form entry shows a hook error until it is removed, ADR 0032).
  await Promise.all(['hook.js', 'version', 'package.json', 'plugin.cjs', 'copilot.sh', 'copilot.node'].map((f) => rm(`${HOOK_HOME}/${f}`, { force: true })));

  await applyChanges((await planRemoveRecorded(false)).changes); // backs up each file first; one failure does not stop the rest
}

setTimeout(() => process.exit(0), 4500).unref(); // stay under VS Code's 5 s kill
main().catch(() => {});

// `vscode:uninstall` script (ADR 0011). VS Code runs it with plain Node at the editor's next start after the uninstall and kills it after 5 s.
// No vscode import, no UI, no shell. It trusts only files the backup index lists (local files WhoPrompted wrote itself).
import { readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { applyChanges, behindSymlink, type Change, EDITORS, HOOK_HOME, kindOf, readIndex, removeChange } from './install';

const real = (p: string) => realpath(p).catch(() => p);
const holdsWhoPrompted = (folder: string) =>
  readdir(folder).then(
    (names) => names.some((n) => /\.whoprompted-\d/i.test(n)),
    () => false,
  );

async function main(): Promise<void> {
  if (process.platform === 'win32') return; // onboarding records nothing there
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

  // First, so that if the clock runs out every entry left behind (also hand-added ones) is already inert (ADR 0007 guard).
  await Promise.all(['hook.js', 'version', 'package.json'].map((f) => rm(`${HOOK_HOME}/${f}`, { force: true })));

  const files = [...new Set((await readIndex()).map((e) => e.original))];
  const changes = await Promise.all(
    files.map(async (file): Promise<Change | undefined> => {
      const kind = kindOf(file);
      // A symlinked file or any symlinked folder above it (a clone could swap in one) is skipped.
      if (!kind || (await behindSymlink(file))) return;
      return removeChange(file, kind).catch(() => undefined);
    }),
  );
  await applyChanges(changes.filter((c): c is Change => !!c)); // backs up each file first; one failure does not stop the rest
}

setTimeout(() => process.exit(0), 4500).unref(); // stay under VS Code's 5 s kill
main().catch(() => {});

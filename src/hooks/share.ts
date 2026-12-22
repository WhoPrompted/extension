// Share stage (ADR 0003, 0004): run from the clone's git pre-commit hook. Turns spool records whose file is staged
// into one new write-once .agent-trace/<time>-<rand>.jsonl pack and stages it. Runs git, so it lives outside capture's 50 ms.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { find } from '../extension/node';
import { agentOf, hookAgent } from './agents';
import { safePath } from './repo';
import { META_KEY, PACK_DIR, type Pending } from './spool';

// Windows resolves a bare program name from the current folder (the repo root in a hook) before PATH (#36), so there git
// is run only by an absolute path found in absolute PATH entries. No git found: share does nothing.
export const gitPath = (win = process.platform === 'win32') => (win ? find('git') : 'git');
let GIT = 'git';
const git = (args: string[], env?: NodeJS.ProcessEnv) => spawnSync(GIT, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: Infinity, env: { ...process.env, ...env } });

function toRecord(p: Pending, path: string) {
  const tool = agentOf(p);
  const m = hookAgent(tool)?.model?.(p) ?? {}; // only the agent's own part finds its model; none means unknown, never another agent's
  return {
    version: '0.1', // the v1 schema wants major.minor; the spec's own "0.1.0" examples fail it
    id: p.id,
    timestamp: p.timestamp,
    tool: { name: tool, version: m.version ?? 'unknown' },
    files: [
      {
        path,
        conversations: [{ contributor: { type: 'ai', ...(m.model_id ? { model_id: m.model_id } : {}) }, ranges: p.ranges }],
      },
    ],
    metadata: { [META_KEY]: { session_id: p.session_id, ...(p.line_hashes ? { line_hashes: p.line_hashes } : {}) } },
  };
}

export function share(): void {
  const bin = gitPath();
  if (!bin) return;
  GIT = bin;
  const top = git(['rev-parse', '--show-toplevel', '--absolute-git-dir']);
  if (top.status !== 0) return;
  const [root, gitDir] = top.stdout.trim().split('\n');
  // A committed `.agent-trace` link could lead outside the repository, on Windows to a network share. Git refuses a path behind a link, so nothing could be shared: keep every record.
  if (lstatSync(join(root, PACK_DIR), { throwIfNoEntry: false })?.isSymbolicLink()) return;
  const spool = join(realpathSync(gitDir), 'whoprompted');
  const pending = join(spool, 'pending');
  const inflight = join(spool, 'inflight');

  // The commit's files, read once and only when first needed. --no-renames: a rename shows as D plus A, whatever the user's
  // diff.renames says. Status A, M and T are staged; D is gone from the commit. A failed call gives null, and the callers
  // then leave everything as it is for a later run (an empty list would look like "nothing is staged").
  let list: { staged: Set<string>; gone: Set<string> } | null | undefined;
  const files = () => {
    if (list === undefined) {
      const r = git(['diff', '--cached', '--no-renames', '--name-status', '-z']);
      if (r.status !== 0) list = null;
      else {
        list = { staged: new Set(), gone: new Set() };
        const out = r.stdout.split('\0');
        for (let i = 0; i + 1 < out.length; i += 2) {
          if (out[i] === 'D') list.gone.add(out[i + 1]);
          else if ('AMT'.includes(out[i])) list.staged.add(out[i + 1]);
        }
      }
    }
    return list;
  };

  // Records in an earlier pack are deleted only once a commit holds that pack. If the pack is neither committed
  // nor staged (aborted commit, reset, clean), the records go back to the spool.
  if (existsSync(inflight)) {
    for (const name of readdirSync(inflight)) {
      const rel = `${PACK_DIR}/${name}.jsonl`;
      const dir = join(inflight, name);
      if (git(['cat-file', '-e', `HEAD:${rel}`]).status === 0) {
        // `git commit <path>` and a scratch GIT_INDEX_FILE run this hook against another index: the pack reached the commit
        // but not the real index, and the next plain commit would delete it (#46, #69). Always stage it into the real index
        // (never told apart by file name). Git holds that index's lock during `commit <path>` and `-a`, so the add fails
        // there and the records stay until a later run; a stale or busy lock does the same.
        const real = { GIT_INDEX_FILE: join(gitDir, 'index') };
        const missing = !git(['ls-files', '--cached', '--', rel], real).stdout.trim() && existsSync(join(root, rel));
        if (missing && git(['update-index', '--add', '--', rel], real).status !== 0) continue;
        rmSync(dir, { recursive: true, force: true });
      } else {
        if (git(['ls-files', '--cached', '--', rel]).stdout.trim()) {
          // Staged, its commit is still to come: keep it, unless it names a file that is no longer staged under that name
          // (aborted commit, then a rename). Then unstage it and pack its records again under the current name. If reading
          // the pack or the commit's files fails, everything stays for a later run.
          const body = git(['cat-file', '-p', `:${rel}`]);
          if (body.status !== 0) continue;
          let paths: string[];
          try {
            paths = body.stdout
              .split('\n')
              .filter(Boolean)
              .flatMap((l) => JSON.parse(l).files.map((f: { path: string }) => f.path));
          } catch {
            continue;
          }
          const now = files();
          if (!now || paths.every((f) => now.staged.has(f))) continue;
          // If this fails the pack stays staged and goes into this commit under its older name.
          if (git(['update-index', '--force-remove', '--', rel]).status !== 0) continue;
        }
        mkdirSync(pending, { recursive: true });
        for (const f of readdirSync(dir)) renameSync(join(dir, f), join(pending, f));
        rmSync(dir, { recursive: true, force: true });
        rmSync(join(root, rel), { force: true });
      }
    }
  }

  if (!existsSync(pending)) return;
  let renames: Map<string, string> | undefined;
  // New name of a file git reports as renamed in this commit, if it is gone under its old name. -M and -l1000 override the
  // user's diff.renames and diff.renameLimit; only R counts, never a copy.
  const renamed = (old: string) => {
    if (!renames) {
      renames = new Map();
      const out = git(['diff', '--cached', '--name-status', '-z', '-M', '-l1000', '--diff-filter=R']).stdout.split('\0');
      for (let i = 0; i + 2 < out.length; i += 3) renames.set(out[i + 1], out[i + 2]);
    }
    const to = renames.get(old);
    if (!to) return;
    // A case-insensitive disk finds the new file under the old name, so that test is skipped for a case-only rename.
    if (to.toLowerCase() !== old.toLowerCase()) {
      try {
        // A path through a linked folder leads outside the repository: it counts as gone, and is never looked at.
        const at = join(root, old);
        if (safePath(at, [root]) && lstatSync(at).isFile()) return; // the old name exists again: its records stay with it
      } catch {
        // not on disk
      }
    }
    return to;
  };
  const mine: { name: string; rec: Pending; path: string }[] = [];
  for (const name of readdirSync(pending)) {
    if (!name.endsWith('.json') || name.startsWith('.')) continue;
    try {
      const rec: Pending = JSON.parse(readFileSync(join(pending, name), 'utf8'));
      const f = files();
      if (!f) return; // the commit's files are unknown: share nothing, keep every record
      const { staged, gone } = f;
      const path = staged.has(rec.file) ? rec.file : gone.has(rec.file) ? renamed(rec.file) : undefined;
      if (path) mine.push({ name, rec, path });
    } catch {
      // malformed record: leave it alone
    }
  }
  if (!mine.length) return;

  const pack = new Date().toISOString().replace(/[-:]|\.\d+/g, '') + '-' + randomBytes(4).toString('hex');
  const rel = `${PACK_DIR}/${pack}.jsonl`;
  mkdirSync(join(root, PACK_DIR), { recursive: true });
  writeFileSync(join(root, rel), mine.map((m) => JSON.stringify(toRecord(m.rec, m.path))).join('\n') + '\n', { flag: 'wx' });
  // update-index stages this one path as is: unlike `add`, it ignores both the gitignore on the folder (on purpose, keeps it
  // out of git status) and the sparse definition, which may leave the folder out (#50).
  if (git(['update-index', '--add', '--', rel]).status !== 0) return rmSync(join(root, rel), { force: true });
  mkdirSync(join(inflight, pack), { recursive: true });
  for (const m of mine) {
    try {
      renameSync(join(pending, m.name), join(inflight, pack, m.name));
    } catch {
      // another share run took it first; the duplicate is harmless (readers drop duplicate ids)
    }
  }
}

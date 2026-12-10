import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HOME, SANDBOX } from './setup';

let n = 0;
/** A fresh empty folder inside the sandbox. */
export const tmp = (name = 'd') => {
  const d = mkdtempSync(join(SANDBOX, `${name}-${++n}-`));
  return d;
};

export const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Like git(), but returns '' when git exits non-zero (for example `config --get` of a key that is not set). */
export const tryGit = (cwd: string, ...args: string[]) => {
  try {
    return git(cwd, ...args);
  } catch {
    return '';
  }
};

/** A real git repository with one commit. */
export function repo(files: Record<string, string> = { 'README.md': 'hello\n' }) {
  const root = tmp('repo');
  git(root, 'init', '-q', '-b', 'main');
  for (const [f, text] of Object.entries(files)) put(join(root, f), text);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  return root;
}

export function put(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Run a node script with the sandbox environment (inherits HOME etc. from setup.ts), optional stdin. */
export function node(script: string, args: string[], opts: { cwd?: string; input?: string; env?: NodeJS.ProcessEnv; bin?: string } = {}) {
  return spawnSync(opts.bin ?? process.execPath, [script, ...args], {
    cwd: opts.cwd,
    input: opts.input,
    encoding: 'utf8',
    env: { ...process.env, ...opts.env },
    timeout: 30_000,
  });
}

/** A Claude Code PostToolUse event for an Edit or Write, in the shape the hook receives (verified against Claude Code, Step 0 of #2). */
export function event(o: {
  tool: 'Edit' | 'Write';
  file: string;
  patch?: { newStart: number; lines: string[] }[];
  create?: boolean;
  content?: string;
  toolUseId?: string;
  session?: string;
  transcript?: string;
  agent?: string;
}) {
  return {
    hook_event_name: 'PostToolUse',
    tool_name: o.tool,
    tool_use_id: o.toolUseId ?? 'toolu_01',
    session_id: o.session ?? '11111111-2222-3333-4444-555555555555',
    transcript_path: o.transcript ?? '',
    ...(o.agent ? { agent_id: o.agent } : {}),
    tool_input: { file_path: o.file, ...(o.content !== undefined ? { content: o.content } : {}) },
    tool_response: {
      filePath: o.file,
      ...(o.create ? { type: 'create', structuredPatch: [] } : { structuredPatch: (o.patch ?? []).map((h) => ({ ...h })) }),
      ...(o.create && o.content !== undefined ? { content: o.content } : {}),
    },
  };
}

/** Empty the sandbox home folder (~/.claude, ~/.whoprompted, ...) so tests do not leak into each other. */
export function resetHome() {
  for (const n of readdirSync(HOME)) rmSync(join(HOME, n), { recursive: true, force: true });
}

/** Run `fn` with a `git` on PATH that reports version 2.43.0 for `--version` and delegates everything else to the real git (selects the pre-2.54 pre-commit script form). */
export async function withOldGit<T>(fn: () => Promise<T>): Promise<T> {
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const dir = tmp('oldgit');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "git version 2.43.0"; exit 0; fi\nexec "${real}" "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${dir}:${saved}`;
  try {
    return await fn();
  } finally {
    process.env.PATH = saved;
  }
}

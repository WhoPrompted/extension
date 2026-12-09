// Capture stage: one spool file per Claude Code edit. No subprocess, no await; reads the edited file once (ADR 0005).
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import type { Pending, Range } from './spool';

interface Hunk {
  newStart: number;
  lines: string[];
}

const hash = (lines: string[]) =>
  'sha256:' + createHash('sha256').update(lines.map((l) => l.replace(/\r$/, '')).join('\n')).digest('hex');

// Nearest enclosing repo: returns its root and git dir. `.git` is a file in worktrees and submodules.
function findRepo(file: string): { root: string; gitDir: string } | undefined {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    try {
      const dot = join(dir, '.git');
      if (statSync(dot).isDirectory()) return { root: dir, gitDir: dot };
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'));
      if (m) return { root: dir, gitDir: resolve(dir, m[1].trim()) };
    } catch {
      // no .git here, keep climbing
    }
    if (dirname(dir) === dir) return undefined;
  }
}

// Line numbers Claude Code wrote, as in the file right after the edit. Text comes from the file, not the patch:
// structuredPatch turns leading tabs into spaces, so hashing it would never match the real lines.
function ranges(tool: string, input: any, res: any): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  if (tool === 'Write' && res.type === 'create') {
    // structuredPatch is empty for a create (Step 0, 2026-12-09): the whole file is the edit.
    const lines = String(res.content ?? input.content ?? '').split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    if (lines.length) out.push({ start: 1, end: lines.length });
  } else {
    for (const hunk of (res.structuredPatch ?? []) as Hunk[]) {
      let n = hunk.newStart;
      let cur: (typeof out)[number] | undefined;
      for (const line of hunk.lines) {
        if (line[0] === ' ') n++;
        else if (line[0] === '+') {
          if (cur && cur.end === n - 1) cur.end = n;
          else out.push((cur = { start: n, end: n }));
          n++;
        }
        // '-' lines do not exist in the new file; '\' is "no newline at end of file"
      }
    }
  }
  return out;
}

// Hash the file's real lines. If the file can't be read or no longer has those lines (a parallel edit moved them),
// content_hash is left out: no hash is better than one that can never verify. The range itself is still recorded.
function withHashes(file: string, r: { start: number; end: number }[]): Range[] {
  let lines: string[] | undefined;
  try {
    lines = readFileSync(file, 'utf8').split('\n');
  } catch {
    // unreadable: hashes omitted
  }
  return r.map(({ start, end }) => ({
    start_line: start,
    end_line: end,
    ...(lines && end <= lines.length ? { content_hash: hash(lines.slice(start - 1, end)) } : {}),
  }));
}

export function capture(ev: any): void {
  if (ev?.hook_event_name !== 'PostToolUse' || (ev.tool_name !== 'Edit' && ev.tool_name !== 'Write')) return;
  const res = ev.tool_response;
  const file: unknown = res?.filePath ?? ev.tool_input?.file_path;
  if (typeof file !== 'string' || !res || typeof res !== 'object') return;
  const repo = findRepo(file);
  if (!repo) return; // outside any repository: out of scope
  const r = withHashes(file, ranges(ev.tool_name, ev.tool_input ?? {}, res));
  if (!r.length) return; // delete-only edit, no-op, or empty patch: nothing to attribute
  const rec: Pending = {
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    session_id: String(ev.session_id ?? ''),
    tool_use_id: String(ev.tool_use_id ?? ''),
    transcript_path: String(ev.transcript_path ?? ''),
    ...(ev.agent_id ? { agent_id: String(ev.agent_id) } : {}),
    file: relative(repo.root, file).split('\\').join('/'),
    ranges: r,
  };
  // realpath so share (which asks git for the git dir) finds the same folder through symlinks like /tmp.
  const dir = join(realpathSync(repo.gitDir), 'whoprompted', 'pending');
  mkdirSync(dir, { recursive: true });
  const name = rec.tool_use_id.replace(/[^\w-]/g, '_') || rec.id;
  const tmp = join(dir, `.${name}.${process.pid}.${rec.id.slice(0, 8)}.tmp`);
  writeFileSync(tmp, JSON.stringify(rec));
  renameSync(tmp, join(dir, `${name}.json`)); // atomic: an interrupted write never leaves a partial record
}

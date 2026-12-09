// Capture stage: one spool file per Claude Code edit. No subprocess, never reads the edited file, no await.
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

// Lines Claude Code wrote, numbered as in the file right after the edit.
function ranges(tool: string, input: any, res: any): Range[] {
  const out: { start: number; end: number; lines: string[] }[] = [];
  if (tool === 'Write' && res.type === 'create') {
    // structuredPatch is empty for a create (Step 0, 2026-12-09): the whole file is the edit.
    const lines = String(input.content ?? '').split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    if (lines.length) out.push({ start: 1, end: lines.length, lines });
  } else {
    for (const hunk of (res.structuredPatch ?? []) as Hunk[]) {
      let n = hunk.newStart;
      let cur: (typeof out)[number] | undefined;
      for (const line of hunk.lines) {
        if (line[0] === ' ') n++;
        else if (line[0] === '+') {
          if (cur && cur.end === n - 1) (cur.end = n), cur.lines.push(line.slice(1));
          else out.push((cur = { start: n, end: n, lines: [line.slice(1)] }));
          n++;
        }
        // '-' lines do not exist in the new file; '\' is "no newline at end of file"
      }
    }
  }
  return out.map((r) => ({ start_line: r.start, end_line: r.end, content_hash: hash(r.lines) }));
}

export function capture(ev: any): void {
  if (ev?.hook_event_name !== 'PostToolUse' || (ev.tool_name !== 'Edit' && ev.tool_name !== 'Write')) return;
  const res = ev.tool_response;
  const file: unknown = res?.filePath ?? ev.tool_input?.file_path;
  if (typeof file !== 'string' || !res || typeof res !== 'object') return;
  const repo = findRepo(file);
  if (!repo) return; // outside any repository: out of scope
  const r = ranges(ev.tool_name, ev.tool_input ?? {}, res);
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

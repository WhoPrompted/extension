// Capture stage: one spool file per Claude Code edit. No subprocess, no await; reads the edited file once (ADR 0005, 0013).
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { findRepo } from './repo';
import { hash, lineHash, type Pending, type Range } from './spool';

interface Hunk {
  newStart: number;
  lines: string[];
}

interface Span {
  start: number;
  end: number;
  text: string[]; // the agent's own lines for the range (patch '+' lines, or the Write content)
}

// Line numbers and text Claude Code wrote, numbered as in the file right after the edit. The patch turns leading
// tabs into spaces, which line hashes ignore but content_hash does not, so the file stays the source for content_hash.
function ranges(tool: string, input: any, res: any): Span[] {
  const out: Span[] = [];
  if (tool === 'Write' && res.type === 'create') {
    // structuredPatch is empty for a create (Step 0, 2026-12-09): the whole file is the edit.
    const lines = String(res.content ?? input.content ?? '').split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    if (lines.length) out.push({ start: 1, end: lines.length, text: lines });
  } else {
    for (const hunk of (res.structuredPatch ?? []) as Hunk[]) {
      let n = hunk.newStart;
      let cur: (typeof out)[number] | undefined;
      for (const line of hunk.lines) {
        if (line[0] === ' ') n++;
        else if (line[0] === '+') {
          if (cur && cur.end === n - 1) cur.end = n;
          else out.push((cur = { start: n, end: n, text: [] }));
          cur.text.push(line.slice(1));
          n++;
        }
        // '-' lines do not exist in the new file; '\' is "no newline at end of file"
      }
    }
  }
  return out;
}

// ~20 bytes per hash: 20,000 lines is ~400 KB, well under the store's 1,000,000-byte pack line cap (a longer pack line is skipped whole).
// Above it the record is written without line_hashes and falls back to ADR 0006's whole-range check.
export const MAX_HASHED_LINES = 20_000;

// line_hashes come from the agent's own lines, so a line a formatter or a second editor moved before this ran still
// matches wherever it now sits, and a line rewritten beyond whitespace matches nothing (ADR 0013). content_hash is
// the exact hash of the file's lines, written only when they still equal the agent's lines ignoring whitespace;
// if the file can't be read or has shifted, it is left out: no hash is better than one that can never verify.
function withHashes(file: string, spans: Span[]): { ranges: Range[]; lineHashes?: string[][] } {
  let lines: string[] | undefined;
  try {
    lines = readFileSync(file, 'utf8').split('\n');
  } catch {
    // unreadable: content_hash omitted
  }
  // Compare whitespace-stripped text, not SHA hashes: lineHash equality without hashing every line above the cap (AC8).
  const key = (l: string) => l.replace(/\s+/g, '');
  const same = (s: Span) => {
    const mine = lines?.slice(s.start - 1, s.end);
    return !!mine && mine.length === s.text.length && mine.every((l, j) => key(l) === key(s.text[j]));
  };
  return {
    ranges: spans.map((s) => ({
      start_line: s.start,
      end_line: s.end,
      ...(same(s) ? { content_hash: hash(lines!.slice(s.start - 1, s.end)) } : {}),
    })),
    ...(spans.reduce((n, s) => n + s.text.length, 0) <= MAX_HASHED_LINES ? { lineHashes: spans.map((s) => s.text.map(lineHash)) } : {}),
  };
}

export function capture(ev: any): void {
  if (ev?.hook_event_name !== 'PostToolUse' || (ev.tool_name !== 'Edit' && ev.tool_name !== 'Write')) return;
  const res = ev.tool_response;
  const file: unknown = res?.filePath ?? ev.tool_input?.file_path;
  if (typeof file !== 'string' || !res || typeof res !== 'object') return;
  const repo = findRepo(file);
  if (!repo) return; // outside any repository: out of scope
  const { ranges: r, lineHashes } = withHashes(file, ranges(ev.tool_name, ev.tool_input ?? {}, res));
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
    ...(lineHashes ? { line_hashes: lineHashes } : {}),
  };
  // realpath so share (which asks git for the git dir) finds the same folder through symlinks like /tmp.
  const dir = join(realpathSync(repo.gitDir), 'whoprompted', 'pending');
  mkdirSync(dir, { recursive: true });
  const name = rec.tool_use_id.replace(/[^\w-]/g, '_') || rec.id;
  const tmp = join(dir, `.${name}.${process.pid}.${rec.id.slice(0, 8)}.tmp`);
  writeFileSync(tmp, JSON.stringify(rec));
  renameSync(tmp, join(dir, `${name}.json`)); // atomic: an interrupted write never leaves a partial record
}

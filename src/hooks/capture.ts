// Capture stage: one spool file per agent edit. No subprocess, no await; reads the edited file once (ADR 0005, 0013).
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { CLAUDE, type Draft, hookAgent, type Span } from './agents';
import { findRepo, isRegular } from './repo';
import { hash, lineHash, type Pending, type Range } from './spool';

// ~20 bytes per hash: 20,000 lines is ~400 KB, well under the store's 1,000,000-byte pack line cap (a longer pack line is skipped whole).
// Above it the record is written without line_hashes and falls back to ADR 0006's whole-range check.
export const MAX_HASHED_LINES = 20_000;

// One spool record carries at most this many bytes of ranges plus line hashes (ADR 0038). A wider edit becomes several records.
// The reader drops any line of 1,000,000 characters or more (MAX_LINE in store.ts), so MAX_LINE must stay above this plus
// the envelope (path, ids, model). One range (at most MAX_HASHED_LINES hashed lines, about 380 KB) always fits.
export const MAX_RECORD_BYTES = 500_000;

// Cut the ranges, in order, into chunks whose measured ranges + line hashes stay within the budget. A range is never split.
function chunks(ranges: Range[], lineHashes?: string[][]): { ranges: Range[]; lineHashes?: string[][] }[] {
  const out: { ranges: Range[]; lineHashes?: string[][] }[] = [];
  let cur: { ranges: Range[]; lineHashes?: string[][] } | undefined;
  let bytes = 0;
  ranges.forEach((range, i) => {
    const size = JSON.stringify(range).length + 1 + (lineHashes ? JSON.stringify(lineHashes[i]).length + 1 : 0);
    if (!cur || (bytes + size > MAX_RECORD_BYTES && cur.ranges.length)) {
      cur = { ranges: [], ...(lineHashes ? { lineHashes: [] } : {}) };
      out.push(cur);
      bytes = 0;
    }
    cur.ranges.push(range);
    cur.lineHashes?.push(lineHashes![i]);
    bytes += size;
  });
  return out;
}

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
  // Exact equality is tried first: most lines are unchanged, and the regex strip is the cost above the cap (#70).
  const key = (l: string) => l.replace(/\s+/g, '');
  const same = (s: Span) => {
    const mine = lines?.slice(s.start - 1, s.end);
    return !!mine && mine.length === s.text.length && mine.every((l, j) => l === s.text[j] || key(l) === key(s.text[j]));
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

// `slug` is the agent the hook command names; none means Claude Code (ADR 0017). An agent with no part reads nothing.
export function capture(ev: any, slug = CLAUDE): void {
  const read = hookAgent(slug)?.read(ev);
  const drafts = read ? [read].flat() : [];
  drafts.forEach((draft, i) => write(slug, draft, drafts.length > 1 ? i : undefined));
}

// `n` is the draft's index when one event gave several: it keeps their spool files apart.
function write(slug: string, draft: Draft, n?: number): void {
  const repo = findRepo(draft.file);
  if (!repo) return; // outside any repository: out of scope
  if (existsSync(draft.file) && !isRegular(draft.file)) return; // a FIFO or device would hang or exhaust the read (#119)
  const { ranges: r, lineHashes } = withHashes(draft.file, draft.spans);
  if (!r.length) return; // delete-only edit, no-op, or empty patch: nothing to attribute
  // realpath so share (which asks git for the git dir) finds the same folder through symlinks like /tmp.
  const dir = join(realpathSync(repo.gitDir), 'whoprompted', 'pending');
  mkdirSync(dir, { recursive: true });
  const base = (draft.key && n !== undefined ? `${draft.key}-${n}` : draft.key).replace(/[^\w-]/g, '_');
  const timestamp = new Date().toISOString(); // every chunk shares it, so a model lookup by tool_use_id finds each one
  chunks(r, lineHashes).forEach((c, k) => {
    const rec: Pending = {
      id: randomUUID(),
      timestamp,
      ...(slug !== CLAUDE ? { tool: { name: slug } } : {}), // every agent names itself (ADR 0015); only Claude Code's records omit it
      session_id: draft.session_id,
      ...draft.local,
      file: relative(repo.root, draft.file).split('\\').join('/'),
      ranges: c.ranges,
      ...(c.lineHashes ? { line_hashes: c.lineHashes } : {}),
    };
    // The first chunk keeps today's name; the rest add -c<k> (ADR 0038).
    const name = (k && base ? `${base}-c${k}` : base) || rec.id;
    const tmp = join(dir, `.${name}.${process.pid}.${rec.id.slice(0, 8)}.tmp`);
    writeFileSync(tmp, JSON.stringify(rec));
    renameSync(tmp, join(dir, `${name}.json`)); // atomic: an interrupted write never leaves a partial record
  });
}

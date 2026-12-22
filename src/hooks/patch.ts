// A patch tool's edit placed in the file as it is after the edit (ADR 0017, 0027, 0029): shared by Codex CLI and Copilot.
// Moved unchanged from codex.ts; `patchSpans` is the body of Codex's `read` without the event handling.
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { Span } from './agents';
import { isRegular, safePath, tooBig } from './repo';

// A patch has no new-file line numbers. Each hunk is found in the file as it is after the edit, by its context and added lines
// (whitespace ignored, as line hashes are); a hunk not found is written at line 1, and gets a content_hash only if the file's lines there equal the added lines (ADR 0008).
// shortcut: the search is capped at this many line comparisons per patch, beyond that every hunk is unplaced; raise it if real patches hit it.
const MAX_COMPARES = 2_000_000;
const strip = (l: string) => l.replace(/\s+/g, '');

interface Hunk {
  seq: string[]; // the hunk's lines as they are after the edit: context and added
  added: [number, string][]; // [index in seq, text]
  eof: boolean;
}
interface Op {
  path: string;
  hunks: Hunk[];
  whole: boolean; // an added file: every line is the agent's
}

function parse(patch: string): Op[] {
  const ops: Op[] = [];
  let op: Op | undefined;
  let hunk: Hunk | undefined;
  for (const line of patch.split('\n')) {
    const l = line.replace(/\r$/, '');
    let m: RegExpExecArray | null;
    if ((m = /^\*\*\* (Add|Update) File: (.+)$/.exec(l))) {
      ops.push((op = { path: m[2], hunks: [], whole: m[1] === 'Add' }));
      hunk = op.whole ? (op.hunks[0] = { seq: [], added: [], eof: false }) : undefined;
    } else if (l.startsWith('*** Delete File: '))
      op = hunk = undefined; // a deleted file has no lines
    else if (op && !op.whole && (m = /^\*\*\* Move to: (.+)$/.exec(l)))
      op.path = m[1]; // the file's path after the edit
    else if (l.startsWith('*** End Patch')) op = hunk = undefined;
    else if (!op || l.startsWith('*** Begin Patch') || l.startsWith('*** Environment ID:')) continue;
    else if (l.startsWith('*** End of File')) {
      if (hunk) hunk.eof = true;
    } else if (l.startsWith('@@')) {
      if (!op.whole) op.hunks.push((hunk = { seq: [], added: [], eof: false }));
    } else if (!op.whole && !hunk)
      op.hunks.push((hunk = { seq: [], added: [], eof: false })); // hunk lines with no `@@` header
    else if (hunk && (l[0] === '+' || l[0] === ' ' || l === '')) {
      if (l[0] === '+') hunk.added.push([hunk.seq.length, l.slice(1)]);
      if (l[0] !== '-') hunk.seq.push(l.slice(1));
    }
    // '-' lines are not in the new file
  }
  return ops;
}

// Every file the patch adds or changes with the added lines found in it. A relative path resolves against `cwd`.
// The path is model-supplied: one that fails `safePath` for `roots` is skipped, before any filesystem call (#119); one over 4 MB is skipped too (#123).
export function patchSpans(patch: string, cwd: string, roots: string[]): { file: string; spans: Span[] }[] {
  let budget = MAX_COMPARES;
  const out: { file: string; spans: Span[] }[] = [];
  for (const op of parse(patch)) {
    const file = isAbsolute(op.path) ? op.path : resolve(cwd, op.path);
    if (!safePath(file, roots) || tooBig(file)) continue; // too big: the whole op, or it would still be written with its spans at line 1
    let lines: string[] | undefined;
    if (!op.whole && isRegular(file))
      try {
        lines = readFileSync(file, 'utf8').split('\n').map(strip);
      } catch {
        // unreadable: every hunk is unplaced
      }
    const spans: Span[] = [];
    let from = 0; // hunks come in file order
    for (const h of op.hunks) {
      let at = op.whole ? 0 : -1;
      if (lines && h.seq.length && !op.whole) {
        const want = h.seq.map(strip);
        const last = lines.length - want.length;
        for (let i = h.eof ? last : from; h.eof ? i >= 0 : i <= last; h.eof ? i-- : i++) {
          budget -= want.length;
          if (budget < 0) break;
          if (want.every((w, j) => lines![i + j] === w)) {
            at = i;
            break;
          }
        }
      }
      if (at >= 0) from = at + h.seq.length;
      let cur: Span | undefined;
      let unplaced = 0;
      for (const [idx, text] of h.added) {
        const n = at >= 0 ? at + idx + 1 : 1 + unplaced++; // unplaced: line 1.., which gets a content_hash only if the file's first lines equal them
        if (cur && cur.end === n - 1) {
          cur.end = n;
          cur.text.push(text);
        } else spans.push((cur = { start: n, end: n, text: [text] }));
      }
    }
    if (spans.length) out.push({ file, spans });
  }
  return out;
}

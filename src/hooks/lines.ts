// Changed lines from a before/after comparison (ADR 0028), for agents whose edit event gives no line numbers. No agent knowledge: any part calls it.
import type { Span } from './agents';

// A file's lines for comparison: \r removed, and no empty last entry for a final newline.
export function toLines(text: string): string[] {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// Work bound (ADR 0021 style): the exact comparison runs only while both middles fit this many cells (about 4 MB).
// shortcut: above it, lines are compared as a set (a moved or repeated line is not credited); raise it if real edits hit it.
const MAX_CELLS = 1_000_000;
const strip = (l: string) => l.replace(/\s+/g, '');

// The after-file spans an edit added or changed. `before` undefined means the file did not exist: every line is credited.
// A line equal before and after at the same place is never credited.
export function changedSpans(before: string[] | undefined, after: string[]): Span[] {
  let head = 0;
  let tail = 0;
  if (before) {
    while (head < before.length && head < after.length && before[head] === after[head]) head++;
    while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  }
  const mid = after.slice(head, after.length - tail);
  const old = before ? before.slice(head, before.length - tail) : [];
  const kept = new Array<boolean>(mid.length).fill(false); // mid[i] is a line the edit left alone
  const w = old.length + 1;
  if (mid.length * old.length <= MAX_CELLS) {
    const len = new Uint32Array((mid.length + 1) * w); // longest common subsequence of mid[i..] and old[j..]
    for (let i = mid.length - 1; i >= 0; i--)
      for (let j = old.length - 1; j >= 0; j--) len[i * w + j] = mid[i] === old[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    for (let i = 0, j = 0; i < mid.length && j < old.length;) {
      if (mid[i] === old[j]) {
        kept[i++] = true;
        j++;
      } else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) i++;
      else j++;
    }
  } else {
    const seen = new Set(old.map(strip));
    mid.forEach((l, i) => (kept[i] = seen.has(strip(l))));
  }
  const spans: Span[] = [];
  mid.forEach((text, i) => {
    if (kept[i]) return;
    const n = head + i + 1;
    const last = spans[spans.length - 1];
    if (last && last.end === n - 1) {
      last.end = n;
      last.text.push(text);
    } else spans.push({ start: n, end: n, text: [text] });
  });
  return spans;
}

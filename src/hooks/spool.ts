import { createHash } from 'node:crypto';
// Shared by capture, share and the extension: the pending-record shape, the spool location and the range hash.
export interface Range {
  start_line: number;
  end_line: number;
  content_hash?: string; // omitted when the edited file could not be read
}

// Local spool record: the fields every agent has. An agent's own local-only fields (Claude Code's tool_use_id,
// transcript_path, agent_id) are typed in its part and are never copied to a pack (ADR 0017).
export interface Pending {
  id: string;
  timestamp: string;
  session_id: string;
  tool?: { name: string }; // the agent that wrote it (ADR 0015); capture writes it for every agent but claude-code, absent means claude-code
  file: string; // relative to the repository root, forward slashes
  ranges: Range[];
  line_hashes?: string[][]; // per range, one lineHash per line (ADR 0008); omitted when the file could not be read
}

export const PACK_DIR = '.agent-trace';
export const META_KEY = 'io.github.whoprompted';

// content_hash of a range: its lines joined by \n, trailing \r removed (ADR 0003). Capture writes it, the extension verifies it.
export const hash = (lines: string[]) =>
  'sha256:' +
  createHash('sha256')
    .update(lines.map((l) => l.replace(/\r$/, '')).join('\n'))
    .digest('hex');

// Per-line hash (ADR 0008): all whitespace removed, so re-indenting keeps a match. Capture writes it, the extension matches by it.
export const lineHash = (line: string) => createHash('sha256').update(line.replace(/\s+/g, '')).digest('hex').slice(0, 16);

// A weak line (blank or punctuation only, such as "}") is too common to match on its own (ADR 0008).
export const isStrong = (line: string) => /[\p{L}\p{N}]/u.test(line);

// A short line (at most SHORT_MAX letters or digits; blank and punctuation-only lines too) is too common to match on its own (ADR 0022).
export const SHORT_MAX = 12;
// A loop, not a regex over the whole line: it runs for every buffer line and stops at the 13th letter or digit (about 4 ms against 15 ms at 50,000 lines).
export const isShort = (line: string) => {
  let n = 0;
  for (let i = 0; i < line.length && n <= SHORT_MAX; i++) {
    const c = line.codePointAt(i)!;
    if (c > 0xffff) i++;
    if (c < 128 ? (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) : /[\p{L}\p{N}]/u.test(String.fromCodePoint(c))) n++;
  }
  return n <= SHORT_MAX;
};

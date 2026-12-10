import { createHash } from 'node:crypto';
// Shared by capture, share and the extension: the pending-record shape, the spool location and the range hash.
export interface Range {
  start_line: number;
  end_line: number;
  content_hash?: string; // omitted when the edited file could not be read
}

// Local spool record. tool_use_id, transcript_path and agent_id are local-only: share strips them.
export interface Pending {
  id: string;
  timestamp: string;
  session_id: string;
  tool_use_id: string;
  transcript_path: string;
  agent_id?: string;
  file: string; // relative to the repository root, forward slashes
  ranges: Range[];
}

export const PACK_DIR = '.agent-trace';
export const META_KEY = 'io.github.whoprompted';

// content_hash of a range: its lines joined by \n, trailing \r removed (ADR 0003). Capture writes it, the extension verifies it.
export const hash = (lines: string[]) =>
  'sha256:' + createHash('sha256').update(lines.map((l) => l.replace(/\r$/, '')).join('\n')).digest('hex');

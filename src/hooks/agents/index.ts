// Hook-side registry (ADR 0017): slug -> the agent's part. Imports only from src/hooks/; no part imports `vscode`.
import type { Pending } from '../spool';
import { claudeCode } from './claude-code';
import { codex } from './codex';
import { copilot } from './copilot';
import { opencode } from './opencode';
import { pi } from './pi';

export interface Span {
  start: number;
  end: number;
  text: string[]; // the agent's own lines for the range
}

// What a part reads out of one edit event. The shared writer in capture.ts does the rest.
export interface Draft {
  file: string; // absolute path of the edited file
  spans: Span[];
  session_id: string;
  key: string; // names the spool file (made filename-safe by capture); empty falls back to the record id
  local?: Record<string, unknown>; // the agent's own local-only fields, stored in the spool record and never copied to a pack
}

export interface Found {
  model_id?: string; // `<provider>/<model>`
  version?: string;
}

export interface HookAgent {
  read(ev: any): Draft | Draft[] | undefined; // several drafts when one event edits several files: one spool record each
  // Only the agent's own part may find its model and version (share and the hover, never capture). No `model`: both stay unknown.
  // `background`: the extension's hover must not wait for a read, so it may return {} and have the answer on a later call (ADR 0026).
  model?(p: Pending, background?: boolean): Found;
  transcript?(p: Pending): string | undefined; // the file `model` reads, so the store can drop what no local record names
  valid?(p: Pending): boolean; // whether a local record has the fields `model` reads, so the store keeps no record the lookup would choke on
}

export const CLAUDE = 'claude-code';
const TOOL_SLUG = /^[a-z0-9][a-z0-9-]{0,31}$/; // a local record's tool.name (ADR 0015)
const AGENTS = new Map<string, HookAgent>([
  [CLAUDE, claudeCode],
  ['codex', codex],
  ['copilot', copilot],
  ['opencode', opencode],
  ['pi', pi],
]);

export const hookAgent = (slug: string) => AGENTS.get(slug); // a Map: a slug like "constructor" must not find an inherited member

// ADR 0015: no `tool` means Claude Code; a present but malformed one is `unknown`, never Claude Code. `p` is untrusted.
export const agentOf = (p: any): string => (p?.tool === undefined ? CLAUDE : typeof p.tool?.name === 'string' && TOOL_SLUG.test(p.tool.name) ? p.tool.name : 'unknown');

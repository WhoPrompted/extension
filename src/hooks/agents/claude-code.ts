// Claude Code's hook part (ADR 0017): reads its PostToolUse `Edit|Write` event, and finds a record's model in the session transcript (ADR 0004).
import type { Pending } from '../spool';
import { resolveTurn, resolveTurnLater, transcriptPath } from '../transcript';
import type { Draft, HookAgent, Span } from './index';

interface Hunk {
  newStart: number;
  lines: string[];
}

// Claude Code's local-only fields: share never copies them to a pack.
export interface ClaudePending extends Pending {
  tool_use_id: string;
  transcript_path: string;
  agent_id?: string;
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

function read(ev: any): Draft | undefined {
  if (ev?.hook_event_name !== 'PostToolUse' || (ev.tool_name !== 'Edit' && ev.tool_name !== 'Write')) return;
  const res = ev.tool_response;
  const file: unknown = res?.filePath ?? ev.tool_input?.file_path;
  if (typeof file !== 'string' || !res || typeof res !== 'object') return;
  return {
    file,
    spans: ranges(ev.tool_name, ev.tool_input ?? {}, res),
    session_id: String(ev.session_id ?? ''),
    key: String(ev.tool_use_id ?? ''),
    local: {
      tool_use_id: String(ev.tool_use_id ?? ''),
      transcript_path: String(ev.transcript_path ?? ''),
      ...(ev.agent_id ? { agent_id: String(ev.agent_id) } : {}),
    },
  };
}

// A local record is read from disk: check the string fields the lookup uses. The store checks at load, model() again when it runs.
const valid = (p: Pending) => [(p as ClaudePending).transcript_path, (p as ClaudePending).tool_use_id, (p as ClaudePending).agent_id ?? ''].every((v) => typeof v === 'string');

function model(p: Pending, background?: boolean) {
  if (!valid(p)) return {};
  const c = p as ClaudePending;
  const t = background ? resolveTurnLater(c) : resolveTurn(c);
  return t.model && !t.model.startsWith('<') ? { model_id: `anthropic/${t.model}`, ...(t.version ? { version: t.version } : {}) } : {}; // "<synthetic>" is not a real model
}

export const claudeCode: HookAgent = { read, model, valid, transcript: (p) => (valid(p) ? transcriptPath(p as ClaudePending) : undefined) };

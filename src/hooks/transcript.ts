// Model lookup for a spool record (ADR 0004), shared by the share step and the extension's hover.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ClaudePending } from './agents/claude-code';

export type Turn = { model?: string; version?: string };
// Keyed by path and mtime: share is a short-lived process, the extension is not and transcripts grow during a session.
const transcripts = new Map<string, { mtime: number; turns: Map<string, Turn> }>();

// tool_use id -> the assistant entry that issued it. Only assistant entries: other entry types echo the same ids without a model.
function turns(path: string): Map<string, Turn> {
  let mtime = -1;
  try {
    mtime = statSync(path).mtimeMs;
  } catch {
    // transcript gone: every edit in it stays "unknown"
  }
  const hit = transcripts.get(path);
  if (hit && hit.mtime === mtime) return hit.turns;
  const m = new Map<string, Turn>();
  transcripts.set(path, { mtime, turns: m });
  try {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.includes('"tool_use"')) continue;
      try {
        const e = JSON.parse(line);
        if (e.type !== 'assistant' || !Array.isArray(e.message?.content)) continue;
        for (const b of e.message.content) if (b?.type === 'tool_use') m.set(b.id, { model: e.message.model, version: e.version });
      } catch {
        // skip a malformed or half-written line
      }
    }
  } catch {
    // transcript unreadable: every edit in it stays "unknown"
  }
  return m;
}

export function resolveTurn(p: ClaudePending): Turn {
  const base = p.transcript_path.replace(/\.jsonl$/, '');
  const path = p.agent_id ? join(base, 'subagents', `agent-${p.agent_id}.jsonl`) : p.transcript_path;
  return (p.tool_use_id && p.transcript_path && turns(path).get(p.tool_use_id)) || {};
}

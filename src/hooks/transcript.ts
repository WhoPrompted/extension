// Model lookup for a spool record (ADR 0004): synchronous for the share step, in the background for the extension's hover (ADR 0026).
import { readFileSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { ClaudePending } from './agents/claude-code';

export type Turn = { model?: string; version?: string };
// Share's synchronous lookup (a short-lived process), keyed by path and mtime. The extension uses resolveTurnLater below.
const transcripts = new Map<string, { mtime: number; turns: Map<string, Turn> }>();

// One transcript line into tool_use id -> the assistant entry that issued it. Only assistant entries: other entry types echo the same ids without a model.
function addTurns(line: string, m: Map<string, Turn>) {
  if (!line.includes('"tool_use"')) return;
  try {
    const e = JSON.parse(line);
    if (e.type !== 'assistant' || !Array.isArray(e.message?.content)) return;
    for (const b of e.message.content) if (b?.type === 'tool_use') m.set(b.id, { model: e.message.model, version: e.version });
  } catch {
    // skip a malformed or half-written line
  }
}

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
    for (const line of readFileSync(path, 'utf8').split('\n')) addTurns(line, m);
  } catch {
    // transcript unreadable: every edit in it stays "unknown"
  }
  return m;
}

const pathOf = (p: ClaudePending) => (p.agent_id ? join(p.transcript_path.replace(/\.jsonl$/, ''), 'subagents', `agent-${p.agent_id}.jsonl`) : p.transcript_path);
export { pathOf as transcriptPath };

export function resolveTurn(p: ClaudePending): Turn {
  return (p.tool_use_id && p.transcript_path && turns(pathOf(p)).get(p.tool_use_id)) || {};
}

// The extension's hover (ADR 0026): never reads on the caller's turn. One map per transcript that only grows (old turns never change),
// filled by a background read from the last complete line; a miss returns {} and starts that read, the next hover finds the model.
interface Live {
  ino: number;
  offset: number; // bytes up to the last complete line read
  tail: Buffer; // bytes read after it: a partial line, kept so a huge line is not read twice
  turns: Map<string, Turn>;
  reading?: Promise<void>;
}
const live = new Map<string, Live>();
const SLICE = 2 * 1024 * 1024; // a few MB per task keeps each under the 100 ms budget
const tick = () => new Promise<void>((r) => setImmediate(r));

async function readMore(path: string, t: Live) {
  const fh = await open(path, 'r');
  try {
    const st = await fh.stat();
    if (st.ino !== t.ino || st.size < t.offset + t.tail.length) {
      // replaced or shrunk: start again
      Object.assign(t, { ino: st.ino, offset: 0, tail: Buffer.alloc(0) });
      t.turns.clear();
    }
    // The size is read again after each slice, so lines appended during the read are not left for the next one.
    for (let pos = t.offset + t.tail.length, size = st.size; pos < size; size = (await fh.stat()).size) {
      const buf = Buffer.alloc(Math.min(SLICE, size - pos));
      const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
      if (!bytesRead) break;
      pos += bytesRead;
      const data = Buffer.concat([t.tail, buf.subarray(0, bytesRead)]);
      const nl = data.lastIndexOf(10);
      if (nl < 0) t.tail = data;
      else {
        for (const line of data.subarray(0, nl).toString('utf8').split('\n')) addTurns(line, t.turns);
        t.offset += nl + 1;
        t.tail = Buffer.from(data.subarray(nl + 1));
      }
      await tick();
    }
  } finally {
    await fh.close();
  }
}

export function resolveTurnLater(p: ClaudePending): Turn {
  if (!p.tool_use_id || !p.transcript_path) return {};
  const path = pathOf(p);
  let t = live.get(path);
  if (!t) live.set(path, (t = { ino: -1, offset: 0, tail: Buffer.alloc(0), turns: new Map() }));
  const hit = t.turns.get(p.tool_use_id);
  if (hit) return hit;
  const mine = t;
  t.reading ??= readMore(path, t)
    .catch(() => {}) // transcript gone or unreadable: stays "unknown"
    .finally(() => (mine.reading = undefined));
  return {};
}

// A repository's spool names the transcripts it needs; the rest are dropped (ADR 0026). `owner` is the repository.
const wanted = new Map<object, Set<string>>();
export function keepTranscripts(owner: object, paths: Set<string>) {
  if (paths.size) wanted.set(owner, paths);
  else wanted.delete(owner);
  for (const k of live.keys()) if (![...wanted.values()].some((s) => s.has(k))) live.delete(k);
}

// GitHub Copilot's hook part (ADR 0017, 0029): reads its `postToolUse` event for agent mode and the CLI. No before snapshot: the event carries the edit.
// Everything about the event's shape beyond Windows observations is built defensively (#92, owner decision 2026-12-13): an edit whose shape is not
// recognised credits nothing, never the wrong author. The model is not in the event: it is read from the tail of Copilot's session log (ADR 0029).
import { closeSync, openSync, readFileSync, readSync, fstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { changedSpans, toLines } from '../lines';
import { patchSpans } from '../patch';
import { isRegular, projectRoots, safePath, tooBig } from '../repo';
import type { Pending } from '../spool';
import type { Draft, HookAgent, Span } from './index';

export interface CopilotPending extends Pending {
  model: string; // as Copilot's session log gave it for this call; empty when it could not be found at capture
  call?: string; // the tool call ID, local only (never in a pack): the start event is often not in the log yet at capture, so `model` looks again later (#113)
}

// Assumption (AC1): an absolute COPILOT_HOME moves Copilot's folder, else ~/.copilot. One place: the editor part uses it too.
export function copilotHome(): string {
  const env = process.env.COPILOT_HOME;
  return env && isAbsolute(env) ? env : join(homedir(), '.copilot');
}

const TAIL = 2 * 1024 * 1024; // ADR 0029: the start event is written just before the hook runs, so it is in the last 2 MB
const SESSION = /^[A-Za-z0-9-]{1,128}$/;
const MODEL = /^[A-Za-z0-9._:-]{1,64}$/;

// The model of one tool call: the last `tool.execution_start` for `callId` in the session log's tail. '' on any miss (shown as "model unknown").
export function modelOf(sessionId: string, callId: string): string {
  if (!SESSION.test(sessionId) || !callId || callId.length > 256 || /["\\\n]/.test(callId)) return '';
  let fd: number | undefined;
  try {
    fd = openSync(join(copilotHome(), 'session-state', sessionId, 'events.jsonl'), 'r');
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - TAIL);
    const buf = Buffer.alloc(size - start);
    let got = 0;
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, start + got);
      if (!n) break;
      got += n;
    }
    const lines = buf.toString('utf8', 0, got).split('\n');
    if (start > 0) lines.shift(); // the first line is cut
    let found = '';
    for (const line of lines) {
      if (!line.includes(callId)) continue; // only lines naming the call are parsed
      try {
        const ev = JSON.parse(line);
        const d = ev?.data ?? ev; // assumption: fields under `data`, or at the top level
        if (ev?.type !== 'tool.execution_start' || d?.toolCallId !== callId) continue;
        const m = d.model ?? ev.model;
        if (typeof m === 'string' && MODEL.test(m)) found = m;
      } catch {
        // a line that does not parse is skipped
      }
    }
    return found;
  } catch {
    return '';
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const str = (o: any, keys: string[]): string | undefined => {
  for (const k of keys) if (typeof o?.[k] === 'string') return o[k];
};
const PATH = ['path', 'filePath', 'file_path', 'file', 'filename'];
const OLD = ['old_str', 'oldString', 'old_string', 'oldStr', 'old_text', 'oldText'];
const NEW = ['new_str', 'newString', 'new_string', 'newStr', 'new_text', 'newText'];
const FULL = ['file_text', 'fileText', 'content', 'contents', 'text', 'file_content'];

// Where the new text sits in the file after the edit; the first place its lines (whitespace ignored) are found. -1: not found.
const flat = (l: string) => l.replace(/\s+/g, '');
function find(file: string[], text: string[]): number {
  if (!text.length) return -1;
  const want = text.map(flat);
  const have = file.map(flat);
  for (let i = 0; i + want.length <= have.length; i++) if (want.every((w, j) => have[i + j] === w)) return i;
  return -1;
}

function after(file: string): string[] | undefined {
  if (!isRegular(file)) return undefined;
  try {
    return toLines(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

// One string-replace: `changedSpans(old, new)` offset to where the new text is found; not found credits nothing.
function replaceSpans(file: string, oldText: string, newText: string): Span[] {
  const fresh = toLines(newText);
  const spans = changedSpans(oldText ? toLines(oldText) : undefined, fresh);
  const lines = after(file);
  const at = lines ? find(lines, fresh) : -1;
  return at >= 0 ? spans.map((s) => ({ ...s, start: s.start + at, end: s.end + at })) : []; // not found: nothing is credited, never a guessed place
}

function drafts(name: string, args: any, cwd: string, session: string, key: string): Draft[] {
  const out: Draft[] = [];
  const roots = projectRoots(cwd);
  // model-supplied path: checked before any read (#119); then not over 4 MB (#123), `safePath` first so a path outside the project is never stat'ed
  const ok = (p: string) => {
    const f = isAbsolute(p) ? p : resolve(cwd, p);
    return safePath(f, roots) && !tooBig(f);
  };
  const add = (path: string | undefined, spans: Span[]) => {
    if (path && spans.length) out.push({ file: isAbsolute(path) ? path : resolve(cwd, path), spans, session_id: session, key });
  };
  const patch = typeof args === 'string' ? args : str(args, ['input', 'patch', 'command', 'diff']);
  if (patch !== undefined && /^\*\*\* Begin Patch/m.test(patch)) {
    for (const p of patchSpans(patch, cwd, roots)) out.push({ file: p.file, spans: p.spans, session_id: session, key });
    return out;
  }
  if (Array.isArray(args?.replacements)) {
    for (const r of args.replacements) {
      const o = str(r, OLD) ?? '';
      const n = str(r, NEW);
      const p = str(r, PATH);
      if (n !== undefined && p && ok(p)) add(p, replaceSpans(isAbsolute(p) ? p : resolve(cwd, p), o, n));
    }
    return out;
  }
  const path = str(args, PATH);
  if (!path || !/edit|replace|create|write|patch|insert/i.test(name) || !ok(path)) return out; // not an edit tool, or a path outside the project
  const file = isAbsolute(path) ? path : resolve(cwd, path);
  const newText = str(args, NEW);
  const oldText = str(args, OLD);
  if (newText !== undefined && oldText !== undefined) add(path, replaceSpans(file, oldText, newText));
  else if (newText === undefined && oldText === undefined) {
    const full = str(args, FULL);
    if (full !== undefined) add(path, changedSpans(undefined, toLines(full))); // a created file: every line
  }
  // any other shape: nothing is credited
  return out;
}

// `toolArgs` is a JSON string in Copilot's documented hook payload and an object elsewhere; a string that is not JSON may be the patch itself.
const argsOf = (raw: unknown): unknown => {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

// Reads either event casing (assumption, AC1); both name the same call, and the spool key is that call's ID, so a second payload overwrites, never adds.
function read(ev: any): Draft[] | undefined {
  if (!ev || typeof ev !== 'object') return;
  const name = ev.toolName ?? ev.tool_name;
  const raw = ev.toolArgs ?? ev.tool_input ?? ev.toolInput ?? ev.arguments;
  const cwd = ev.cwd;
  // Copilot's documented result: `toolResult.resultType` is success, failure or denied. Only a success is credited; no result type (an older or other payload) is read as before.
  const result = ev.toolResult?.resultType ?? ev.tool_result?.resultType;
  if (typeof result === 'string' && result !== 'success') return;
  if (typeof name !== 'string' || typeof cwd !== 'string') return;
  const session = String(ev.sessionId ?? ev.session_id ?? '');
  const key = String(ev.toolCallId ?? ev.tool_use_id ?? ev.toolUseId ?? '');
  const found = drafts(name, argsOf(raw), cwd, session, key);
  if (!found.length) return;
  const model = modelOf(session, key); // once per event, not per file
  for (const d of found) d.local = { model, call: key };
  return found;
}

const valid = (p: Pending) => typeof (p as CopilotPending).model === 'string';

// The hover's answers for records captured without a model: found ones kept, a miss retried at most every RETRY ms.
const later = new Map<string, { model: string; at: number }>();
const RETRY = 5000;

function lookup(p: CopilotPending, background: boolean): string {
  if (p.model) return p.model;
  if (typeof p.call !== 'string' || !p.call) return ''; // an older record: stays unknown
  if (!background) return modelOf(p.session_id, p.call); // share: a short-lived process, a bounded read is fine
  const key = `${p.session_id}/${p.call}`;
  const hit = later.get(key);
  if (hit?.model) return hit.model;
  if (!hit || Date.now() - hit.at >= RETRY) {
    const entry = { model: '', at: Date.now() };
    later.set(key, entry);
    setImmediate(() => (entry.model = modelOf(p.session_id, p.call!))); // off the hover's path (ADR 0026); the answer is there on a later call
  }
  return '';
}

// Copilot gives a name only: no version. The model comes from the record or, when capture could not see it yet, from a later look at the log; never guessed.
function model(p: Pending, background = false) {
  const m = valid(p) ? lookup(p as CopilotPending, background) : '';
  return m ? { model_id: `copilot/${m}` } : {};
}

export const copilot: HookAgent = { read, model, valid };

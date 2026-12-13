// Plugin bundle entry (ADR 0028): dist/plugin.cjs, copied to ~/.whoprompted/plugin.cjs and loaded inside opencode 2.x (`setup`) or pi 1.x (`pi`) by the small loader file
// onboarding writes. It runs in opencode's process, so every handler is synchronous, bounded, catches everything, returns nothing and never touches the event.
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { capture } from './capture';
import { toLines } from './lines';
import { findRepo, safePath } from './repo';

export const id = 'whoprompted';

// Not snapshotted above these: the edit is then not recorded (a missing record, never a wrong one).
const MAX_BYTES = 4_000_000;
const MAX_CALLS = 64; // snapshots waiting for their `after`; the oldest is dropped
const MAX_SESSIONS = 256;

// One counter for the whole opencode process (#107): a user and a repository loader both import this bundle, and opencode may call `setup` once per project.
// A transport added later (pi, #90) holds its snapshots through this same budget, not a map of its own.
// Charged at 2 bytes per character of held text (V8's worst-case string width), so what waits is bounded by about 32 MB; the rest of a 64 MB ceiling is left for overhead and the file compared after an edit.
export const MAX_HELD_BYTES = 32 * 1024 * 1024;
export const charge = (text: string) => 2 * text.length;

export interface Held {
  bytes: number;
  drop: () => void; // removes the entry from its owner's map; the budget releases the bytes itself
}
export const budget = {
  used: 0,
  held: new Set<Held>(), // insertion order is age: the oldest waiting edit, from any instance, is evicted first
  // Count `h`, evicting the oldest waiting entries until it fits. False (nothing evicted) when it alone is over the cap.
  take(h: Held): boolean {
    if (h.bytes > MAX_HELD_BYTES) return false;
    for (const o of [...this.held]) {
      if (this.used + h.bytes <= MAX_HELD_BYTES) break;
      o.drop();
      this.release(o);
    }
    this.used += h.bytes;
    this.held.add(h);
    return true;
  },
  release(h: Held) {
    if (this.held.delete(h)) this.used -= h.bytes;
  },
};

interface Snap {
  path: string;
  text?: string; // the file as raw text; undefined: the file does not exist yet. Split into lines only when the edit is done: an array of short lines costs far more than its characters.
}

// The file as it is now. Undefined means skip: outside the project, not a regular file (a FIFO or device could hang the read), too big or unreadable.
function snap(roots: string[], path: string, acc: { bytes: number }, to = path): Snap | undefined {
  if (!safePath(path, roots) || !safePath(to, roots)) return; // before any filesystem call
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size > MAX_BYTES || acc.bytes > MAX_HELD_BYTES) return;
    const text = readFileSync(path, 'utf8');
    acc.bytes += charge(text);
    return { path: to, text };
  } catch (e: any) {
    return e?.code === 'ENOENT' ? { path: to } : undefined;
  }
}

// The files a tool call will edit. `edit` and `write` name one file; the patch tool names them in its patch text (paths relative to the project).
function files(roots: string[], dir: string, tool: string, input: any, acc: { bytes: number }): Snap[] {
  const out: Snap[] = [];
  const add = (s?: Snap) => s && out.push(s);
  const abs = (p: string) => resolve(dir, p);
  if (tool === 'edit' || tool === 'write') {
    const p = input?.path ?? input?.filePath; // the V2 tools page says `path`; V1's docs say `filePath`
    if (typeof p === 'string') add(snap(roots, abs(p), acc));
  } else if ((tool === 'patch' || tool === 'apply_patch') && typeof input?.patchText === 'string') {
    let upd: { from: string; to: string } | undefined; // an Update File not yet snapshotted: a Move to line may still rename it
    const flush = () => upd && add(snap(roots, abs(upd.from), acc, abs(upd.to)));
    for (const line of input.patchText.split('\n')) {
      let m: RegExpExecArray | null;
      if ((m = /^\*\*\* (Add|Update) File: (.+?)\r?$/.exec(line))) {
        flush();
        upd = m[1] === 'Update' ? { from: m[2], to: m[2] } : undefined;
        if (m[1] === 'Add' && safePath(abs(m[2]), roots)) add({ path: abs(m[2]) });
      } else if (upd && (m = /^\*\*\* Move to: (.+?)\r?$/.exec(line))) upd.to = m[1];
      else if (line.startsWith('*** Delete File: ') || line.startsWith('*** End Patch')) {
        flush();
        upd = undefined;
      }
    }
    flush();
  }
  return out;
}

const keep = <K, V>(m: Map<K, V>, max: number, k: K, v: V) => {
  if (m.size >= max) m.delete(m.keys().next().value as K);
  m.set(k, v);
};

export async function setup(ctx: any): Promise<() => Promise<void>> {
  const models = new Map<string, string>(); // sessionID -> provider/model; a session seen only after the plugin loaded has none until its next model call
  const waiting = new Map<string, Held & { list: Snap[] }>(); // call ID -> files before the edit
  const dir: string = ctx.location.directory;
  const roots = [dir, findRepo(join(dir, 'x'))?.root].filter((r): r is string => !!r); // the project and its git worktree root
  const regs = await Promise.all([
    ctx.session.hook('model.request', (e: any) => {
      try {
        keep(models, MAX_SESSIONS, String(e.sessionID), `${e.model.providerID}/${e.model.id}`);
      } catch {}
    }),
    ctx.tool.hook('execute.before', (e: any) => {
      try {
        const id = String(e.id);
        const acc = { bytes: 0 };
        const list = files(roots, dir, e.tool, e.input, acc);
        const old = waiting.get(id);
        if (old) budget.release(old);
        waiting.delete(id);
        // A call whose files alone pass the cap keeps nothing (a missing record); the other waiting edits stay.
        if (!list.length || acc.bytes > MAX_HELD_BYTES) return;
        if (waiting.size >= MAX_CALLS) {
          const [k, first] = waiting.entries().next().value!;
          waiting.delete(k);
          budget.release(first);
        }
        const h = { list, bytes: acc.bytes, drop: () => void waiting.delete(id) };
        if (budget.take(h)) waiting.set(id, h);
      } catch {}
    }),
    ctx.tool.hook('execute.after', (e: any) => {
      try {
        const h = waiting.get(String(e.id));
        waiting.delete(String(e.id));
        if (h) budget.release(h);
        if (h && e.status === 'completed') {
          const files = h.list.map((f) => ({ path: f.path, before: f.text === undefined ? undefined : toLines(f.text) }));
          capture({ callID: String(e.id), sessionID: String(e.sessionID), model: models.get(String(e.sessionID)), files, roots }, 'opencode');
        }
      } catch {}
    }),
  ]);
  return async () => {
    for (const h of waiting.values()) budget.release(h); // a disposed instance gives its bytes back
    waiting.clear();
    await Promise.all(regs.map((r: any) => r.dispose())).catch(() => {});
  };
}

// pi's file tools resolve a path like this (its `resolveToCwd`): unicode spaces become spaces, a leading `@` is dropped, `~` is the home folder.
function piPath(p: string, cwd: string): string {
  let q = p.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ');
  if (q.startsWith('@')) q = q.slice(1);
  if (q === '~') q = homedir();
  else if (q.startsWith('~/') || q.startsWith('~\\')) q = join(homedir(), q.slice(2));
  return resolve(cwd, q);
}

// pi 1.x extension (#90): the loader calls this with pi's extension API. Same snapshots, comparison and `budget` as `setup`.
// pi's handler context has the session ID and the model, so no model cache is needed. The waiting key is `<session>-<callId>`:
// call IDs come from the model provider and are not documented as unique. Handlers return nothing, so they never block or change a call.
export function pi(api: any): void {
  try {
    const waiting = new Map<string, Held & { list: Snap[]; roots: string[]; model?: string }>();
    const keyOf = (e: any, ctx: any) => `${String(ctx.sessionManager.getSessionId())}-${String(e.toolCallId)}`;
    api.on('tool_call', (e: any, ctx: any) => {
      try {
        if (e.toolName !== 'edit' && e.toolName !== 'write') return;
        const id = keyOf(e, ctx);
        const cwd = String(ctx.cwd);
        const roots = [cwd, findRepo(join(cwd, 'x'))?.root].filter((r): r is string => !!r);
        const acc = { bytes: 0 };
        const raw = e.input?.path;
        const list = typeof raw === 'string' ? files(roots, cwd, e.toolName, { path: piPath(raw, cwd) }, acc) : [];
        const old = waiting.get(id);
        if (old) budget.release(old);
        waiting.delete(id);
        if (!list.length || acc.bytes > MAX_HELD_BYTES) return;
        if (waiting.size >= MAX_CALLS) {
          const [k, first] = waiting.entries().next().value!;
          waiting.delete(k);
          budget.release(first);
        }
        const model = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
        const h = { list, roots, model, bytes: acc.bytes, drop: () => void waiting.delete(id) };
        if (budget.take(h)) waiting.set(id, h);
      } catch {}
    });
    api.on('tool_result', (e: any, ctx: any) => {
      try {
        const id = keyOf(e, ctx);
        const h = waiting.get(id);
        waiting.delete(id);
        if (h) budget.release(h);
        if (h && !e.isError) {
          const files = h.list.map((f) => ({ path: f.path, before: f.text === undefined ? undefined : toLines(f.text) }));
          capture({ callID: String(e.toolCallId), sessionID: String(ctx.sessionManager.getSessionId()), model: h.model, files, roots: h.roots }, 'pi');
        }
      } catch {}
    });
    api.on('session_shutdown', () => {
      try {
        for (const h of waiting.values()) budget.release(h); // a reloaded or closed instance gives its bytes back
        waiting.clear();
      } catch {}
    });
  } catch {}
}

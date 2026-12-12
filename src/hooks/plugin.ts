// Plugin bundle entry (ADR 0028): dist/plugin.cjs, copied to ~/.whoprompted/plugin.cjs and loaded inside opencode 2.x by the small loader file
// onboarding writes. It runs in opencode's process, so every handler is synchronous, bounded, catches everything, returns nothing and never touches the event.
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { capture } from './capture';
import { toLines } from './lines';
import { findRepo, safePath } from './repo';

export const id = 'whoprompted';

// Not snapshotted above these: the edit is then not recorded (a missing record, never a wrong one).
const MAX_BYTES = 4_000_000;
const MAX_CALLS = 64; // snapshots waiting for their `after`; the oldest is dropped
const MAX_SESSIONS = 256;

interface Snap {
  path: string;
  before?: string[]; // undefined: the file does not exist yet
}

// The file as it is now. Undefined means skip: outside the project, not a regular file (a FIFO or device could hang the read), too big or unreadable.
function snap(roots: string[], path: string, to = path): Snap | undefined {
  if (!safePath(path, roots) || !safePath(to, roots)) return; // before any filesystem call
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size > MAX_BYTES) return;
    return { path: to, before: toLines(readFileSync(path, 'utf8')) };
  } catch (e: any) {
    return e?.code === 'ENOENT' ? { path: to } : undefined;
  }
}

// The files a tool call will edit. `edit` and `write` name one file; the patch tool names them in its patch text (paths relative to the project).
function files(roots: string[], dir: string, tool: string, input: any): Snap[] {
  const out: Snap[] = [];
  const add = (s?: Snap) => s && out.push(s);
  const abs = (p: string) => resolve(dir, p);
  if (tool === 'edit' || tool === 'write') {
    const p = input?.path ?? input?.filePath; // the V2 tools page says `path`; V1's docs say `filePath`
    if (typeof p === 'string') add(snap(roots, abs(p)));
  } else if ((tool === 'patch' || tool === 'apply_patch') && typeof input?.patchText === 'string') {
    let upd: { from: string; to: string } | undefined; // an Update File not yet snapshotted: a Move to line may still rename it
    const flush = () => upd && add(snap(roots, abs(upd.from), abs(upd.to)));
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
  const waiting = new Map<string, Snap[]>(); // call ID -> files before the edit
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
        const list = files(roots, dir, e.tool, e.input);
        if (list.length) keep(waiting, MAX_CALLS, String(e.id), list);
      } catch {}
    }),
    ctx.tool.hook('execute.after', (e: any) => {
      try {
        const list = waiting.get(String(e.id));
        waiting.delete(String(e.id));
        if (list && e.status === 'completed') capture({ callID: String(e.id), sessionID: String(e.sessionID), model: models.get(String(e.sessionID)), files: list, roots }, 'opencode');
      } catch {}
    }),
  ]);
  return async () => {
    await Promise.all(regs.map((r: any) => r.dispose())).catch(() => {});
  };
}

// opencode's hook part (ADR 0017, 0028). opencode has no command hook: the plugin bundle (src/hooks/plugin.ts) snapshots each edited
// file before the edit and gives this part `{ callID, sessionID, model?, roots, files: [{ path, before? }] }` after it. The file as it is now is read here.
import { readFileSync, statSync } from 'node:fs';
import { safePath } from '../repo';
import type { Pending } from '../spool';
import { changedSpans, toLines } from '../lines';
import type { Draft, HookAgent } from './index';

export interface OpencodePending extends Pending {
  model: string; // `<provider>/<model>` as opencode gave it for the session; empty when the plugin had not seen one
}

function read(ev: any): Draft[] | undefined {
  if (typeof ev?.callID !== 'string' || typeof ev.sessionID !== 'string' || !Array.isArray(ev.files) || !Array.isArray(ev.roots)) return;
  const drafts: Draft[] = [];
  for (const f of ev.files) {
    if (typeof f?.path !== 'string' || !safePath(f.path, ev.roots)) continue; // the same checks as the before-read: inside the project, no UNC or device path
    let after: string[];
    try {
      if (!statSync(f.path).isFile()) continue;
      after = toLines(readFileSync(f.path, 'utf8'));
    } catch {
      continue; // deleted or unreadable: nothing to attribute
    }
    const spans = changedSpans(Array.isArray(f.before) ? f.before : undefined, after);
    // key = the call ID: a user and a repository loader both firing write the same spool file, not two records
    if (spans.length) drafts.push({ file: f.path, spans, session_id: ev.sessionID, key: ev.callID, local: { model: String(ev.model ?? '') } });
  }
  return drafts.length ? drafts : undefined;
}

const valid = (p: Pending) => typeof (p as OpencodePending).model === 'string';

// The plugin wrote provider/model itself; opencode gives no version to the plugin, so the version stays unknown.
function model(p: Pending) {
  const m = valid(p) ? (p as OpencodePending).model : '';
  return m ? { model_id: m } : {};
}

export const opencode: HookAgent = { read, model, valid };

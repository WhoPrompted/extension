// pi's hook part (ADR 0017, 0028; #90). Like opencode's: the plugin bundle's `pi` export (src/hooks/plugin.ts) snapshots each edited file at `tool_call`
// and gives this part `{ callID, sessionID, model?, roots, files: [{ path, before? }] }` after `tool_result`. The file as it is now is read here.
import { readFileSync, statSync } from 'node:fs';
import { safePath } from '../repo';
import type { Pending } from '../spool';
import { changedSpans, toLines } from '../lines';
import type { Draft, HookAgent } from './index';

export interface PiPending extends Pending {
  model: string; // `<provider>/<model>` as pi gave it for the call; empty when the context had none
}

function read(ev: any): Draft[] | undefined {
  if (typeof ev?.callID !== 'string' || typeof ev.sessionID !== 'string' || !Array.isArray(ev.files) || !Array.isArray(ev.roots)) return;
  const drafts: Draft[] = [];
  for (const f of ev.files) {
    if (typeof f?.path !== 'string' || !safePath(f.path, ev.roots)) continue;
    let after: string[];
    try {
      if (!statSync(f.path).isFile()) continue;
      after = toLines(readFileSync(f.path, 'utf8'));
    } catch {
      continue; // deleted or unreadable: nothing to attribute
    }
    const spans = changedSpans(Array.isArray(f.before) ? f.before : undefined, after);
    // key = <session>-<call ID>: pi does not promise call IDs are unique, so a reused one never overwrites another record;
    // a user and a repository loader both firing still write the same spool file, because the session is the same.
    if (spans.length) drafts.push({ file: f.path, spans, session_id: ev.sessionID, key: `${ev.sessionID}-${ev.callID}`, local: { model: String(ev.model ?? '') } });
  }
  return drafts.length ? drafts : undefined;
}

const valid = (p: Pending) => typeof (p as PiPending).model === 'string';

// The plugin wrote provider/model itself; pi gives the extension no version, so the version stays unknown and the model is never guessed.
function model(p: Pending) {
  const m = valid(p) ? (p as PiPending).model : '';
  return m ? { model_id: m } : {};
}

export const pi: HookAgent = { read, model, valid };

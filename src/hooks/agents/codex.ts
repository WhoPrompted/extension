// Codex CLI's hook part (ADR 0017, 0027): reads its PostToolUse `apply_patch` event. The patch text is the edit; the event's `model` is stored as a local-only field.
import { patchSpans } from '../patch';
import { projectRoots } from '../repo';
import type { Pending } from '../spool';
import type { Draft, HookAgent } from './index';

export interface CodexPending extends Pending {
  model: string;
}

function read(ev: any): Draft[] | undefined {
  if (ev?.hook_event_name !== 'PostToolUse' || ev.tool_name !== 'apply_patch' || ev.tool_target_is_remote === true) return;
  const patch: unknown = ev.tool_input?.command;
  if (typeof patch !== 'string' || typeof ev.cwd !== 'string') return;
  const drafts: Draft[] = patchSpans(patch, ev.cwd, projectRoots(ev.cwd)).map(({ file, spans }) => ({
    file,
    spans,
    session_id: String(ev.session_id ?? ''),
    key: String(ev.tool_use_id ?? ''),
    local: { model: String(ev.model ?? '') },
  }));
  return drafts.length ? drafts : undefined;
}

const valid = (p: Pending) => typeof (p as CodexPending).model === 'string';

// The event carries the model; its provider does not (ADR 0027), and no version exists, so the version stays unknown.
function model(p: Pending) {
  const m = valid(p) ? (p as CodexPending).model : '';
  return m ? { model_id: `openai/${m}` } : {};
}

export const codex: HookAgent = { read, model, valid };

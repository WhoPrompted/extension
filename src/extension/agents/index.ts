// Editor-side registry (ADR 0017): the ordered list onboarding shows. Claude Code first, Codex CLI, opencode, GitHub Copilot, then pi, then any P0 agent that is only detected.
// A detection-only row has no slug, so the hover shows its bare name and Copy session ID. No part imports `vscode`.
import type { EditorAgent } from '../setup';
import { claudeCode } from './claude-code';
import { codex } from './codex';
import { copilot } from './copilot';
import { opencode } from './opencode';
import { pi } from './pi';

export const AGENTS: EditorAgent[] = [
  claudeCode,
  codex,
  opencode,
  copilot,
  pi,
];

export const supported = () => AGENTS.filter((a) => a.setup);
export const agentFor = (slug: string) => AGENTS.find((a) => a.slug === slug); // undefined: no part, show the bare slug

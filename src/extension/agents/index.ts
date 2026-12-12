// Editor-side registry (ADR 0017): the ordered list onboarding shows. Claude Code first, Codex CLI, opencode, then the P0 agents that are only detected (#6 adds each one's part).
// A detection-only row has no slug, so the hover shows its bare name and Copy session ID. No part imports `vscode`.
import type { EditorAgent } from '../setup';
import { claudeCode } from './claude-code';
import { codex } from './codex';
import { opencode } from './opencode';

export const AGENTS: EditorAgent[] = [
  claudeCode,
  codex,
  opencode,
  { name: 'pi', cli: 'pi', dir: '.pi' },
  { name: 'GitHub Copilot', cli: 'copilot', ext: 'github.copilot-chat' },
];

export const supported = () => AGENTS.filter((a) => a.setup);
export const agentFor = (slug: string) => AGENTS.find((a) => a.slug === slug); // undefined: no part, show the bare slug

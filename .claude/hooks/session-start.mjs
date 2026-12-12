#!/usr/bin/env node
// SessionStart hook: injects the current phase and its rules as session context.
// Plain stdout from a SessionStart hook is added to Claude's context.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const read = (p) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : '');

const raw = read('.claude/phase').trim().toLowerCase();
const phase = ['build', 'harden', 'release'].includes(raw) ? raw : 'build';

const rules = {
  build: [
    'PHASE = build (feature-first).',
    'DO: implement the approved plan, update the docs the change touches, run compile + typecheck + secret scan only.',
    'DO NOT: write tests, lint, format, chase coverage, audit perf/a11y/security, or refactor unasked.',
    'qa, security, docs, devops-release agents must refuse to run in this phase.',
  ],
  harden: [
    'PHASE = harden.',
    'DO: tests, lint, format, coverage, threat model, docs polish, a11y/perf. qa -> security -> docs.',
    'DO NOT: add features. File an issue instead.',
  ],
  release: [
    'PHASE = release.',
    'DO: version bump, changelog, dev -> main release PR, publish/deploy, verify, recovery path.',
    'DO NOT: anything not on the release checklist.',
  ],
}[phase];

let checks = '';
try {
  const c = JSON.parse(read('.claude/checks.json') || '{}');
  const configured = Object.entries(c[phase] || {}).filter(([, v]) => v).map(([k]) => k);
  checks = `Configured checks for ${phase}: ${configured.length ? configured.join(', ') : 'none yet (run /bootstrap to set the stack)'}.`;
} catch {
  checks = 'checks.json unreadable; fix it before relying on checks.';
}

let project = '';
try {
  const p = JSON.parse(read('.claude/project.json') || 'null');
  if (p?.number) project = `GitHub Project: ${p.owner}#${p.number}.`;
} catch {
  /* optional */
}

const bootstrapped = existsSync(join(root, '.claude/.bootstrapped'));
const out = [
  ...rules,
  checks,
  project,
  bootstrapped ? '' : 'This repo is NOT bootstrapped yet. Run /bootstrap before any feature work.',
  "Gates: you run /plan (G1) only for ideas in scope (the human asked, or the issue is in the next release's milestone; ADR 0016). The human runs /approve (G2), merges PRs (G3), and runs /harden and /release (G4). Never run those yourself.",
]
  .filter(Boolean)
  .join('\n');

console.log(out);

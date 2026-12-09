#!/usr/bin/env node
// Runs the checks configured for a phase in .claude/checks.json. Same entry point locally and in CI.
//   node .claude/hooks/run-checks.mjs            -> uses .claude/phase
//   node .claude/hooks/run-checks.mjs harden     -> explicit phase
// Empty command = not configured yet: reported and skipped, never a failure.
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const readJson = (p, d) => {
  try {
    return JSON.parse(readFileSync(join(root, p), 'utf8'));
  } catch {
    return d;
  }
};

const cli = process.argv[2];
const phaseFile = existsSync(join(root, '.claude/phase')) ? readFileSync(join(root, '.claude/phase'), 'utf8').trim() : 'build';
const phase = ['build', 'harden', 'release'].includes(cli) ? cli : ['build', 'harden', 'release'].includes(phaseFile) ? phaseFile : 'build';
const cfg = readJson('.claude/checks.json', {});

const results = [];
const run = (name, command) => {
  const started = Date.now();
  const r = spawnSync(command, { cwd: root, shell: true, stdio: 'inherit' });
  results.push({ name, ok: r.status === 0, ms: Date.now() - started });
  return r.status === 0;
};

console.log(`checks: phase=${phase}`);
if (cfg.secretScan !== false) run('secret-scan', `node "${join(root, '.claude/hooks/secret-scan.mjs')}" --tree`);

for (const [name, command] of Object.entries(cfg[phase] || {})) {
  if (!command) {
    results.push({ name, skipped: true });
    continue;
  }
  if (!run(name, command)) break; // fail fast: later checks are noise after a broken build
}

console.log('\nsummary');
for (const r of results) console.log(`  ${r.skipped ? '-  skipped (not configured)' : r.ok ? 'ok' : 'FAIL'}  ${r.name}${r.ms ? `  ${r.ms}ms` : ''}`);
process.exit(results.some((r) => r.ok === false) ? 1 : 0);

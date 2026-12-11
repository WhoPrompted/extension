#!/usr/bin/env node
// Runs the checks configured for a phase in .claude/checks.json. Same entry point locally and in CI.
//   node .claude/hooks/run-checks.mjs            -> uses .claude/phase
//   node .claude/hooks/run-checks.mjs harden     -> explicit phase
// Empty command = not configured yet: reported and skipped, never a failure.
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
// A broken config must fail loudly: falling back to "no checks" would turn CI green with nothing run.
const die = (msg) => {
  console.error(`checks: ${msg}`);
  process.exit(1);
};
const PHASES = ['build', 'harden', 'release'];

const cli = process.argv[2];
if (cli !== undefined && !PHASES.includes(cli)) die(`unknown phase "${cli}" (expected ${PHASES.join(' | ')})`);
const phaseFile = existsSync(join(root, '.claude/phase')) ? readFileSync(join(root, '.claude/phase'), 'utf8').trim() : 'build';
if (cli === undefined && !PHASES.includes(phaseFile)) die(`.claude/phase holds "${phaseFile}" (expected ${PHASES.join(' | ')})`);
const phase = cli ?? phaseFile;
let cfg;
try {
  cfg = JSON.parse(readFileSync(join(root, '.claude/checks.json'), 'utf8'));
} catch (e) {
  die(`.claude/checks.json is missing or not valid JSON (${e.message})`);
}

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

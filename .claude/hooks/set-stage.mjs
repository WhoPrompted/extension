#!/usr/bin/env node
// Moves an issue to a stage: labels are the source of truth, the Project "Stage" field is a best-effort mirror.
//   node .claude/hooks/set-stage.mjs <issue-number> <idea|planned|approved|building|review|hardening|released>
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const STAGES = ['idea', 'planned', 'approved', 'building', 'review', 'hardening', 'released'];
const [num, stage] = process.argv.slice(2);
if (!/^\d+$/.test(num || '') || !STAGES.includes(stage)) {
  console.error(`usage: set-stage.mjs <issue-number> <${STAGES.join('|')}>`);
  process.exit(2);
}
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const gh = (...a) => execFileSync('gh', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// 1) labels (source of truth)
const issue = JSON.parse(gh('issue', 'view', num, '--json', 'labels,url'));
const current = issue.labels.map((l) => l.name).filter((n) => n.startsWith('stage:'));
const args = ['issue', 'edit', num, '--add-label', `stage:${stage}`];
for (const l of current.filter((n) => n !== `stage:${stage}`)) args.push('--remove-label', l);
gh(...args);
console.log(`#${num}: ${current.join(',') || '(none)'} -> stage:${stage}`);

// 2) Project mirror (best effort; needs the `project` token scope and .claude/project.json)
let project;
try {
  project = JSON.parse(readFileSync(join(root, '.claude/project.json'), 'utf8'));
} catch {
  process.exit(0);
}
try {
  const label = stage[0].toUpperCase() + stage.slice(1);
  const optionId = project.options?.[label];
  if (!project.projectId || !project.stageFieldId || !optionId) throw new Error('project.json is missing ids; rerun scripts/bootstrap.sh');
  const added = JSON.parse(gh('project', 'item-add', String(project.number), '--owner', project.owner, '--url', issue.url, '--format', 'json'));
  gh('project', 'item-edit', '--id', added.id, '--project-id', project.projectId, '--field-id', project.stageFieldId, '--single-select-option-id', optionId);
  console.log(`project board: Stage = ${label}`);
} catch (e) {
  console.warn(`warning: label updated, but the Project mirror failed: ${String(e.stderr || e.message).trim().split('\n')[0]}`);
}

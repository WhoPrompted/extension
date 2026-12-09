// Share stage (ADR 0003, 0004): run from the clone's git pre-commit hook. Turns spool records whose file is staged
// into one new write-once .agent-trace/<time>-<rand>.jsonl pack and stages it. Runs git, so it lives outside capture's 50 ms.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { META_KEY, PACK_DIR, type Pending } from './spool';

const git = (args: string[]) => spawnSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

type Turn = { model?: string; version?: string };
const transcripts = new Map<string, Map<string, Turn>>();

// tool_use id -> the assistant entry that issued it. Only assistant entries: other entry types echo the same ids without a model.
function turns(path: string): Map<string, Turn> {
  let m = transcripts.get(path);
  if (m) return m;
  m = new Map();
  transcripts.set(path, m);
  try {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.includes('"tool_use"')) continue;
      try {
        const e = JSON.parse(line);
        if (e.type !== 'assistant' || !Array.isArray(e.message?.content)) continue;
        for (const b of e.message.content) if (b?.type === 'tool_use') m.set(b.id, { model: e.message.model, version: e.version });
      } catch {
        // skip a malformed or half-written line
      }
    }
  } catch {
    // transcript gone or unreadable: every edit in it stays "unknown"
  }
  return m;
}

function resolveTurn(p: Pending): Turn {
  const base = p.transcript_path.replace(/\.jsonl$/, '');
  const path = p.agent_id ? join(base, 'subagents', `agent-${p.agent_id}.jsonl`) : p.transcript_path;
  return (p.tool_use_id && p.transcript_path && turns(path).get(p.tool_use_id)) || {};
}

function toRecord(p: Pending) {
  const t = resolveTurn(p);
  const known = t.model && !t.model.startsWith('<'); // "<synthetic>" is not a real model
  return {
    version: '0.1', // the v1 schema wants major.minor; the spec's own "0.1.0" examples fail it
    id: p.id,
    timestamp: p.timestamp,
    tool: { name: 'claude-code', version: known && t.version ? t.version : 'unknown' },
    files: [
      {
        path: p.file,
        conversations: [{ contributor: { type: 'ai', ...(known ? { model_id: `anthropic/${t.model}` } : {}) }, ranges: p.ranges }],
      },
    ],
    metadata: { [META_KEY]: { session_id: p.session_id } },
  };
}

export function share(): void {
  const top = git(['rev-parse', '--show-toplevel', '--absolute-git-dir']);
  if (top.status !== 0) return;
  const [root, gitDir] = top.stdout.trim().split('\n');
  const spool = join(realpathSync(gitDir), 'whoprompted');
  const pending = join(spool, 'pending');
  const inflight = join(spool, 'inflight');

  // Records in an earlier pack are deleted only once a commit holds that pack. If the pack is neither committed
  // nor staged (aborted commit, reset, clean), the records go back to the spool.
  if (existsSync(inflight)) {
    for (const name of readdirSync(inflight)) {
      const rel = `${PACK_DIR}/${name}.jsonl`;
      const dir = join(inflight, name);
      if (git(['cat-file', '-e', `HEAD:${rel}`]).status === 0) rmSync(dir, { recursive: true, force: true });
      else if (git(['ls-files', '--cached', '--', rel]).stdout.trim()) continue; // staged, its commit is still to come
      else {
        mkdirSync(pending, { recursive: true });
        for (const f of readdirSync(dir)) renameSync(join(dir, f), join(pending, f));
        rmSync(dir, { recursive: true, force: true });
        rmSync(join(root, rel), { force: true });
      }
    }
  }

  if (!existsSync(pending)) return;
  const staged = new Set(git(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRT']).stdout.split('\0'));
  const mine: { name: string; rec: Pending }[] = [];
  for (const name of readdirSync(pending)) {
    if (!name.endsWith('.json') || name.startsWith('.')) continue;
    try {
      const rec: Pending = JSON.parse(readFileSync(join(pending, name), 'utf8'));
      if (staged.has(rec.file)) mine.push({ name, rec });
    } catch {
      // malformed record: leave it alone
    }
  }
  if (!mine.length) return;

  const pack = new Date().toISOString().replace(/[-:]|\.\d+/g, '') + '-' + randomBytes(4).toString('hex');
  const rel = `${PACK_DIR}/${pack}.jsonl`;
  mkdirSync(join(root, PACK_DIR), { recursive: true });
  writeFileSync(join(root, rel), mine.map((m) => JSON.stringify(toRecord(m.rec))).join('\n') + '\n', { flag: 'wx' });
  // -f: the folder is gitignored on purpose (keeps it out of git status).
  if (git(['add', '-f', '--', rel]).status !== 0) return rmSync(join(root, rel), { force: true });
  mkdirSync(join(inflight, pack), { recursive: true });
  for (const m of mine) {
    try {
      renameSync(join(pending, m.name), join(inflight, pack, m.name));
    } catch {
      // another share run took it first; the duplicate is harmless (readers drop duplicate ids)
    }
  }
}

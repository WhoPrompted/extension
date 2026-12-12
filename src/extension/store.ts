// Read model (ADR 0006): one in-memory index per repository from committed packs plus the local spool, kept fresh by file watchers.
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { agentOf, hookAgent } from '../hooks/agents';
import { findRepo } from '../hooks/repo';
import { META_KEY, PACK_DIR, type Pending } from '../hooks/spool';

// One range of one record. Everything from a pack is untrusted: strings are capped, types checked.
export interface Entry {
  ms: number;
  start: number;
  end: number;
  hash?: string;
  lines?: string[]; // per-line hashes (ADR 0008); without them the range is matched whole, at its position
  ai: boolean;
  tool: string;
  model?: string; // from the record; a spool record gets it from its transcript at hover time
  session?: string;
  pending?: Pending;
}

const MAX_LINE = 1_000_000; // skip absurd pack lines instead of parsing them
// Caps on untrusted packs (ADR 0021): a pack over MAX_PACK_BYTES, or not a regular file, is skipped whole; each file keeps its newest ranges.
const MAX_PACK_BYTES = 16 * 1024 * 1024;
const MAX_FILE_RANGES = 50_000;
const MAX_FILE_LINE_HASHES = 500_000;
const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : undefined);
const int = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : undefined);

// Untrusted: keep only well-formed hashes, no more than the range has lines.
function lineHashes(v: unknown, count: number): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const l = v.slice(0, count);
  return l.length && l.every((h) => typeof h === 'string' && /^[0-9a-f]{16}$/.test(h)) ? l : undefined;
}

function addRange(out: Map<string, Entry[]>, file: string, e: Omit<Entry, 'start' | 'end' | 'hash' | 'lines'>, r: any, lines: unknown) {
  const start = int(r?.start_line);
  const end = int(r?.end_line);
  if (!start || !end || end < start) return;
  const list = out.get(file) ?? [];
  list.push({ ...e, start, end, hash: str(r.content_hash), lines: lineHashes(lines, end - start + 1) });
  out.set(file, list);
}

function fromPack(rec: any, seen: Set<string>, out: Map<string, Entry[]>) {
  if (!rec || (rec.version !== '0.1' && rec.version !== '0.1.0') || typeof rec.id !== 'string' || seen.has(rec.id)) return;
  const ms = Date.parse(rec.timestamp);
  if (Number.isNaN(ms) || !Array.isArray(rec.files)) return;
  seen.add(rec.id);
  const meta = rec.metadata?.[META_KEY];
  const base = { ms, tool: str(rec.tool?.name) ?? 'unknown', session: str(meta?.session_id) };
  let n = 0; // line_hashes is aligned with the record's ranges in order, across files and conversations
  for (const f of rec.files) {
    if (typeof f?.path !== 'string' || !Array.isArray(f.conversations)) continue;
    for (const c of f.conversations) {
      if (!Array.isArray(c?.ranges)) continue;
      const e = { ...base, ai: c.contributor?.type === 'ai', model: str(c.contributor?.model_id) };
      for (const r of c.ranges) addRange(out, f.path, e, r, Array.isArray(meta?.line_hashes) ? meta.line_hashes[n++] : undefined);
    }
  }
}

function fromPending(p: any, seen: Set<string>, out: Map<string, Entry[]>) {
  const ms = Date.parse(p?.timestamp);
  if (typeof p?.id !== 'string' || seen.has(p.id) || Number.isNaN(ms) || typeof p.file !== 'string' || !Array.isArray(p.ranges)) return;
  seen.add(p.id);
  const tool = agentOf(p); // ADR 0015
  // pending is only kept for the model lookup, which only the agent's own part has; the part checks the fields it reads.
  const part = hookAgent(tool);
  const pending = part?.model && (part.valid?.(p) ?? true) ? (p as Pending) : undefined;
  const e = { ms, ai: true, tool, session: str(p.session_id), pending };
  p.ranges.forEach((r: any, i: number) => addRange(out, p.file, e, r, Array.isArray(p.line_hashes) ? p.line_hashes[i] : undefined));
}

// A symlink to /dev/zero reports size 0 and never ends, so the size alone is not enough.
const smallFile = (file: string) =>
  stat(file).then(
    (s) => s.isFile() && s.size <= MAX_PACK_BYTES,
    () => false,
  );
const names = (dir: string) => readdir(dir).catch(() => [] as string[]);
async function json(file: string): Promise<any[]> {
  try {
    return (await readFile(file, 'utf8')).split('\n').flatMap((l) => {
      try {
        return l && l.length < MAX_LINE ? [JSON.parse(l)] : [];
      } catch {
        return []; // malformed or half-written line
      }
    });
  } catch {
    return [];
  }
}

export class Repo implements vscode.Disposable {
  index = new Map<string, Entry[]>();
  private timer?: NodeJS.Timeout;
  private running = false;
  private again = false;
  private watchers: vscode.FileSystemWatcher[] = [];
  private spool = '';

  constructor(
    readonly root: string,
    gitDir: string,
    private onChange: () => void,
  ) {
    // Local record folders: realpath, as capture does, so symlinked git dirs name the same folder.
    void realpath(gitDir)
      .catch(() => gitDir)
      .then((real) => {
        const spool = join(real, 'whoprompted');
        this.spool = spool;
        const watch = (dir: string, glob: string) => {
          const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(dir), glob));
          w.onDidCreate(() => this.schedule());
          w.onDidChange(() => this.schedule());
          w.onDidDelete(() => this.schedule());
          this.watchers.push(w);
        };
        watch(join(root, PACK_DIR), '*.jsonl');
        watch(spool, '**/*.json'); // pending/ and inflight/<pack>/; the folder may not exist yet
        this.schedule(0);
      });
  }

  private schedule(ms = 200) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), ms);
  }

  private async run() {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    do {
      this.again = false;
      await this.load();
    } while (this.again);
    this.running = false;
    this.onChange();
  }

  private async load() {
    const index = new Map<string, Entry[]>();
    const seen = new Set<string>();
    // Packs first: a committed copy wins over a spool copy of the same id (ADR 0006).
    const packs = join(this.root, PACK_DIR);
    for (const n of (await names(packs)).filter((n) => n.endsWith('.jsonl')).sort()) if (await smallFile(join(packs, n))) for (const rec of await json(join(packs, n))) fromPack(rec, seen, index);
    const spool = (dir: string) => names(dir).then((l) => l.filter((n) => n.endsWith('.json') && !n.startsWith('.')).map((n) => join(dir, n)));
    const files = await spool(join(this.spool, 'pending'));
    for (const d of await names(join(this.spool, 'inflight'))) files.push(...(await spool(join(this.spool, 'inflight', d))));
    for (const f of files) for (const p of await json(f)) fromPending(p, seen, index);
    // Newest first (stable: equal times keep load order); drop only the oldest ranges, so a kept range is never older than a dropped one.
    for (const list of index.values()) {
      list.sort((a, b) => b.ms - a.ms);
      let hashes = 0;
      const n = list.findIndex((e, i) => i >= MAX_FILE_RANGES || (hashes += e.lines?.length ?? 0) > MAX_FILE_LINE_HASHES);
      if (n >= 0) list.length = n;
    }
    this.index = index;
  }

  dispose() {
    clearTimeout(this.timer);
    this.watchers.forEach((w) => w.dispose());
  }
}

export class Store implements vscode.Disposable {
  private repos = new Map<string, Repo>();
  private emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;

  // shortcut: a repo is loaded once and never unloaded, and .git appearing later is noticed only after a reload; fine until #4/harden.
  repoFor(file: string): Repo | undefined {
    const found = findRepo(file);
    if (!found) return undefined;
    let repo = this.repos.get(found.root);
    if (!repo) {
      repo = new Repo(found.root, found.gitDir, () => this.emitter.fire());
      this.repos.set(found.root, repo);
    }
    return repo;
  }

  dispose() {
    this.repos.forEach((r) => r.dispose());
    this.emitter.dispose();
  }
}

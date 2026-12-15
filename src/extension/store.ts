// Read model (ADR 0006): one in-memory index per repository from committed packs plus the local spool, kept fresh by file watchers.
// Each pack and spool file is parsed once and cached by size and mtime; a reload reads only what changed (ADR 0026).
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { agentOf, hookAgent } from '../hooks/agents';
import { findRepo } from '../hooks/repo';
import { META_KEY, PACK_DIR, type Pending } from '../hooks/spool';
import { keepTranscripts } from '../hooks/transcript';
import { linkedOnWindows, win } from './setup';

// One range of one record. Everything from a pack is untrusted: strings are capped, types checked.
export interface Entry {
  ms: number;
  start: number;
  end: number;
  hash?: string;
  lines?: string[]; // per-line hashes (ADR 0008); without them the range is matched whole, at its position
  ai: boolean;
  person?: boolean; // a person's typed rewrite, from person/ (ADR 0023): shown only where no other record matches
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

// A record's valid ranges, not yet deduplicated: whether its id is taken depends on the other sources.
type Item = [file: string, entry: Entry];
interface Rec {
  id: string;
  items: Item[];
}

function addRange(items: Item[], file: string, e: Omit<Entry, 'start' | 'end' | 'hash' | 'lines'>, r: any, lines: unknown) {
  const start = int(r?.start_line);
  const end = int(r?.end_line);
  if (!start || !end || end < start) return;
  items.push([file, { ...e, start, end, hash: str(r.content_hash), lines: lineHashes(lines, end - start + 1) }]);
}

// person: a record of the extension's own, read from person/: only the mixed (human-edited) ranges with line hashes count, and they never name a tool or session.
function fromPack(rec: any, person = false): Rec | undefined {
  if (!rec || (rec.version !== '0.1' && rec.version !== '0.1.0') || typeof rec.id !== 'string') return;
  const ms = Date.parse(rec.timestamp);
  if (Number.isNaN(ms) || !Array.isArray(rec.files)) return;
  const items: Item[] = [];
  const meta = rec.metadata?.[META_KEY];
  const base = { ms, tool: str(rec.tool?.name) ?? 'unknown', session: str(meta?.session_id) };
  let n = 0; // line_hashes is aligned with the record's ranges in order, across files and conversations
  for (const f of rec.files) {
    if (typeof f?.path !== 'string' || !Array.isArray(f.conversations)) continue;
    for (const c of f.conversations) {
      if (!Array.isArray(c?.ranges)) continue;
      if (person && c.contributor?.type !== 'mixed') {
        n += c.ranges.length;
        continue;
      }
      const e = { ...base, ai: c.contributor?.type === 'ai', model: str(c.contributor?.model_id), ...(person ? { person } : {}) };
      for (const r of c.ranges) addRange(items, f.path, e, r, Array.isArray(meta?.line_hashes) ? meta.line_hashes[n++] : undefined);
    }
  }
  return { id: rec.id, items: person ? items.filter(([, e]) => e.lines) : items };
}
const fromPerson = (rec: any) => fromPack(rec, true);

function fromPending(p: any): Rec | undefined {
  const ms = Date.parse(p?.timestamp);
  if (typeof p?.id !== 'string' || Number.isNaN(ms) || typeof p.file !== 'string' || !Array.isArray(p.ranges)) return;
  const tool = agentOf(p); // ADR 0015
  // pending is only kept for the model lookup, which only the agent's own part has; the part checks the fields it reads.
  const part = hookAgent(tool);
  const pending = part?.model && (part.valid?.(p) ?? true) ? (p as Pending) : undefined;
  const e = { ms, ai: true, tool, session: str(p.session_id), pending };
  const items: Item[] = [];
  p.ranges.forEach((r: any, i: number) => addRange(items, p.file, e, r, Array.isArray(p.line_hashes) ? p.line_hashes[i] : undefined));
  return { id: p.id, items };
}

const names = (dir: string) => readdir(dir).catch(() => [] as string[]);
// The records of one pack or spool file; a malformed or half-written line is skipped. Parsed line by line with pauses, so a 16 MB pack is not one task.
async function records(file: string, parse: (r: any) => Rec | undefined, pause: () => Promise<void>): Promise<Rec[]> {
  const out: Rec[] = [];
  try {
    for (const l of (await readFile(file, 'utf8')).split('\n')) {
      await pause();
      try {
        const r = l && l.length < MAX_LINE ? parse(JSON.parse(l)) : undefined;
        if (r) out.push(r);
      } catch {
        // malformed or half-written line
      }
    }
  } catch {
    // unreadable: no records
  }
  return out;
}

// Long work hands the event loop back every SLICE_MS, so no task nears the 100 ms budget (ADR 0026).
const SLICE_MS = 20;
const tick = () => new Promise<void>((r) => setImmediate(r));
function slicer() {
  let t = performance.now();
  return async () => {
    if (performance.now() - t < SLICE_MS) return;
    await tick();
    t = performance.now();
  };
}

// One pack or one spool file, parsed once and kept while its size and mtime stay (ADR 0026).
interface Source {
  size: number;
  mtime: number;
  recs: Rec[];
}

// The sources for `files`, re-read only if new or changed; undefined if none was added, changed or removed. A file over `max` bytes, or not
// a regular file (a symlink to /dev/zero reports size 0 and never ends), is kept as an empty source (ADR 0021).
async function refresh(cache: Map<string, Source>, files: string[], parse: (r: any) => Rec | undefined, max: number, pause: () => Promise<void>) {
  const next = new Map<string, Source>();
  let changed = false;
  for (const f of files) {
    const s = await stat(f).catch(() => undefined);
    await pause();
    if (!s) continue;
    const old = cache.get(f);
    if (old && old.size === s.size && old.mtime === s.mtimeMs) next.set(f, old);
    else {
      changed = true;
      next.set(f, { size: s.size, mtime: s.mtimeMs, recs: s.isFile() && s.size <= max ? await records(f, parse, pause) : [] });
      await pause();
    }
  }
  return changed || next.size < cache.size ? next : undefined;
}

const sameList = (a?: Entry[], b?: Entry[]) => a === b || (!!a && !!b && a.length === b.length && a.every((e, i) => e === b[i]));
const push = (m: Map<string, Entry[]>, f: string, e: Entry) => {
  const l = m.get(f);
  if (l) l.push(e);
  else m.set(f, [e]);
};

// Newest first (stable: equal times keep load order); drop only the oldest ranges, so a kept range is never older than a dropped one.
// Capping a layer, then the view, gives what capping everything at once gives: both keep a prefix of the same order (ADR 0026).
function trim(list: Entry[]) {
  list.sort((a, b) => b.ms - a.ms);
  let hashes = 0;
  const n = list.findIndex((e, i) => i >= MAX_FILE_RANGES || (hashes += e.lines?.length ?? 0) > MAX_FILE_LINE_HASHES);
  if (n >= 0) list.length = n;
  return list;
}

export class Repo implements vscode.Disposable {
  // What the hover and annotation read. A reload builds the next one beside it and replaces it whole, so a half-loaded index is never seen.
  index = new Map<string, Entry[]>();
  private packs = new Map<string, Source>();
  private spoolFiles = new Map<string, Source>();
  private personFiles = new Map<string, Source>(); // person/: the extension's own records of typed rewrites (ADR 0023)
  private committed = new Map<string, Entry[]>(); // from the packs alone, capped; a file whose list is unchanged keeps its array
  private ids = new Set<string>(); // the committed record ids: a committed copy wins over a spool copy (ADR 0006)
  private overlay = new Map<string, Entry[]>(); // the spool's records not committed yet, per file
  private timer?: NodeJS.Timeout;
  private running = false;
  private again = false;
  private dirty = { packs: true, spool: true }; // which folder a watcher saw change
  private disposed = false;
  private watchers: vscode.FileSystemWatcher[] = [];
  private spool = '';

  // Where the extension writes this repository's person records; undefined until the git dir is resolved.
  get personDir(): string | undefined {
    return this.spool ? join(this.spool, 'person') : undefined;
  }

  constructor(
    readonly root: string,
    gitDir: string,
    private onChange: () => void,
  ) {
    // Local record folders: realpath, as capture does, so symlinked git dirs name the same folder.
    const packDir = join(root, PACK_DIR);
    void Promise.all([realpath(gitDir).catch(() => gitDir), linkedOnWindows(root, packDir)]).then(([real, linked]) => {
      if (this.disposed) return;
      const spool = join(real, 'whoprompted');
      this.spool = spool;
      const watch = (dir: string, glob: string, kind: 'packs' | 'spool') => {
        const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(dir), glob));
        const fired = () => {
          this.dirty[kind] = true;
          this.schedule();
        };
        w.onDidCreate(fired);
        w.onDidChange(fired);
        w.onDidDelete(fired);
        this.watchers.push(w);
      };
      if (!linked) watch(packDir, '*.jsonl', 'packs');
      watch(spool, '**/*.json', 'spool'); // pending/, inflight/<pack>/ and person/; the folder may not exist yet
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
    } while (this.again && !this.disposed);
    this.running = false;
    if (!this.disposed) this.onChange();
  }

  private async load() {
    const { packs, spool } = this.dirty;
    this.dirty = { packs: false, spool: false };
    const pause = slicer();
    let committed = this.committed;
    let ids = this.ids;
    const changed = new Set<string>(); // files whose committed list changed
    let touched = false; // a pack or spool file was added, changed or removed

    if (packs) {
      const dir = join(this.root, PACK_DIR);
      // Windows: neither a linked folder nor a linked pack is opened (see linkedOnWindows).
      const found = (await linkedOnWindows(this.root, dir)) ? [] : await readdir(dir, { withFileTypes: true }).catch(() => []);
      const files = found
        .filter((d) => d.name.endsWith('.jsonl') && !(win && d.isSymbolicLink()))
        .map((d) => d.name)
        .sort()
        .map((n) => join(dir, n));
      const next = await refresh(this.packs, files, fromPack, MAX_PACK_BYTES, pause);
      if (next) {
        this.packs = next;
        touched = true;
        // Rebuilt whole from the cached records, never patched: the first pack by name wins a duplicate id.
        ids = new Set();
        committed = new Map();
        for (const s of next.values())
          for (const r of s.recs) {
            await pause();
            if (ids.has(r.id)) continue;
            ids.add(r.id);
            for (const [f, e] of r.items) push(committed, f, e);
          }
        for (const [f, list] of committed) {
          await pause();
          trim(list);
          const old = this.committed.get(f);
          if (sameList(old, list)) committed.set(f, old!);
          else changed.add(f);
        }
        for (const f of this.committed.keys()) if (!committed.has(f)) changed.add(f);
      }
    }
    if (spool) {
      const list = (dir: string) => names(dir).then((l) => l.filter((n) => n.endsWith('.json') && !n.startsWith('.')).map((n) => join(dir, n)));
      const files = await list(join(this.spool, 'pending'));
      for (const d of await names(join(this.spool, 'inflight'))) files.push(...(await list(join(this.spool, 'inflight', d))));
      const next = await refresh(this.spoolFiles, files, fromPending, Infinity, pause);
      if (next) {
        this.spoolFiles = next;
        touched = true;
      }
      const person = await refresh(this.personFiles, await list(join(this.spool, 'person')), fromPerson, MAX_PACK_BYTES, pause);
      if (person) {
        this.personFiles = person;
        touched = true;
      }
    }
    if (this.disposed || !touched) return;

    // From here nothing waits: the overlay, the view and the swap happen in one task.
    const overlay = new Map<string, Entry[]>();
    const taken = new Set<string>();
    const transcripts = new Set<string>();
    for (const s of [...this.spoolFiles.values(), ...this.personFiles.values()])
      for (const r of s.recs) {
        if (ids.has(r.id) || taken.has(r.id)) continue;
        taken.add(r.id);
        for (const [f, e] of r.items) {
          push(overlay, f, e);
          const t = e.pending && hookAgent(e.tool)?.transcript?.(e.pending);
          if (t) transcripts.add(t);
        }
      }
    keepTranscripts(this, transcripts);
    const dirty = new Set(changed);
    for (const f of new Set([...this.overlay.keys(), ...overlay.keys()])) if (!sameList(this.overlay.get(f), overlay.get(f))) dirty.add(f);
    const index = new Map(this.index);
    for (const f of dirty) {
      const c = committed.get(f);
      const o = overlay.get(f);
      const list = o ? trim([...(c ?? []), ...o]) : c; // a file with no spool record shares the committed array
      if (list) index.set(f, list);
      else index.delete(f);
    }
    this.committed = committed;
    this.ids = ids;
    this.overlay = overlay;
    this.index = index;
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    this.watchers.forEach((w) => w.dispose());
    keepTranscripts(this, new Set());
  }
}

// Is `p` the folder `root` or inside it? Text comparison: a wrong "no" only releases a repository, which loads again on its next file.
const within = (p: string, root: string) => {
  const r = relative(root, p);
  return r === '' || (r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r));
};

export class Store implements vscode.Disposable {
  private repos = new Map<string, Repo>();
  private emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;

  // shortcut: .git appearing after a repo is loaded is noticed only after a reload; fine until #4/harden.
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

  // Release a repository with no workspace folder at or under its root and no open document in it (ADR 0026). `closing` is a document
  // whose close event is firing. Opening one of its files later loads it again.
  release(closing?: vscode.TextDocument) {
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    const docs = vscode.workspace.textDocuments.filter((d) => d.uri.toString() !== closing?.uri.toString()).map((d) => d.uri.fsPath);
    for (const [root, repo] of this.repos)
      if (!folders.some((f) => within(f, root)) && !docs.some((d) => within(d, root))) {
        repo.dispose();
        this.repos.delete(root);
      }
  }

  dispose() {
    this.repos.forEach((r) => r.dispose());
    this.emitter.dispose();
  }
}

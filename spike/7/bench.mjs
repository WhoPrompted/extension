// Spike #7 timing harness. Never merged. Times `dist/hook.js` capture the way an agent starts it: a new process per edit, start to exit
// (monotonic clock), stdin piped. Every hook run must leave one spool record; a cell reports how many it wrote.
// Usage: node bench.mjs --state <label> --runs 100 --nodes 18=<node>,lts=<node> [--editors editors.json] --out results.json
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values: a } = parseArgs({ options: { state: { type: 'string' }, runs: { type: 'string', default: '100' }, nodes: { type: 'string' }, editors: { type: 'string' }, out: { type: 'string' }, only: { type: 'string' } } });
const N = Number(a.runs);
const win = process.platform === 'win32';
const nodes = Object.fromEntries(a.nodes.split(',').map((p) => p.split('=')));
const editors = a.editors && existsSync(a.editors) ? JSON.parse(readFileSync(a.editors, 'utf8')) : {};
const HOOK_SRC = resolve('dist', 'hook.js');
const base = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'wp7-'));
const fwd = (p) => p.replace(/\\/g, '/'); // the form windowsPlan writes into hook lines

// ---- fixture: one repo, two files, two event shapes (AC1 "two cases") ----
const root = join(base, 'repo');
mkdirSync(join(root, 'src'), { recursive: true });
const git = (...args) => execFileSync('git', ['-c', 'user.name=spike', '-c', 'user.email=spike@example.com', ...args], { cwd: root, stdio: 'ignore' });
git('init', '-q', '-b', 'main');
const lines = (n) => Array.from({ length: n }, (_, i) => `const value${i + 1} = compute(${i + 1}); // line ${i + 1}`);
const e300 = join(root, 'src', 'e300.ts');
const w5000 = join(root, 'src', 'w5000.ts');
const text300 = lines(300).join('\n') + '\n';
const text5000 = lines(5000).join('\n') + '\n';
writeFileSync(e300, text300);
writeFileSync(w5000, text5000);
const L = lines(300);
const event = {
  edit300: (id) => ({
    hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_use_id: id, session_id: '11111111-2222-3333-4444-555555555555', transcript_path: '',
    tool_input: { file_path: e300, old_string: 'x', new_string: 'y' },
    // An Edit of five lines (150-154) with three lines of context each side, as Claude Code reports it; originalFile is the whole file.
    tool_response: { filePath: e300, originalFile: text300, structuredPatch: [{ oldStart: 147, oldLines: 3, newStart: 147, newLines: 11, lines: [...L.slice(146, 149).map((l) => ' ' + l), ...L.slice(149, 154).map((l) => '+' + l), ...L.slice(154, 157).map((l) => ' ' + l)] }] },
  }),
  write5000: (id) => ({
    hook_event_name: 'PostToolUse', tool_name: 'Write', tool_use_id: id, session_id: '11111111-2222-3333-4444-555555555555', transcript_path: '',
    tool_input: { file_path: w5000, content: text5000 },
    tool_response: { type: 'create', filePath: w5000, content: text5000, structuredPatch: [], originalFile: null },
  }),
};
const pendingDir = join(root, '.git', 'whoprompted', 'pending');
const spooled = () => (existsSync(pendingDir) ? readdirSync(pendingDir).filter((f) => f.endsWith('.json')).length : 0);

// ---- timing ----
const once = (file, args, { input = '', env = process.env } = {}) =>
  new Promise((done) => {
    const t0 = process.hrtime.bigint();
    const c = spawn(file, args, { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = 0;
    let err = 0;
    c.stdout.on('data', (d) => (out += d.length));
    c.stderr.on('data', (d) => (err += d.length));
    c.stdin.on('error', () => {}); // the child may exit before reading
    c.stdin.end(input);
    const timer = setTimeout(() => c.kill(), 30_000);
    const end = (code) => (clearTimeout(timer), done({ ms: Number(process.hrtime.bigint() - t0) / 1e6, code, out, err }));
    c.on('error', (e) => end('spawn-error:' + e.code));
    c.on('close', (code) => end(code));
  });

const pct = (s, p) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
const results = [];
async function cell(id, desc, file, args, { kase, env, expectRecord = false } = {}) {
  if (a.only && !id.includes(a.only)) return;
  const before = spooled();
  const times = [];
  const codes = {};
  let noisy = 0;
  for (let i = 0; i < N; i++) {
    const input = kase ? JSON.stringify(event[kase](`toolu_${id.replace(/\W/g, '_')}_${i}`)) : '';
    const r = await once(file, args, { input, env });
    times.push(r.ms);
    codes[r.code] = (codes[r.code] || 0) + 1;
    if (r.out || r.err) noisy++;
  }
  const s = [...times].sort((x, y) => x - y);
  const under = s.filter((t) => t < 50).length;
  const row = {
    id, desc, state: a.state, os: process.platform, runs: N, first_ms: +times[0].toFixed(1), median_ms: +pct(s, 0.5).toFixed(1), p95_ms: +pct(s, 0.95).toFixed(1), max_ms: +s[s.length - 1].toFixed(1),
    under50: under, pass: under >= Math.ceil(0.95 * N), exit_codes: codes, runs_with_output: noisy,
    ...(expectRecord ? { records_written: spooled() - before } : {}),
    command: [file, ...args].join(' ').slice(0, 400), times: times.map((t) => +t.toFixed(1)),
  };
  results.push(row);
  console.log(`${id.padEnd(46)} med ${String(row.median_ms).padStart(7)}  p95 ${String(row.p95_ms).padStart(7)}  max ${String(row.max_ms).padStart(7)}  <50ms ${under}/${N}  ${row.pass ? 'PASS' : 'fail'}  codes ${JSON.stringify(codes)}${expectRecord ? '  records ' + row.records_written : ''}${noisy ? '  OUTPUT ' + noisy : ''}`);
}

// ---- shells and the command line each one is given (the exact lines go into the finding) ----
const gitBash = [process.env.GIT_BASH, 'C:\\Program Files\\Git\\bin\\bash.exe'].find((p) => p && existsSync(p));
const sh = win
  ? [
      { name: 'gitbash', file: gitBash, args: (c) => ['-c', c], line: (n, h) => `"${fwd(n)}" "${fwd(h)}"`, noop: ':' },
      // the form the POSIX installer writes (hookLine in src/extension/install.ts)
      { name: 'gitbash-guarded', file: gitBash, args: (c) => ['-c', c], line: (n, h) => `[ -f "${fwd(h)}" ] && [ -x "${fwd(n)}" ] && "${fwd(n)}" "${fwd(h)}" || true`, noop: ':' },
      { name: 'powershell5', file: 'powershell.exe', args: (c) => ['-NoProfile', '-NonInteractive', '-Command', c], line: (n, h) => `& "${n}" "${h}"`, noop: '$null' },
      { name: 'pwsh7', file: 'pwsh.exe', args: (c) => ['-NoProfile', '-NonInteractive', '-Command', c], line: (n, h) => `& "${n}" "${h}"`, noop: '$null' },
    ]
  : [
      { name: 'sh', file: '/bin/sh', args: (c) => ['-c', c], line: (n, h) => `"${n}" "${h}"`, noop: ':' },
      { name: 'sh-guarded', file: '/bin/sh', args: (c) => ['-c', c], line: (n, h) => `[ -f "${h}" ] && [ -x "${n}" ] && "${n}" "${h}" || true`, noop: ':' },
    ];
const floor = win ? 'C:\\Windows\\System32\\hostname.exe' : '/usr/bin/true';
const emptyJs = join(base, 'empty.js');
writeFileSync(emptyJs, '');
// A fresh copy of hook.js per cell: the first run of each cell is the first time the antivirus sees that file, and it counts.
let copies = 0;
const freshHook = () => {
  const d = join(base, 'hook' + copies++);
  mkdirSync(d);
  copyFileSync(HOOK_SRC, join(d, 'hook.js'));
  return join(d, 'hook.js');
};

console.log(`state=${a.state} runs=${N} platform=${process.platform} shells=${sh.map((s) => s.name)} nodes=${JSON.stringify(nodes)}`);

// Parts, alone
await cell(`floor/${fwd(floor).split('/').pop()}`, 'small native OS executable started directly', floor, []);
for (const s of sh) {
  if (!s.file) console.log('shell missing:', s.name);
  else if (!s.name.endsWith('guarded')) await cell(`shell-noop/${s.name}`, `${s.name} running a no-op`, s.file, s.args(s.noop));
}
for (const [nv, node] of Object.entries(nodes)) await cell(`node-empty/${nv}`, 'Node.js starting an empty script', node, [emptyJs]);

// The full path, as an agent starts it, per Node, per case
for (const [nv, node] of Object.entries(nodes)) {
  for (const kase of ['edit300', 'write5000']) {
    await cell(`exec-form/node${nv}/${kase}`, 'hook started with no shell (command + args)', node, [freshHook()], { kase, expectRecord: true });
    for (const s of sh) {
      if (!s.file) continue;
      const hook = freshHook();
      await cell(`full/${s.name}/node${nv}/${kase}`, `${s.name} -> node ${nv} -> hook`, s.file, s.args(s.line(node, hook)), { kase, expectRecord: true });
    }
  }
}

// No Node: the editor's own executable as the script host. PATH holds only OS directories, and the harness proves node is not on it.
const sysPath = win ? 'C:\\Windows\\System32;C:\\Windows' : '/usr/bin:/bin';
const noNode = { ...process.env, PATH: sysPath, Path: sysPath, ELECTRON_RUN_AS_NODE: '1' };
try {
  execFileSync(win ? 'where.exe' : 'which', ['node'], { env: noNode, stdio: 'pipe' });
  console.log('WARNING: node is still on the no-Node PATH');
  results.push({ id: 'no-node-path-check', error: 'node found on the stripped PATH' });
} catch {
  console.log('no-Node PATH check: node is not found on', sysPath);
}
for (const [name, ed] of Object.entries(editors)) {
  if (!ed.exe) continue;
  for (const kase of ['edit300', 'write5000']) await cell(`editor/${name}/${kase}`, `${name} executable as Node (ELECTRON_RUN_AS_NODE=1)`, ed.exe, [freshHook()], { kase, env: noNode, expectRecord: true });
}

mkdirSync(dirname(a.out), { recursive: true });
writeFileSync(a.out, JSON.stringify({ state: a.state, runs: N, node_versions: nodes, results }, null, 1));
const md = ['| cell | median | p95 | max | first | <50 ms | pass | records |', '|---|---|---|---|---|---|---|---|', ...results.filter((r) => r.id !== 'no-node-path-check').map((r) => `| ${r.id} | ${r.median_ms} | ${r.p95_ms} | ${r.max_ms} | ${r.first_ms} | ${r.under50}/${r.runs} | ${r.pass ? 'pass' : 'FAIL'} | ${r.records_written ?? ''} |`)].join('\n');
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${process.platform} ${a.state}\n\n${md}\n`, { flag: 'a' });

#!/usr/bin/env node
// Secret scan. Dependency-free on purpose: this is the ONLY secret guard on private repos where
// GitHub secret scanning is unavailable (free plan), and a cheap extra guard everywhere else.
//
// Modes
//   (no args, stdin JSON)  PreToolUse hook: if the Bash command is a `git commit`, scan everything
//                          not yet committed (staged + unstaged + untracked). Exit 2 blocks the call.
//   --tree                 scan every tracked + untracked-not-ignored file (used by run-checks and CI)
//   --staged               scan only the staged diff
// Opt out per line with the marker  secret-scan:allow   (use sparingly, explain why in the PR).
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
};

try {
  const cfg = JSON.parse(readFileSync(join(root, '.claude/checks.json'), 'utf8'));
  if (cfg.secretScan === false) process.exit(0);
} catch {
  /* default: on */
}

const PATTERNS = [
  ['AWS access key id', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['GitHub fine-grained token', /\bgithub_pat_[A-Za-z0-9_]{50,}\b/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/],
  ['OpenAI-style API key', /\bsk-(proj-)?[A-Za-z0-9_-]{32,}\b/],
  ['Stripe live key', /\b(sk|rk)_live_[A-Za-z0-9]{16,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Cloudflare-style token', /\bcf[a-z]*_[A-Za-z0-9_-]{36,}\b/i],
  ['Private key block', /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY( BLOCK)?-----/],
  ['Hardcoded credential', /\b(secret|token|passw(or)?d|api[_-]?key|private[_-]?key)\b['"]?\s*[:=]\s*['"][^'"\s$<{][^'"\s]{15,}['"]/i],
];
const BAD_FILES = [/(^|\/)\.env(\.(?!example$|sample$|template$)[^/]*)?$/, /(^|\/)id_(rsa|ed25519|ecdsa)$/, /\.(pem|p12|pfx|keystore)$/, /(^|\/)\.dev\.vars$/];
const SKIP_FILE = /(^|\/)(node_modules|dist|build|target|\.git|\.astro|\.wrangler)\/|\.(png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|zip|gz|lock|svg)$|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock)$/;

const findings = [];
const scanText = (file, text, lineBase = 0) => {
  text.split('\n').forEach((line, i) => {
    if (line.includes('secret-scan:allow') || line.length > 2000) return;
    for (const [name, re] of PATTERNS) {
      if (re.test(line)) {
        findings.push(`${file}:${lineBase + i + 1}  ${name}`);
        break;
      }
    }
  });
};
const scanFileList = (files) => {
  for (const f of files) {
    if (!f || SKIP_FILE.test(f)) continue;
    if (BAD_FILES.some((re) => re.test(f)) && existsSync(join(root, f))) findings.push(`${f}  sensitive file should not be committed`);
    const p = join(root, f);
    try {
      if (!existsSync(p) || statSync(p).size > 2_000_000) continue;
      scanText(f, readFileSync(p, 'utf8'));
    } catch {
      /* unreadable or binary */
    }
  }
};
const scanDiff = (diff) => {
  let file = '?';
  let n = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) file = line.slice(6);
    else if (line.startsWith('@@')) n = Number((/\+(\d+)/.exec(line) || [0, 1])[1]) - 1;
    else if (line.startsWith('+') && !line.startsWith('+++')) {
      n++;
      if (!SKIP_FILE.test(file)) scanText(file, line.slice(1), n - 1);
    } else if (!line.startsWith('-')) n++;
  }
};

const arg = process.argv[2];
let blockingHook = false;

const walkFiles = (dir, base = dir, out = []) => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkFiles(p, base, out);
    else out.push(p.slice(base.length + 1));
  }
  return out;
};

if (arg === '--walk') {
  // Filesystem walk for trees that are not git repos (e.g. a generated template before its first commit).
  scanFileList(walkFiles(root));
} else if (arg === '--tree') {
  const listed = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean);
  scanFileList(listed.length ? listed : walkFiles(root));
} else if (arg === '--staged') {
  scanDiff(git('diff', '--cached', '-U0', '--no-color'));
  scanFileList(git('diff', '--cached', '--name-only').split('\n'));
} else {
  let input = '';
  try {
    input = readFileSync(0, 'utf8');
  } catch {
    process.exit(0);
  }
  let cmd = '';
  try {
    cmd = JSON.parse(input)?.tool_input?.command || '';
  } catch {
    process.exit(0);
  }
  if (!/\bgit\s+(?:-[^\s]+\s+)*commit\b/.test(cmd)) process.exit(0);
  blockingHook = true;
  // Everything not yet committed: covers `git add . && git commit` chains and `commit -a`.
  scanDiff(git('diff', '--cached', '-U0', '--no-color'));
  scanDiff(git('diff', '-U0', '--no-color'));
  scanFileList(git('ls-files', '-z', '--others', '--exclude-standard').split('\0'));
  scanFileList(git('diff', '--cached', '--name-only').split('\n'));
}

if (!findings.length) process.exit(0);

const unique = [...new Set(findings)].slice(0, 25);
const msg = `secret-scan: ${unique.length} possible secret(s). Not committing.\n  ${unique.join('\n  ')}\n` +
  'Remove or rotate them and load from the environment. If a hit is a false positive, add the marker  secret-scan:allow  on that line.';
if (blockingHook) {
  console.error(msg);
  process.exit(2); // PreToolUse: exit 2 blocks the tool call and shows stderr to Claude
}
console.error(msg);
process.exit(1);

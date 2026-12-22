// 1.2 share step: sharing in sparse checkouts (#50), record rename (#56), a failed git call leaves the records alone (PR #140), a scratch index (#69),
// and the Write fast path (#70). The sparse and scratch-index cases run the real built hook.js under real `git commit` (as the installed pre-commit hook does);
// the rename and failure cases call share() in a repository, as share.test.ts does.
import './setup';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { capture } from '../src/hooks/capture';
import { share } from '../src/hooks/share';
import { hash, lineHash } from '../src/hooks/spool';
import { event, git, node, put, repo, tmp, tryGit } from './helpers';

const HOOK = join(resolve(__dirname, '..'), 'dist', 'hook.js');
assert.ok(existsSync(HOOK), 'dist/hook.js is missing: run `npm run build` first (npm test does)');

const spoolOf = (root: string, sub: string) => (existsSync(join(root, '.git', 'whoprompted', sub)) ? readdirSync(join(root, '.git', 'whoprompted', sub)) : []);
const packFiles = (root: string) => (existsSync(join(root, '.agent-trace')) ? readdirSync(join(root, '.agent-trace')).filter((n) => n.endsWith('.jsonl')) : []);
const packRecords = (root: string) =>
  packFiles(root).flatMap((n) =>
    readFileSync(join(root, '.agent-trace', n), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l)),
  );
const packPaths = (root: string) => packRecords(root).flatMap((r) => r.files.map((f: { path: string }) => f.path));
const inRepo = <T>(root: string, fn: () => T): T => {
  const old = process.cwd();
  process.chdir(root);
  try {
    return fn();
  } finally {
    process.chdir(old);
  }
};
let seq = 0;
/** An edit as the agent makes it: the file is written, the hook captures it into the spool. */
function edit(root: string, name: string, text: string) {
  put(join(root, name), text);
  capture(event({ tool: 'Write', file: join(root, name), create: true, content: text, toolUseId: `toolu_v12_${++seq}` }));
}
/** A pre-commit script that runs the real share step, as the installed git hook does. */
function sharingRepo(files?: Record<string, string>) {
  const root = repo(files);
  const hook = join(root, '.git', 'hooks', 'pre-commit');
  put(hook, `#!/bin/sh\n"${process.execPath}" "${HOOK}" share || true\n`);
  chmodSync(hook, 0o755);
  return root;
}
const captureWrite = (root: string, name: string, text: string) => {
  put(join(root, name), text);
  const r = node(HOOK, [], { cwd: root, input: JSON.stringify(event({ tool: 'Write', file: join(root, name), create: true, content: text, toolUseId: `toolu_e2e_${++seq}` })) });
  assert.equal(r.status, 0);
};
const tree = (root: string, rev = 'HEAD') => git(root, 'ls-tree', '-r', '--name-only', rev, '--', '.agent-trace');
const inflight = (root: string) => spoolOf(root, 'inflight');

describe('sharing in a sparse checkout (#50)', () => {
  const FILES = { 'README.md': 'hi\n', 'src/b.ts': 'old\n', 'docs/c.md': 'doc\n' };
  const modes: [string, (root: string) => void][] = [
    ['cone', (r) => (git(r, 'sparse-checkout', 'init', '--cone'), git(r, 'sparse-checkout', 'set', 'src'))],
    ['cone with a sparse index', (r) => (git(r, 'sparse-checkout', 'init', '--cone', '--sparse-index'), git(r, 'sparse-checkout', 'set', 'src'))],
    ['non-cone', (r) => git(r, 'sparse-checkout', 'set', '--no-cone', '/README.md', '/src/')],
  ];
  for (const [mode, enable] of modes) {
    test(`${mode}: the commit holds the pack, the sparse definition and git settings are unchanged, nothing else is added, a full clone sees the pack (AC1, AC4)`, () => {
      const root = sharingRepo(FILES);
      enable(root);
      assert.equal(existsSync(join(root, 'docs')), false, 'the checkout really is sparse');
      const defBefore = readFileSync(join(root, '.git', 'info', 'sparse-checkout'), 'utf8');
      const cfgBefore = git(root, 'config', '--local', '--list');
      captureWrite(root, 'src/b.ts', 'new\n');
      git(root, 'add', 'src/b.ts');
      git(root, 'commit', '-q', '-m', 'edit');
      assert.deepEqual(git(root, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort(), [...tree(root).split('\n'), 'src/b.ts'].sort());
      assert.match(tree(root), /^\.agent-trace\/.+\.jsonl$/);
      assert.equal(readFileSync(join(root, '.git', 'info', 'sparse-checkout'), 'utf8'), defBefore);
      assert.equal(git(root, 'config', '--local', '--list'), cfgBefore);
      assert.equal(existsSync(join(root, 'docs')), false, 'no other folder was checked out');
      const clone = tmp('clone');
      git(clone, 'clone', '-q', root, 'full');
      assert.ok(readdirSync(join(clone, 'full', '.agent-trace')).some((n) => n.endsWith('.jsonl')));
      git(root, 'commit', '-q', '--allow-empty', '-m', 'next');
      assert.deepEqual(inflight(root), [], 'the next hook run has nothing to keep');
      assert.equal(tree(root), tree(root, 'HEAD~1'));
    });

    test(`${mode}: git commit <path>, then a plain commit, keeps the pack (AC2)`, () => {
      const root = sharingRepo(FILES);
      enable(root);
      captureWrite(root, 'src/b.ts', 'new\n');
      git(root, 'commit', '-q', '-m', 'partial', 'src/b.ts');
      const pack = tree(root);
      assert.match(pack, /\.jsonl$/);
      put(join(root, 'README.md'), 'changed\n');
      git(root, 'add', 'README.md');
      git(root, 'commit', '-q', '-m', 'plain');
      assert.equal(tree(root), pack, 'the next commit did not delete it');
      assert.deepEqual(inflight(root), []);
    });
  }

  test('records left pending are shared by the next commit that includes their file; nothing is shared for files not in the commit (AC3)', () => {
    const root = sharingRepo(FILES);
    git(root, 'sparse-checkout', 'init', '--cone');
    git(root, 'sparse-checkout', 'set', 'src');
    captureWrite(root, 'src/b.ts', 'new\n');
    put(join(root, 'README.md'), 'readme edit\n');
    git(root, 'add', 'README.md');
    git(root, 'commit', '-q', '-m', 'only the readme');
    assert.equal(tree(root), '', 'nothing for a file that is not in the commit');
    assert.equal(spoolOf(root, 'pending').length, 1, 'the record waits');
    git(root, 'add', 'src/b.ts');
    git(root, 'commit', '-q', '-m', 'now the source');
    assert.match(tree(root), /\.jsonl$/);
    assert.deepEqual(spoolOf(root, 'pending'), []);
  });

  test('a full checkout and a sparse checkout that includes the folder share as before (AC5)', () => {
    const full = sharingRepo(FILES);
    captureWrite(full, 'src/b.ts', 'new\n');
    git(full, 'add', 'src/b.ts');
    git(full, 'commit', '-q', '-m', 'edit');
    assert.match(tree(full), /\.jsonl$/);
    const incl = sharingRepo(FILES);
    git(incl, 'sparse-checkout', 'init', '--cone');
    git(incl, 'sparse-checkout', 'set', 'src', '.agent-trace');
    captureWrite(incl, 'src/b.ts', 'new\n');
    git(incl, 'add', 'src/b.ts');
    git(incl, 'commit', '-q', '-m', 'edit');
    assert.match(tree(incl), /\.jsonl$/);
    assert.equal(git(incl, 'status', '--porcelain'), '');
  });

  test('the pack cannot be staged (the index is locked): the hook prints nothing, the commit step is not blocked, no pack is left, the records stay and a later run shares them (AC6)', () => {
    const root = repo(FILES);
    git(root, 'sparse-checkout', 'init', '--cone');
    git(root, 'sparse-checkout', 'set', 'src');
    edit(root, 'src/b.ts', 'new\n');
    git(root, 'add', 'src/b.ts');
    put(join(root, '.git', 'index.lock'), '');
    inRepo(root, share); // never throws
    assert.deepEqual(packFiles(root), [], 'no pack is left behind');
    assert.equal(spoolOf(root, 'pending').length, 1);
    assert.deepEqual(inflight(root), []);
    rmSync(join(root, '.git', 'index.lock'));
    inRepo(root, share);
    assert.equal(packFiles(root).length, 1);
    assert.match(git(root, 'ls-files', '--cached', '--', '.agent-trace'), /\.jsonl$/);
  });
});

describe('a record follows a rename git recognises in the same commit (#56)', () => {
  const renameRepo = (extra: Record<string, string> = {}) => repo({ 'a.ts': 'first\nsecond\n', 'b.ts': 'bee\nbee2\n', ...extra });

  test('edit, rename, commit together: the pack names the new file; the old name keeps nothing (AC1)', () => {
    const root = renameRepo({ 'lib/x.ts': 'x\n' });
    edit(root, 'a.ts', 'first\nsecond\nagent line\n');
    git(root, 'mv', 'a.ts', 'lib/a.ts');
    inRepo(root, share);
    assert.deepEqual(packPaths(root), ['lib/a.ts']);
    assert.deepEqual(spoolOf(root, 'pending'), []);
    git(root, 'commit', '-q', '-m', 'rename');
    assert.match(git(root, 'ls-files', '--', '.agent-trace'), /\.jsonl$/);
    const clone = tmp('clone');
    git(clone, 'clone', '-q', root, 'c');
    assert.ok(readdirSync(join(clone, 'c', '.agent-trace')).length);
  });

  test('several files in one commit, a renamed folder and a case-only rename each get their own record; git rename settings do not matter (AC2, AC3)', () => {
    for (const renames of ['true', 'false', 'copies']) {
      const root = renameRepo({ 'old/one.ts': 'one\none more\n', 'old/two.ts': 'two\ntwo more\n', 'Case.ts': 'case\ncase more\n' });
      git(root, 'config', 'diff.renames', renames);
      git(root, 'config', 'diff.renameLimit', '1');
      edit(root, 'old/one.ts', 'one\none more\nA\n');
      edit(root, 'old/two.ts', 'two\ntwo more\nB\n');
      edit(root, 'a.ts', 'first\nsecond\nC\n');
      edit(root, 'Case.ts', 'case\ncase more\nD\n');
      git(root, 'mv', 'old', 'new');
      git(root, 'mv', 'a.ts', 'moved.ts');
      git(root, 'mv', 'Case.ts', 'case-tmp.ts');
      git(root, 'mv', 'case-tmp.ts', 'case.ts');
      inRepo(root, share);
      assert.deepEqual(packPaths(root).sort(), ['case.ts', 'moved.ts', 'new/one.ts', 'new/two.ts'], renames);
      assert.deepEqual(spoolOf(root, 'pending'), [], renames);
    }
  });

  test('names with a space, a newline-free unicode letter or a quote are shared under their real new name (git is read with -z, never quoted)', () => {
    const root = renameRepo({ 'sp ace/\u00e9t\u00e9.ts': 'one\ntwo\n', "q'uote.ts": 'one\ntwo\n' });
    edit(root, 'sp ace/\u00e9t\u00e9.ts', 'one\ntwo\nagent\n');
    edit(root, "q'uote.ts", 'one\ntwo\nagent\n');
    git(root, 'mv', 'sp ace/\u00e9t\u00e9.ts', 'sp ace/\u00fcber \u65e5\u672c.ts');
    git(root, 'mv', "q'uote.ts", 'dq"uote.ts');
    inRepo(root, share);
    assert.deepEqual(packPaths(root).sort(), ['dq"uote.ts', 'sp ace/\u00fcber \u65e5\u672c.ts']);
    assert.deepEqual(spoolOf(root, 'pending'), []);
  });

  test('the old name exists again on disk: its records stay with the old name, and are shared when that file is committed (AC4)', () => {
    const root = renameRepo();
    edit(root, 'a.ts', 'first\nsecond\nagent\n');
    git(root, 'mv', 'a.ts', 'moved.ts');
    put(join(root, 'a.ts'), 'a brand new file\n'); // created again, not staged
    inRepo(root, share);
    assert.deepEqual(packFiles(root), []);
    assert.equal(spoolOf(root, 'pending').length, 1);
    // the new a.ts is a different file, but the record belongs to the name a.ts, as it did before
    git(root, 'add', 'a.ts');
    inRepo(root, share);
    assert.deepEqual(packPaths(root), ['a.ts']);
  });

  // The old name's parent folder is replaced by a link to a folder outside the repository (a junction on Windows, so no skip is needed).
  for (const [label, outsideHasFile] of [
    ['holds the same name', true],
    ['does not hold the name', false],
  ] as const) {
    test(`the parent folder of the old name becomes a link to an outside folder that ${label}: the records follow the rename (#151)`, () => {
      const root = renameRepo({ 'dir/file.ts': 'one\ntwo\n' });
      edit(root, 'dir/file.ts', 'one\ntwo\nagent\n');
      git(root, 'mv', 'dir/file.ts', 'moved.ts');
      rmSync(join(root, 'dir'), { recursive: true, force: true });
      const outside = tmp('outside');
      if (outsideHasFile) put(join(outside, 'file.ts'), 'outside\n');
      symlinkSync(outside, join(root, 'dir'), 'junction');
      inRepo(root, share);
      assert.deepEqual(packPaths(root), ['moved.ts']);
      assert.deepEqual(spoolOf(root, 'pending'), []);
    });
  }

  test('a deleted file, a removal and an addition in separate commits, and a mostly rewritten file keep their records (AC5, AC7)', () => {
    const root = renameRepo();
    edit(root, 'a.ts', 'first\nsecond\nagent\n');
    git(root, 'rm', '-q', '-f', 'a.ts');
    inRepo(root, share);
    assert.deepEqual(packFiles(root), [], 'deleted');
    git(root, 'commit', '-q', '-m', 'delete');
    put(join(root, 'moved.ts'), 'first\nsecond\nagent\n');
    git(root, 'add', 'moved.ts');
    inRepo(root, share);
    assert.deepEqual(packFiles(root), [], 'the addition is in another commit: not a rename');
    assert.equal(spoolOf(root, 'pending').length, 1, 'kept, never expired');
    // the file comes back with those lines (restore from history): the next commit of that file shares it
    git(root, 'checkout', '-q', 'HEAD~1', '--', 'a.ts');
    put(join(root, 'a.ts'), 'first\nsecond\nagent\n');
    git(root, 'add', 'a.ts');
    inRepo(root, share);
    assert.deepEqual(packPaths(root), ['a.ts']);
    assert.deepEqual(spoolOf(root, 'pending'), []);
  });

  test('a commit that is aborted: no record is lost; a rename made after that gives the pack its new name (AC6, AC8)', () => {
    const root = renameRepo();
    edit(root, 'a.ts', 'first\nsecond\nagent\n');
    git(root, 'mv', 'a.ts', 'b2.ts');
    inRepo(root, share);
    assert.deepEqual(packPaths(root), ['b2.ts']);
    // the commit is abandoned, the file is moved again, and a commit is tried once more
    git(root, 'mv', 'b2.ts', 'c2.ts');
    inRepo(root, share);
    assert.equal(packFiles(root).length, 1, 'the unused pack was made again, not added to');
    assert.deepEqual(packPaths(root), ['c2.ts']);
    assert.deepEqual(git(root, 'ls-files', '--', '.agent-trace').split('\n').filter(Boolean).length, 1);
    git(root, 'commit', '-q', '-m', 'finally');
    inRepo(root, share);
    assert.deepEqual(inflight(root), []);
    assert.deepEqual(spoolOf(root, 'pending'), []);
  });

  test('an aborted commit with the same name: the staged pack is kept as it is (AC8: only a pack naming an unstaged file is made again)', () => {
    const root = renameRepo();
    edit(root, 'a.ts', 'first\nsecond\nagent\n');
    git(root, 'add', 'a.ts');
    inRepo(root, share);
    const before = packFiles(root);
    inRepo(root, share);
    assert.deepEqual(packFiles(root), before);
  });
});

describe('a failed git call in the share step leaves everything alone (PR #140)', () => {
  /** A `git` on PATH that fails for the given sub-command words and delegates all else to the real git. */
  function failing(words: string[], fn: () => void) {
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const dir = tmp('failgit');
    const checks = words.map((w) => `case " $* " in *" ${w} "*) ;; *) match=0;; esac`).join('\n');
    writeFileSync(join(dir, 'git'), `#!/bin/sh\nmatch=1\n${checks}\nif [ $match = 1 ]; then exit 1; fi\nexec "${real}" "$@"\n`);
    chmodSync(join(dir, 'git'), 0o755);
    const saved = process.env.PATH;
    process.env.PATH = `${dir}:${saved}`;
    try {
      fn();
    } finally {
      process.env.PATH = saved;
    }
  }

  test('git cannot list the commit: nothing is packed, no record is moved, nothing is printed, share does not throw', () => {
    const root = repo({ 'a.ts': 'x\n' });
    edit(root, 'a.ts', 'x\ny\n');
    git(root, 'add', 'a.ts');
    const pending = spoolOf(root, 'pending');
    failing(['diff', '--no-renames'], () => inRepo(root, share));
    assert.deepEqual(packFiles(root), []);
    assert.deepEqual(spoolOf(root, 'pending'), pending);
    assert.deepEqual(inflight(root), []);
    inRepo(root, share); // git works again: the records go out
    assert.equal(packFiles(root).length, 1);
  });

  test('git cannot read a staged pack that is waiting for its commit: the pack and its records stay (no duplicate, nothing lost)', () => {
    const root = repo({ 'a.ts': 'x\n' });
    edit(root, 'a.ts', 'x\ny\n');
    git(root, 'add', 'a.ts');
    inRepo(root, share);
    const packs = packFiles(root);
    const held = inflight(root);
    failing(['cat-file', '-p'], () => inRepo(root, share));
    assert.deepEqual(packFiles(root), packs);
    assert.deepEqual(inflight(root), held);
    assert.match(git(root, 'ls-files', '--cached', '--', '.agent-trace'), /\.jsonl$/);
  });

  test('git cannot list the commit while a pack waits for it: the pack stays staged, its records stay in flight, nothing is made again', () => {
    const root = repo({ 'a.ts': 'x\n' });
    edit(root, 'a.ts', 'x\ny\n');
    git(root, 'add', 'a.ts');
    inRepo(root, share);
    const packs = packFiles(root);
    const held = inflight(root);
    failing(['diff', '--no-renames'], () => inRepo(root, share));
    assert.deepEqual(packFiles(root), packs);
    assert.deepEqual(inflight(root), held);
    assert.deepEqual(spoolOf(root, 'pending'), []);
    assert.match(git(root, 'ls-files', '--cached', '--', '.agent-trace'), /\.jsonl$/);
  });

  test('the pack is in HEAD but git cannot stage it into the real index: the records stay until a later run (AC6 of #69)', () => {
    const root = sharingRepo({ 'a.ts': 'old\n' });
    captureWrite(root, 'a.ts', 'new\n');
    const idx = join(tmp('idx'), 'scratch');
    const env = { ...process.env, GIT_INDEX_FILE: idx };
    const run = (...args: string[]) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    run('read-tree', 'HEAD');
    run('add', 'a.ts');
    run('commit', '-q', '-m', 'scratch');
    assert.ok(inflight(root).length, 'the commit carried the pack; the real index lacks it, so the records wait');
    // (git puts its own folder first on the PATH of a hook, so the failing git is used for a share run in this process, not through `git commit`)
    failing(['update-index', '--add'], () => inRepo(root, share));
    assert.ok(inflight(root).length, 'still kept');
    assert.equal(git(root, 'ls-files', '--cached', '--', '.agent-trace'), '', 'nothing was staged');
    inRepo(root, share);
    assert.deepEqual(inflight(root), []);
    assert.match(git(root, 'ls-files', '--cached', '--', '.agent-trace'), /\.jsonl$/);
  });
});

describe('a commit made with a scratch index (#69)', () => {
  const scratchCommit = (root: string, idxFile: string, ...extra: string[]) => {
    const env = { ...process.env, GIT_INDEX_FILE: idxFile };
    const run = (...args: string[]) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    run('read-tree', 'HEAD');
    run('add', 'a.ts', ...extra);
    run('commit', '-q', '-m', 'scratch');
    return run;
  };

  for (const name of ['custom-index', 'index']) {
    test(`the next commit in the same scratch-index environment leaves no records for the earlier pack${name === 'index' ? ' (a scratch file that is named "index" in another folder)' : ''} (AC1, AC2, AC3, AC7)`, () => {
      const root = sharingRepo({ 'a.ts': 'old\n', 'user.ts': 'u\n' });
      captureWrite(root, 'a.ts', 'new\n');
      const idx = join(tmp('idx'), name);
      const run = scratchCommit(root, idx);
      const pack = tree(root);
      assert.match(pack, /\.jsonl$/);
      assert.equal(inflight(root).length, 1, 'the commit carried the pack; its records wait for the next run');
      run('commit', '-q', '--allow-empty', '-m', 'scratch 2');
      assert.deepEqual(inflight(root), []);
      assert.deepEqual(spoolOf(root, 'pending'), []);
      assert.equal(packFiles(root).length, 1, 'no second pack');
      git(root, 'commit', '-q', '--allow-empty', '-m', 'ordinary');
      git(root, 'commit', '-q', '--allow-empty', '-m', 'ordinary 2');
      assert.equal(tree(root), pack, 'the earlier pack is still in the repository (#46)');
      assert.equal(packRecords(root).length, 1, 'shown once');
    });
  }

  test("the user's staged work in the normal index is unchanged by a run under a scratch index, apart from our pack (AC4)", () => {
    const root = sharingRepo({ 'a.ts': 'old\n', 'user.ts': 'u\n' });
    put(join(root, 'user.ts'), 'user change staged\n');
    git(root, 'add', 'user.ts');
    put(join(root, 'user.ts'), 'user change staged\nand an unstaged one\n');
    put(join(root, 'wip.txt'), 'untracked\n');
    captureWrite(root, 'a.ts', 'new\n');
    const entries = () =>
      git(root, 'ls-files', '-s')
        .split('\n')
        .filter((l) => !l.includes('.agent-trace'));
    const stagedBefore = entries();
    const worktreeBefore = readFileSync(join(root, 'user.ts'), 'utf8');
    const run = scratchCommit(root, join(tmp('idx'), 'scratch'));
    run('commit', '-q', '--allow-empty', '-m', 'scratch 2'); // the hook of this commit puts the pack into the normal index
    assert.deepEqual(entries(), stagedBefore, 'every entry of the normal index is as it was, apart from our pack');
    assert.match(git(root, 'ls-files', '--cached', '--', '.agent-trace'), /\.jsonl$/, 'the pack is staged there');
    assert.equal(readFileSync(join(root, 'user.ts'), 'utf8'), worktreeBefore, 'nothing overwritten');
    assert.ok(existsSync(join(root, 'wip.txt')));
    assert.match(git(root, 'status', '--porcelain'), /^M? ?M user\.ts|^MM user\.ts/m);
  });

  test('git commit -a and git commit <path> still keep the pack (AC5, AC6)', () => {
    for (const flags of [['-a'], ['--only', 'a.ts']]) {
      const root = sharingRepo({ 'a.ts': 'old\n' });
      captureWrite(root, 'a.ts', 'new\n');
      git(root, 'commit', '-q', '-m', 'partial', ...flags);
      const pack = tree(root);
      assert.match(pack, /\.jsonl$/);
      git(root, 'commit', '-q', '--allow-empty', '-m', 'plain');
      assert.equal(tree(root), pack, flags.join(' '));
      assert.equal(tryGit(root, 'status', '--porcelain'), '');
    }
  });
});

describe('a Write that lands in the file unchanged (#70)', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `  const value${i} = ${i};\t// note`);
  const record = (root: string) => {
    const dir = join(root, '.git', 'whoprompted', 'pending');
    return JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8'));
  };
  const write = (root: string, onDisk: string[], agent: string[], id: string) => {
    put(join(root, 'x.ts'), onDisk.join('\n') + '\n');
    capture(event({ tool: 'Write', file: join(root, 'x.ts'), create: true, content: agent.join('\n') + '\n', toolUseId: id }));
    return record(root);
  };

  test("unchanged: content_hash is the hash of the file's lines and the line hashes are the agent's, as 1.0.1 stores them (AC1, AC4, AC5)", () => {
    const root = repo({ 'x.ts': 'x\n' });
    const agent = lines(40);
    const r = write(root, agent, agent, 'toolu_same');
    assert.deepEqual(r.ranges, [{ start_line: 1, end_line: 40, content_hash: hash(agent) }]);
    assert.deepEqual(r.line_hashes, [agent.map(lineHash)]);
  });

  test("only whitespace differs (a formatter ran): content_hash is the file's own text, the line hashes are still the agent's lines (AC2)", () => {
    const root = repo({ 'x.ts': 'x\n' });
    const agent = lines(10);
    const onDisk = agent.map((l) => l.replace(/^ +/, '      ').replace(/\t/g, ' '));
    const r = write(root, onDisk, agent, 'toolu_ws');
    assert.deepEqual(r.ranges, [{ start_line: 1, end_line: 10, content_hash: hash(onDisk) }]);
    assert.deepEqual(r.line_hashes, [agent.map(lineHash)]);
  });

  test('the content differs: nothing is credited as an unchanged match, so content_hash is left out (AC3)', () => {
    const root = repo({ 'x.ts': 'x\n' });
    const agent = lines(10);
    const onDisk = [...agent];
    onDisk[4] = 'something else entirely';
    const r = write(root, onDisk, agent, 'toolu_diff');
    assert.equal(r.ranges[0].content_hash, undefined);
    assert.deepEqual(r.line_hashes, [agent.map(lineHash)]);
  });
});

// Bundles test/*.test.ts into ONE file with esbuild (vscode aliased to test/vscode-stub.ts) and runs it with node:test (ADR 0012).
//   node scripts/test.mjs              run the tests
//   node scripts/test.mjs --coverage   also print Node's built-in coverage for src/
// One bundle in one process, not one per file: Node merges the coverage of the same source file from several bundles
// badly (lines covered in one bundle show as uncovered), and a single process gives one honest number.
// The e2e tests run the built dist/hook.js and dist/uninstall.js: run `npm run build` first (the npm scripts do).
import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

const out = '.test-build';
rmSync(out, { recursive: true, force: true });
const tests = readdirSync('test').filter((f) => f.endsWith('.test.ts'));

// Named without ".test": Node's coverage skips *.test.js by default, bundles included.
await build({
  stdin: { contents: tests.map((f) => `import './${f}';`).join('\n'), resolveDir: 'test', sourcefile: 'all-tests.ts', loader: 'ts' },
  outfile: `${out}/all.js`,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: 'inline',
  alias: { vscode: './test/vscode-stub.ts' },
  logLevel: 'warning',
});

// test/win/windows-cases.ts runs in its own process with `process.platform` set to 'win32' from its first line (the code decides `win` once, at import).
// test/v12-windows.test.ts starts it. Built here, not there: esbuild cannot be bundled into the test bundle.
await build({
  entryPoints: ['test/win/windows-cases.ts'],
  outfile: `${out}/windows-cases.js`,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: 'inline',
  banner: { js: "Object.defineProperty(process, 'platform', { value: 'win32' });" },
  alias: { vscode: './test/vscode-stub.ts' },
  logLevel: 'warning',
});

// Source maps map the bundle back to src/*.ts. Left out of the numbers: the tests themselves, and the built dist/ and ~/.whoprompted copies
// that the e2e child processes run (they have no source map, so they would show up as separate bundle files).
const excludes = ['test/**', 'dist/**', '**/.whoprompted/**'].map((g) => `--test-coverage-exclude=${g}`);
const coverage = process.argv.includes('--coverage') ? ['--experimental-test-coverage', ...excludes] : [];
const r = spawnSync(process.execPath, ['--enable-source-maps', '--test', ...coverage, `${out}/all.js`], { stdio: 'inherit' });
process.exit(r.status ?? 1);

// #53 AC5: what package.json declares and what the code does agree. Renaming a command or a setting on one side only fails here.
import './setup';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { activate } from '../src/extension/extension';
import { COPY_COMMAND } from '../src/extension/attribution';
import { OPEN_COMMAND } from '../src/extension/session';
import { resetHome } from './helpers';
import { config, events, Position, reset, state, window } from './vscode-stub';

const ROOT = resolve(__dirname, '..');
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('manifest and code agree (#53 AC5)', () => {
  const subscriptions: { dispose(): void }[] = [];
  const watched = new Set<string>();
  before(() => {
    reset();
    // an open editor, so the annotation code reads its setting
    window.activeTextEditor = {
      document: { uri: { scheme: 'untitled', fsPath: 'x' }, lineAt: () => ({ range: { end: new Position(0, 0) } }) },
      selection: { active: { line: 0 } },
      setDecorations() {},
    };
    const store = new Map<string, unknown>([['whoprompted.onboardingOffered', true]]);
    activate({
      subscriptions,
      globalState: { get: (k: string, d?: unknown) => (store.has(k) ? store.get(k) : d), update: async (k: string, v: unknown) => void store.set(k, v) },
      extension: { extensionPath: ROOT, packageJSON: { version: pkg.version } },
    } as never);
    events.configuration.fire({ affectsConfiguration: (s: string) => (watched.add(s), false) });
  });
  after(async () => {
    subscriptions.forEach((s) => s.dispose());
    await sleep(500); // start-up runs in the background; let it finish before the next test resets the sandbox
    resetHome();
  });

  test('every command the manifest declares is registered by activate() under that name; the only others are the hover links', () => {
    const declared: string[] = pkg.contributes.commands.map((c: { command: string }) => c.command);
    assert.ok(declared.length > 0);
    for (const c of declared) assert.ok(state.commands.has(c), `${c} is declared but not registered`);
    // Commands the code registers without declaring them are only reached from a hover link, which names them.
    assert.deepEqual([...state.commands.keys()].filter((c) => !declared.includes(c)).sort(), [COPY_COMMAND, OPEN_COMMAND].sort());
  });

  test('every setting the code reads or watches is declared, and every declared setting is both read and watched', () => {
    const declared = Object.keys(pkg.contributes.configuration.properties);
    assert.ok(declared.length > 0);
    for (const k of [...config.reads, ...watched]) assert.ok(declared.includes(k), `${k} is read or watched but not declared`);
    for (const k of declared) assert.ok(config.reads.has(k), `${k} is declared but never read`);
    for (const k of declared) assert.ok(watched.has(k), `${k} is declared but its changes are never watched`);
  });
});

test('the entry point and the uninstall script the manifest names are files the build produces (#53 AC5)', () => {
  assert.equal(pkg.main, './dist/extension.js');
  assert.ok(existsSync(resolve(ROOT, pkg.main)), `${pkg.main} is missing: run the build`);
  const uninstall = /^node (\.\/dist\/[\w.-]+\.js)$/.exec(pkg.scripts['vscode:uninstall'])?.[1];
  assert.ok(uninstall, 'vscode:uninstall runs a file under dist/');
  assert.ok(existsSync(resolve(ROOT, uninstall)), `${uninstall} is missing: run the build`);
});

test('every file the editor-side code copies from dist ships in the package, and the package lists nothing else from dist (#89, #34)', () => {
  const ignore = readFileSync(resolve(ROOT, '.vscodeignore'), 'utf8').split('\n');
  const shipped = ignore.filter((l) => l.startsWith('!dist/')).map((l) => l.slice(1));
  for (const f of ['dist/extension.js', 'dist/hook.js', 'dist/plugin.cjs', 'dist/uninstall.js']) assert.ok(shipped.includes(f), `${f} must ship`);
  assert.equal(shipped.length, 4);
  for (const f of shipped) assert.ok(existsSync(resolve(ROOT, f)), `${f} is not built`);
});

test('the editor version the manifest asks for matches the API types the code compiles against; the minimatch override is in place (#34)', () => {
  assert.equal(pkg.engines.vscode.replace(/^\^/, ''), pkg.devDependencies['@types/vscode']);
  assert.match(pkg.overrides['@vscode/vsce'].minimatch, /^\^11\./);
  const lock = JSON.parse(readFileSync(resolve(ROOT, 'package-lock.json'), 'utf8'));
  for (const [path, p] of Object.entries<any>(lock.packages)) if (/node_modules\/minimatch$/.test(path)) assert.ok(parseInt(p.version, 10) >= 10, `${path} is ${p.version}`);
});

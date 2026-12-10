// Bundles the extension (runs inside VS Code) and the capture hook (runs standalone from agent CLIs).
import { build } from 'esbuild';

const common = { bundle: true, platform: 'node', format: 'cjs', sourcemap: true, logLevel: 'info' };

await Promise.all([
  build({ ...common, entryPoints: ['src/extension/extension.ts'], outfile: 'dist/extension.js', target: 'node22', external: ['vscode'] }),
  // Runs once via `vscode:uninstall` (ADR 0011): plain Node, no vscode.
  build({ ...common, entryPoints: ['src/extension/uninstall.ts'], outfile: 'dist/uninstall.js', target: 'node22' }),
  // node18: the hook runs on whatever Node the user has, not VS Code's.
  build({ ...common, entryPoints: ['src/hooks/cli.ts'], outfile: 'dist/hook.js', target: 'node18', sourcemap: false }),
]);

# 0002. Build a TypeScript VS Code extension with a single-file Node capture hook

- Status: accepted; the no-Node fallback and the spike gate are amended by [ADR 0007](0007-onboarding-install-locations.md) (accepted)
- Date: 2026-12-09
- Issue: none (bootstrap)

## Context
WhoPrompted ships on the VS Code Marketplace and Open VSX. It has two runtime parts: the extension (hover, onboarding, trace
reader) and capture hooks that agent CLIs run on every edit, often with VS Code closed (but installed). Hooks must print
nothing, exit 0, stay under 50 ms, and run on macOS, Linux and Windows. No network, no backend.

## Decision
One TypeScript package, zero runtime dependencies, bundled by esbuild into `dist/extension.js` (target node22, VS Code's
runtime) and `dist/hook.js` (target node18, whatever Node the user has). Onboarding copies `hook.js` to a stable per-user path and
writes an absolute Node path into each agent's hook config; if no Node is found, it falls back to VS Code's own executable with
`ELECTRON_RUN_AS_NODE=1`. In-process agent plugins (opencode, pi, Amp, Cline) become extra esbuild entries when built.

Versions resolved live on 2026-12-09 (exact pins in `package.json`):

| Tool | Version | Note |
|---|---|---|
| typescript | 6.0.3 | not 7.0.2: typescript-eslint peer range is `<6.1.0` (harden-phase lint) |
| `engines.vscode` / @types/vscode | ^1.108.0 / 1.108.0 | Jan 2026 floor; APIs used are old, wider reach |
| @types/node | 22.20.7 | VS Code 1.108 ships Node 22 |
| esbuild | 0.28.2 | |
| @vscode/vsce | 4.1.1 | Marketplace packaging/publish; needs Node >= 22 on the build machine |
| ovsx | 1.4.0 | Open VSX publish (Cursor, VSCodium, Windsurf) |

## Alternatives considered
- Shell-script hooks: two implementations (sh + PowerShell), fragile JSON parsing, slow PowerShell start.
- Compiled Go/Rust hook binary: second language, 6-platform build matrix and signing. Kept as the fallback if the spikes below fail.
- `bun build --compile` / Node single-executable apps: tens of MB per platform.
- Webpack, npm workspaces, runtime npm dependencies: not needed.

## Consequences
- One language, one build, one universal VSIX (`vsce package --no-dependencies`).
- The extension owns hook upgrades: it re-copies `hook.js` on activation.
- To watch (spikes in #7, before automatic install on Windows or any no-Node fallback ships): Windows Node cold start vs the 50 ms budget; Electron-as-node fallback start time.
  If either fails, a new ADR moves the hook to a compiled binary. (Amended by ADR 0007: onboarding ships first on macOS and Linux and requires Node.js 18+; Windows gets manual steps until #7 lands.)
- Hook capture needs Node or VS Code installed; onboarding needs VS Code (or a fork) opened at least once.

## Engine floor (recorded from #20, closed as not needed, 2026-12-10)
`engines.vscode ^1.108.0` is unchanged: every fork's current stable base is at or above it. Bases checked live by the architect on 2026-12-10:

| Editor | VS Code base | Source |
|---|---|---|
| VS Code stable | 1.150.0 | GitHub releases, 2026-12-09 |
| VSCodium | 1.143.17232 | GitHub releases, 2026-10-28 |
| Windsurf (now Devin Desktop) | 1.141.2 | changelog, 2026-11-08 |
| Cursor | 1.128.0 | third-party report (cluesmith/codev#1608), 2026-10-05; not read first-hand |

The type surface passes down to about 1.73, and Node 22 needs 1.101 or newer, so there is room if a fork falls behind. Only VS Code is tested by the maintainer; the forks are covered best-effort through Open VSX. This is a point-in-time check; fork tracking is a non-goal.

## Confirmation
Confirmed by Prakash Sewani in the `/bootstrap` session, 2026-12-09 ("Sure"), including Open VSX publishing.

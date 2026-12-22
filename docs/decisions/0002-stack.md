# 0002. Build a TypeScript VS Code extension with a single-file Node capture hook

- Status: accepted; the no-Node fallback and the spike gate are amended by [ADR 0007](0007-onboarding-install-locations.md) (accepted); the spike result is recorded in the section dated 2026-12-12 below; the 50 ms budget and the compiled-binary rule are withdrawn by [ADR 0032](0032-windows-claude-code-hook-and-no-capture-budget.md) (accepted)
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

## Windows and no-Node measurement (from #7, 2026-12-12)
The two things "To watch" above were measured. This is a record, not a new decision: no runtime is chosen here. Full finding, tables and method: [issue #7](https://github.com/WhoPrompted/extension/issues/7#issuecomment-7650553687). Harness: branch `spike/7-windows-timing` (never merged, kept so the spike can be repeated), timed run [48964466362](https://github.com/WhoPrompted/extension/actions/runs/48964466362), commit 9486350, hook 1.0.1 as built from `dev` at 46b4f4e (before the adapter layer of #54).

**Budget, as the owner defined it (2026-12-12):** the hook adds under 50 ms to at least 95 in 100 edits, timed as the agent starts it (a new process per edit, including any shell the agent wraps it in). Every figure is from at least 100 runs, first run counted.

**Where:** GitHub-hosted `windows-2025` (Windows Server 2025, x64, 2-core AMD EPYC VM; GitHub has no x64 Windows 11 runner), Node 18.20.8 and Node 26.15.0 (the current LTS), Microsoft Defender both as the image ships it (protection off, `C:\` and `D:\` excluded) and turned back on with the exclusions removed (confirmed with `Get-MpComputerStatus`, `Get-MpPreference` and an EICAR check). Hosted-runner times are not a reliable proxy for a developer's Windows 11 machine, in either direction: the same hook ran 1.4 to 1.8 times slower on the hosted macOS VM than on a laptop, and two runs of the Windows job differed by 12 to 40 percent.

| Median ms, Node LTS, Edit of a few lines in a 300-line file | Defender off | Defender on |
|---|---|---|
| a small native executable (`hostname.exe`), the floor for any compiled binary | 16 | 25 |
| Node starting an empty script | 45 | 53 |
| the hook, started with no shell (exec form) | 49 (79 of 100 under 50) | 61 (0) |
| the hook through Git Bash | 77 (0) | 102 (0) |
| the hook through Windows PowerShell 5.1 | 188 (0) | 217 (0) |
| the hook through PowerShell 7 | 298 (0) | 311 (0) |

With Defender off, Node 18 was 14 ms slower than the LTS in the exec-form and Git Bash Edit cells. A 5,000-line Write cost another 24 to 35 ms in the exec-form and Git Bash cells (Defender off): no Windows cell passes it (exec form 73 ms, Git Bash 112 ms, Defender off), and it already fails on the Linux hosted runner (61 ms, Node LTS) though it passes on a laptop (37 ms).

**Can Windows keep the current hook runtime? No.** All three parts contribute: the shell (a Git Bash no-op alone is 34 ms, Windows PowerShell 140 ms, PowerShell 7 219 ms, Defender off), the runtime starting (Node on an empty script is 45 to 47 ms, on the line by itself), and the hook's own work (4 to 16 ms for the Edit, 28 to 41 ms for the Write, over an empty Node start). Removing the shell alone does not rescue it. Not a provisional yes: Defender could be turned back on, and the result is a no with it on and off.

**Setup without Node.js, through the editor's own executable (`ELECTRON_RUN_AS_NODE=1`): it runs, but is viable for no editor and no operating system within the budget.** VS Code, VSCodium, Windsurf (Devin Desktop) and Cursor on Windows and macOS, and VS Code on Linux, ran the hook with no Node on `PATH`, wrote its record and exited 0. Times: Windows 45 to 47 ms median for the Edit (with Defender off VSCodium and Windsurf pass it, 99 and 96 of 100 under 50, VS Code 93 and Cursor 73 do not; every editor fails the Write), 62 to 67 ms for the Write, Defender off (54 to 56 and 69 to 76 on); macOS hosted VM 97 to 197 ms; VS Code on an M3 laptop 61 and 70 ms, about twice Node's 28 and 37 ms; Linux hosted runner 66 and 90 ms. The executable path stayed the same across an update only where checked and installed with the vendor installer (VS Code and VSCodium on Windows); for Cursor, Windsurf, macOS and Linux it is "not determined" (no older build available, or no installer to run), which counts as not viable. Defender recorded no detection for any run. A headless runner cannot show SmartScreen or Gatekeeper prompts or company endpoint-security tools, and running a signed editor binary as a script host matches a known proxy-execution pattern (MITRE ATT&CK T1218.015, Electron applications) that those tools may flag.

**What this changes.** The rule above ("If either fails, a new ADR moves the hook to a compiled binary") is not applied as written: it predates two options (starting the hook with no shell, Claude Code's exec form; and background hooks, `async: true`), and a binary does not remove the shell's cost (by arithmetic, not measured: the native-executable floor plus a Git Bash start is already about 50 ms). The runtime decision, and the new ADR it needs, belong to #95. Until then the hook is unchanged and Windows setup stays manual. Owners of the work that waited on this spike: #95 (runtime change), #96 (Windows automatic setup and hook management, including the manual Windows lines and a Windows run of the share step's git lookup), #97 (Open session on Windows), #98 (setup without Node.js).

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

## Note, 2026-12-14 (from #96)
The 50 ms capture budget (Context, and "To watch" under Consequences) and the rule "If either fails, a new ADR moves the hook to a compiled binary" are withdrawn by [ADR 0032](0032-windows-claude-code-hook-and-no-capture-budget.md). Capture runs only in the agent's own hook call after the edit, never in the background; no timing work until users report a problem. The stack decision above is unchanged; this is not a supersede.

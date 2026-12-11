# Security

> Owned by Security. Threat model for v1 (1.0.0), harden pass of 2026-12-10. Update it in the PR that moves a trust boundary.
> To report a vulnerability, see [`SECURITY.md`](../SECURITY.md).

## Assets

- **Code execution as the user**: the extension host, the capture hook run by agent CLIs, and the git `pre-commit` step.
- **Files onboarding edits**: `<config folder>/settings.json` (`$CLAUDE_CONFIG_DIR` or `~/.claude`), `<repo>/.claude/settings.local.json`, the clone's git config or `pre-commit`, `.gitignore`, `.gitattributes`, `info/exclude`; and their copies in `~/.whoprompted/backups/` (settings files can hold tokens).
- **`~/.whoprompted/hook.js`**: every installed agent hook and git hook runs it.
- **Local Claude Code data**: transcripts under `<config folder>/projects/` (`$CLAUDE_CONFIG_DIR` when absolute, else `~/.claude`: the same rule as above) (read for the model name only).
- **The publish tokens** (`VSCE_PAT`, `OVSX_PAT`): whoever holds one can ship an update to every user.
- **Attribution integrity** (which agent, model and session wrote a line) and **editor availability** (the extension host is shared by every extension).

## Trust boundaries and entry points

| Entry point | Who controls it | Treated as | Handled in |
|---|---|---|---|
| Committed packs `<root>/.agent-trace/*.jsonl` ([ADR 0003](decisions/0003-trace-store-in-repository.md)) | anyone whose commit reaches the checkout: teammates, PR authors, the owner of any cloned repository | untrusted | `src/extension/store.ts`, `src/extension/attribution.ts` |
| Other repository files read by onboarding and status (`.claude/settings.local.json`, `.gitignore`, `.gitattributes`, symlinks) | same | untrusted | `src/extension/install.ts`, `src/extension/onboarding.ts` |
| Hover command links and their arguments | record content | untrusted | `src/extension/attribution.ts`, `src/extension/session.ts` |
| Local spool `<git-dir>/whoprompted/{pending,inflight}` | capture on this machine (`.git` is never cloned) | local state | `src/extension/store.ts`, `src/hooks/share.ts` |
| Hook event on stdin | the agent CLI; the paths reflect what the agent edited | local process | `src/hooks/capture.ts` |
| `~/.whoprompted/` (`hook.js`, `editors.json`, `backups/index.json`), transcripts, `PATH`, `CLAUDE_CONFIG_DIR` | the user | local state | `src/extension/install.ts`, `src/extension/uninstall.ts`, `src/extension/node.ts` |
| CI and publish workflows | fork PRs (untrusted, no secrets); releases by maintainers | see Mitigations | `.github/workflows/` |

## Attackers

1. **Commit author**: lands a commit in a branch or repository the user opens (outside PR, cloned repository, pulled teammate commit). Controls packs and every repository file, including symlinks.
2. **Prompt-injected agent**: edits files within what its CLI allows; its edits reach capture as events.
3. **Supply chain**: a compromised npm package or GitHub Action.

Out of scope: anyone who already runs code as the user; they can edit every file listed above.

## Mitigations in place

- **Restricted Mode**: `capabilities.untrustedWorkspaces.supported: false` in `package.json`, so nothing of the extension runs in an untrusted workspace.
- **Record parsing** (`store.ts:22-69`): version and type checks, strings cut to 200 characters, positive safe integers, line hashes must match `^[0-9a-f]{16}$` and are capped to the range length, pack lines of 1,000,000 characters or more are skipped. No record field is executed, opened as a path or followed. Committed records never carry a transcript path.
- **Hover** (`attribution.ts:116-129`): record text goes through `appendText` (escaped), `supportHtml` is off, the link label is fixed, and exactly one command is enabled on that hover (`isTrusted.enabledCommands`). Both commands check their argument again: `whoprompted.openSession` needs a UUID, `whoprompted.copySessionId` needs `^[A-Za-z0-9._:-]{1,128}$`.
- **Open session** (`session.ts`, [ADR 0010](decisions/0010-open-claude-code-session-in-terminal.md)): `createTerminal({ shellPath, shellArgs })`, never `sendText`, so no shell parses the ID; `claude` is looked up only in absolute `PATH` entries and fixed folders (`node.ts:50`); the transcript is checked for existence, never read.
- **Processes**: `execFile` and `spawnSync` with argument arrays, no shell (`install.ts:52-56`, `install.ts:430-433`, `share.ts:10`); on Windows, where a bare program name resolves from the current folder first, the extension never runs `git` and the share step runs it only by an absolute path found in absolute `PATH` entries (`gitPath` in `share.ts`), skipping silently if there is none (#36).
- **Hook command lines** (`install.ts:138-143`): the Node path sits in double quotes; a path with `"`, `$`, a backtick, `\` or a newline gets manual steps instead of a write. The hook path is `"$HOME/.whoprompted/hook.js"`, and the guard `[ -f ] && [ -x ] && ... || true` keeps an entry inert once `hook.js` is gone.
- **Writes** (`install.ts:295-356`): preview, Apply, a backup (file mode 600, folder 700), then temp file and rename. A repository file is refused if it, or a folder above it, is a symlink or resolves outside the repository, checked when planning and again when applying; `.claude/settings.local.json` is never written while git tracks it. Restore and the uninstall script skip any path with a symlink in it.
- **Status** (`onboarding.ts:219-233`): a Node path read from a hook command runs (`--version`) only in a trusted workspace, and only if it is absolute and outside every workspace folder and the repository; otherwise only its existence is checked. Gap: #33.
- **Uninstall** (`uninstall.ts`, [ADR 0011](decisions/0011-uninstall-removes-recorded-hooks.md)): removes nothing if `editors.json` is missing or corrupt or another editor still has WhoPrompted; deletes `hook.js` first; touches only files the backup index lists, and only the parts the markers identify.
- **Capture and share**: the spool file name keeps only `[\w-]` of `tool_use_id` (`capture.ts:90`); records are written to a temp file and renamed; share creates its pack with `wx` and stages only that file; neither blocks the agent or the commit. Share strips `tool_use_id`, `transcript_path` and `agent_id`. No network calls anywhere.
- **Supply chain**: zero runtime dependencies; the .vsix is an allow-list (`.vscodeignore`): the three bundled `dist/*.js` files, `package.json`, README, LICENSE, CHANGELOG and the icon; every package in `package-lock.json` comes from the npm registry with an integrity hash; only `esbuild` and `@vscode/vsce-sign` (both dev) have install scripts.
- **Workflows**: `permissions: contents: read`; `pull_request`, not `pull_request_target`; the release tag reaches the guard through `env`; the guard (tag equals the `package.json` version, commit on `main`) runs in the `package` job that both publish jobs need; `workflow_dispatch` only packages.
- **Repository**: GitHub secret scanning, push protection and private vulnerability reporting are on. `node .claude/hooks/secret-scan.mjs --tree` and a scan of the full history found no credentials or private data (2026-12-10).

## Known risks

Fixed: #36 (medium): on Windows the share step could run a `git.exe` committed at the repository root. It now runs git only by an absolute path found in absolute `PATH` entries and skips sharing if none is found. Tested off Windows only (`gitPath` in `test/share.test.ts`); a Windows run waits for #7.

Open issues:

- #32 (medium): a crafted pack can stall the extension host; entries per file are not capped and weak-line matching is quadratic.
- #33 (low): the status containment check compares paths case-sensitively, so a case-variant path into the clone passes on macOS.
- #34 (low): `minimatch` advisories in a dev-only copy pulled in by `@vscode/vsce`; not reachable.
- #35 (low): workflow actions are pinned by movable tags in the jobs that hold the publish tokens.
- #26 (low, from QA): a record longer than the pack line cap is dropped whole.

Accepted:

- **Attribution is not authenticated.** Anyone who can commit can write a record claiming any agent, model or session for any line, or leave one out. The hover is a hint, not evidence.
- **Packs hide in review.** The `.gitattributes` line marks `.agent-trace/**` as `-diff linguist-generated`, so diff views collapse packs. Look at `.agent-trace/` changes in outside pull requests.
- **Check-to-write races.** `escapesRepo` and `behindSymlink` check paths before `writeAtomic`, which follows links (no `O_NOFOLLOW`). Winning the race needs a process that can already write those paths, and what gets written is still the previewed content, into a file whose content equals the preview.
- **Line hashes outlive edits.** A pack holds hashes of the lines as the agent wrote them, also lines removed before the commit. They are SHA-256 based: a hash can only confirm a guess, which is practical for low-entropy lines such as a short password.
- **Session IDs are shared** in packs. A session opens only on the machine that holds its transcript.
- **A committed `.agent-trace` symlink** is followed: share writes its pack there and deletes it when git refuses the path; the store reads `*.jsonl` there. Nothing is executed or sent.
- **`git` comes from `PATH`.** A `PATH` with `.` or an empty entry would let a repository's own `git` run on macOS and Linux, as with every tool that runs git.
- **Publish jobs run `npm ci`** (with the install scripts above) before the publish step; the lockfile's integrity hashes pin what runs.

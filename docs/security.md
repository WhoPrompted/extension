# Security

> Owned by Security. Threat model for 1.0.1, harden pass of 2026-12-11 (first written for 1.0.0 on 2026-12-10). Update it in the PR that moves a trust boundary.
> To report a vulnerability, see [`SECURITY.md`](../SECURITY.md).

## Assets

- **Code execution as the user**: the extension host, the capture hook run by agent CLIs, and the git `pre-commit` step.
- **Files onboarding edits**: `<config folder>/settings.json` (`$CLAUDE_CONFIG_DIR` or `~/.claude`), `<repo>/.claude/settings.local.json`, the clone's git config or `pre-commit`, `.gitignore`, `.gitattributes`, `info/exclude`; and their copies in `~/.whoprompted/backups/` (settings files can hold tokens).
- **`~/.whoprompted/hook.js`**: every installed agent hook and git hook runs it. Next to it, `~/.whoprompted/package.json` (`{"type":"commonjs"}`, #48) decides how Node loads it.
- **Local Claude Code data**: transcripts under `<config folder>/projects/` (`$CLAUDE_CONFIG_DIR` when absolute, else `~/.claude`: the same rule as above) (read for the model name only).
- **The publish tokens** (`VSCE_PAT`, `OVSX_PAT`): whoever holds one can ship an update to every user.
- **Attribution integrity** (which agent, model and session wrote a line) and **editor availability** (the extension host is shared by every extension).

## Trust boundaries and entry points

| Entry point | Who controls it | Treated as | Handled in |
|---|---|---|---|
| Committed packs `<root>/.agent-trace/*.jsonl` ([ADR 0003](decisions/0003-trace-store-in-repository.md)) | anyone whose commit reaches the checkout: teammates, PR authors, the owner of any cloned repository | untrusted | `src/extension/store.ts`, `src/extension/attribution.ts` |
| Other repository files read by onboarding and status (`.claude/settings.local.json`, `.gitignore`, `.gitattributes`, symlinks) | same | untrusted | `src/extension/install.ts`, `src/extension/onboarding.ts` |
| Hover command links and their arguments | record content | untrusted | `src/extension/attribution.ts`, `src/extension/session.ts`, `src/extension/agents/claude-code.ts` |
| Local spool `<git-dir>/whoprompted/{pending,inflight}`, including a record's optional `tool.name` ([ADR 0015](decisions/0015-local-record-names-its-agent.md)) | capture on this machine (`.git` is never cloned) | local state, still validated | `src/extension/store.ts`, `src/hooks/agents/index.ts`, `src/hooks/share.ts` |
| Existing WhoPrompted hook entries read by the repair (#47): `<config folder>/settings.json`, `<repo>/.claude/settings.local.json`, `hook.whoprompted.command`, the `pre-commit` script `core.hooksPath` names | the user; the script can be a committed file when `core.hooksPath` points into the working tree | untrusted text | `src/extension/install.ts`, `src/extension/agents/claude-code.ts`, `src/extension/setup.ts` |
| Hook event on stdin | the agent CLI; the paths reflect what the agent edited | local process | `src/hooks/capture.ts`, `src/hooks/agents/claude-code.ts` |
| `~/.whoprompted/` (`hook.js`, `package.json`, `version`, `editors.json`, `backups/index.json`), transcripts, `PATH`, `CLAUDE_CONFIG_DIR`, `GIT_INDEX_FILE` | the user (git sets `GIT_INDEX_FILE` for the hook) | local state | `src/extension/install.ts`, `src/extension/setup.ts`, `src/extension/uninstall.ts`, `src/extension/node.ts` |
| CI and publish workflows | fork PRs (untrusted, no secrets); releases by maintainers | see Mitigations | `.github/workflows/` |

## Attackers

1. **Commit author**: lands a commit in a branch or repository the user opens (outside PR, cloned repository, pulled teammate commit). Controls packs and every repository file, including symlinks.
2. **Prompt-injected agent**: edits files within what its CLI allows; its edits reach capture as events.
3. **Supply chain**: a compromised npm package or GitHub Action.

Out of scope: anyone who already runs code as the user; they can edit every file listed above.

## Mitigations in place

- **Restricted Mode**: `capabilities.untrustedWorkspaces.supported: false` in `package.json`, so nothing of the extension runs in an untrusted workspace.
- **Record parsing** (`store.ts`, `agentOf` in `src/hooks/agents/index.ts`): version and type checks, strings cut to 200 characters, positive safe integers, line hashes must match `^[0-9a-f]{16}$` and are capped to the range length, pack lines of 1,000,000 characters or more are skipped. A local record's `tool.name` must match `^[a-z0-9][a-z0-9-]{0,31}$`, else it shows as `unknown`, never as Claude Code; a record is kept for a model lookup only when its agent's part has one and accepts the record's fields (ADR 0015, 0017). No record field is executed, opened as a path or followed. Committed records never carry a transcript path.
- **Hover** (`hoverFor` in `attribution.ts`): record text goes through `appendText` (escaped), `supportHtml` is off, the link label is fixed, and exactly one command is enabled on that hover (`isTrusted.enabledCommands`). Both commands check their argument again: `whoprompted.openSession` needs a UUID, `whoprompted.copySessionId` needs `^[A-Za-z0-9._:-]{1,128}$`.
- **Open session** (`session.ts`, [ADR 0010](decisions/0010-open-claude-code-session-in-terminal.md)): `createTerminal({ shellPath, shellArgs })`, never `sendText`, so no shell parses the ID; `claude` is looked up only in absolute `PATH` entries and fixed folders (`find` in `node.ts`); the transcript is checked for existence, never read.
- **Processes**: `execFile` and `spawnSync` with argument arrays, no shell (`git` in `setup.ts`, `removeChange` in `install.ts`, `share.ts`); on Windows, where a bare program name resolves from the current folder first, the extension never runs `git` and the share step runs it only by an absolute path found in absolute `PATH` entries (`gitPath` in `share.ts`), skipping silently if there is none (#36). The #46 heal in share runs only fixed argument lists: `ls-files --cached -- <rel>` against `GIT_INDEX_FILE=<absolute git dir>/index` (from `rev-parse --absolute-git-dir`, so each worktree uses its own index) and `add -f -- <rel>`, where `<rel>` is `.agent-trace/<name>.jsonl` and `<name>` is a folder share itself created in the spool. It stages only when the hook's own index is the real one; under `git commit <path>` it keeps the records and does nothing.
- **Hook command lines** (`hookLine` and `safeNode` in `setup.ts`): the Node path sits in double quotes; a path with `"`, `$`, a backtick, `\` or a newline gets manual steps instead of a write. The hook path is `"$HOME/.whoprompted/hook.js"`, and the guard `[ -f ] && [ -x ] && ... || true` keeps an entry inert once `hook.js` is gone.
- **Repair of a gone Node** (#47, `nodeGone` in `setup.ts`, `staleHook` in `agents/claude-code.ts`): the Node path is read from the `[ -x "..." ]` guard of an entry that contains `.whoprompted/` and is only checked with `access(X_OK)`, never run. Only those hooks are dropped; the user's hooks in the same entry or beside it stay. The new command goes through the same preview, backup and quoting as setup; the git config form is written by `git config` with an argument array. Gap: #72 (the `pre-commit` repair skips the symlink checks).
- **`CLAUDE_CONFIG_DIR`** (#49): used only when absolute, one rule (`claudeDir()`) for setup, status, remove, detection and Open session.
- **The CommonJS marker** (#48): `~/.whoprompted/package.json` is written with `writeAtomic` before `hook.js`, compared byte for byte, and removed by the uninstall script with `rm` (which unlinks a symlink, never its target).
- **Writes** (`writeAtomic`, `backup` and `applyChanges` in `install.ts`): preview, Apply, a backup (file mode 600, folder 700), then temp file and rename. A repository file is refused if it, or a folder above it, is a symlink or resolves outside the repository, checked when planning and again when applying; `.claude/settings.local.json` is never written while git tracks it. Restore and the uninstall script skip any path with a symlink in it.
- **Status** (`mayRun` in `onboarding.ts`): a Node path read from a hook command runs (`--version`) only in a trusted workspace, and only if it is absolute and outside every workspace folder and the repository; otherwise only its existence is checked. Folders are compared by device and inode, so another spelling of a folder (letter case, Unicode form, `/System/Volumes/Data`, `/.vol/<device>/2/`) counts as that folder, with the text check kept as a second test (ADR 0018, #33).
- **Uninstall** (`uninstall.ts`, [ADR 0011](decisions/0011-uninstall-removes-recorded-hooks.md)): removes nothing if `editors.json` is missing or corrupt or another editor still has WhoPrompted; deletes `hook.js` first; touches only files the backup index lists, and only the parts the markers identify.
- **Capture and share**: the spool file name keeps only `[\w-]` of `tool_use_id` (`capture` in `capture.ts`); records are written to a temp file and renamed; share creates its pack with `wx` and stages only that file; neither blocks the agent or the commit. Share strips `tool_use_id`, `transcript_path` and `agent_id`. No network calls anywhere.
- **Supply chain**: zero runtime dependencies; the .vsix is an allow-list (`.vscodeignore`): the three bundled `dist/*.js` files, `package.json`, README, LICENSE, CHANGELOG and the icon; every package in `package-lock.json` comes from the npm registry with an integrity hash; only `esbuild` and `@vscode/vsce-sign` (both dev) have install scripts.
- **Workflows**: `permissions: contents: read` (and the repository default is read, PR approval by Actions off); every action pinned by full commit SHA, each verified against its release tag on 2026-12-11 (checkout v7.0.1, setup-node v7.2.0, upload-artifact v7.0.2, download-artifact v8.0.2, all the latest releases); the `package` job runs the full `release` checks before it builds the .vsix both store jobs publish (ADR 0014); `pull_request`, not `pull_request_target`; the release tag reaches the guard through `env`; the guard (tag equals the `package.json` version, commit on `main`) runs in the `package` job that both publish jobs need; `workflow_dispatch` only packages.
- **Repository**: GitHub secret scanning, push protection and private vulnerability reporting are on. `node .claude/hooks/secret-scan.mjs --tree` and a scan of the full history found no credentials or private data (2026-12-10; the tree and the commits since `v1.0.0` again on 2026-12-11).

## Known risks

Fixed: #89 (medium, found in review of PR #105): the opencode plugin read a model-supplied file path in the before-edit hook, so on Windows a UNC or device path (`\\host\share`, `//host`, `\\?\`, `\\.\`) could make opencode's process open an SMB connection, and a FIFO or device could hang the read. Before any filesystem call the plugin (`snap` in `src/hooks/plugin.ts`) and the opencode hook part now apply `safePath` (`src/hooks/repo.ts`): no UNC or device path, and the resolved path must be inside the project directory or its git worktree root. `safePath` also walks each component below the matched root with `lstat` and rejects the path if any is a symlink (a committed link could lead outside the project or to a share; second finding on PR #105). A path from a patch, including a `Move to` target, gets the same check. `statSync` must report a regular file before `readFileSync`, in both reads. A path that fails is not recorded. #32 (medium): a crafted pack could stall the extension host. Packs above 16 MB or not regular files are skipped, each file keeps its newest 50,000 ranges and 500,000 line hashes, matching is precomputed per index load, and whole-range checks hash at most 100,000 lines and 8,000,000 characters per event ([ADR 0021](decisions/0021-bound-matching-work-per-event.md)). #35 (low): actions are pinned by commit SHA. #36 (medium): on Windows the share step could run a `git.exe` committed at the repository root. It now runs git only by an absolute path found in absolute `PATH` entries and skips sharing if none is found. Tested off Windows only (`gitPath` in `test/share.test.ts`); a Windows run waits for #96. #34 (low): two `minimatch` advisories (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4) in a dev-only copy pulled in by `@vscode/vsce`, never reachable by users. An npm override in `package.json` (`@vscode/vsce` -> `minimatch ^11.0.8`) puts every copy on 11.0.12. It is a stopgap: it ends when a stable `@vscode/vsce` declares minimatch 11, tracked in #84.

Open issues:

- #33 residual (low, macOS): a `/.vol/<device>/<inode>` path can name a folder below the clone's top folder by its own inode and skip the top folder. That inode exists only after the clone, so a committed file cannot name it (ADR 0018). Linux case-folding folders are covered by design but not tested.
- #72 (low, from 1.0.1): repairing a gone-Node `pre-commit` block writes the script `core.hooksPath` names without the symlink and inside-the-repository checks, so a committed symlinked hook is written at its target.
- #26 (low, from QA): a record longer than the pack line cap is dropped whole.

Accepted:

- **Attribution is not authenticated.** Anyone who can commit can write a record claiming any agent, model or session for any line, or leave one out. The hover is a hint, not evidence.
- **Eviction trusts record timestamps (#32).** A crafted pack with future timestamps can push one file's genuine records out of its cap. The effect stays in that file; attribution is not authenticated anyway.
- **Load time across many packs that are each under 16 MB is unbounded (#55).** Every pack is re-read on each captured edit; a total cap and a cache are #55's.
- **Packs hide in review.** The `.gitattributes` line marks `.agent-trace/**` as `-diff linguist-generated`, so diff views collapse packs. Look at `.agent-trace/` changes in outside pull requests.
- **Check-to-write races.** `escapesRepo` and `behindSymlink` check paths before `writeAtomic`, which follows links (no `O_NOFOLLOW`). Winning the race needs a process that can already write those paths, and what gets written is still the previewed content, into a file whose content equals the preview.
- **Line hashes outlive edits.** A pack holds hashes of the lines as the agent wrote them, also lines removed before the commit. They are SHA-256 based: a hash can only confirm a guess, which is practical for low-entropy lines such as a short password.
- **Session IDs are shared** in packs. A session opens only on the machine that holds its transcript.
- **A committed `.agent-trace` symlink** is followed: share writes its pack there and deletes it when git refuses the path; the store reads `*.jsonl` there. Nothing is executed or sent.
- **`git` comes from `PATH`.** A `PATH` with `.` or an empty entry would let a repository's own `git` run on macOS and Linux, as with every tool that runs git.
- **`CLAUDE_CONFIG_DIR` is trusted.** Whoever sets it (a dev container's `remoteEnv`, a shell `direnv` loaded before `code .`) chooses which `settings.json` onboarding edits and status reads, including one inside a workspace. Claude Code already runs the hooks in that file, so this adds no new code execution; the status check still runs a Node path only outside the workspace.
- **Writes under `~/.whoprompted/` follow symlinks** (`writeAtomic` resolves the target). Only the user can create links there.
- **`main` has no required status checks yet** (#52 AC7, a human step). `publish.yml` runs the full checks itself, so a release cannot publish without them.
- **Publish jobs run `npm ci`** (with the install scripts above) before the publish step; the lockfile's integrity hashes pin what runs.

# Decisions (ADRs)

One file per decision: `NNNN-kebab-title.md`. Write them with the `adr` skill. A decision is `accepted` only after the human confirmed it.

| # | Title | Status |
|---|---|---|
| [0001](0001-name-and-vision.md) | Name and vision | accepted |
| [0002](0002-stack.md) | Stack: TypeScript VS Code extension + Node capture hook | accepted |
| [0003](0003-trace-store-in-repository.md) | Share trace records through the repository as write-once files added at commit time | accepted |
| [0004](0004-claude-code-model-from-transcript.md) | Take each Claude Code edit's model from the session transcript, else unknown | accepted |
| [0005](0005-capture-hashes-the-edited-file.md) | Capture hashes the edited file's real lines; the event's patch gives line numbers only (amends 0003; amended by 0013) | accepted |
| [0006](0006-show-only-hash-verified-ranges.md) | The extension shows a range only when its content hash matches the open document | accepted |
| [0007](0007-onboarding-install-locations.md) | Install hooks from one stable per-user folder, and mark every line onboarding adds (amends 0002) | accepted |
| [0008](0008-match-lines-by-content.md) | Attribute lines by matching per-line content hashes anywhere in the file, not by recorded position (amends 0003, 0006) | accepted |
| [0009](0009-publish-identity-and-release-workflow.md) | Publish as `PrakashSewani.whoprompted` to both stores from one VSIX built on a GitHub release from `main` | accepted |
| [0010](0010-open-claude-code-session-in-terminal.md) | Open a Claude Code session by starting the CLI directly with a checked UUID, in a VS Code terminal (amends 0006) | accepted |
| [0011](0011-uninstall-removes-recorded-hooks.md) | On uninstall, the last editor with WhoPrompted removes the hooks recorded in the backup index (amends 0007) | accepted |
| [0012](0012-test-and-lint-tooling.md) | Test with node:test on an esbuild bundle, lint with ESLint and typescript-eslint, format with Prettier | accepted |
| [0013](0013-capture-hashes-the-agents-lines.md) | Capture takes line hashes from the agent's own lines and checks the file only for the exact range hash (amends 0005) | accepted |
| [0014](0014-full-checks-gate-main-and-publish.md) | The full `release` checks gate every PR into `main` and every publish, whatever the phase; `main` requires them with no admin bypass | accepted |
| [0015](0015-local-record-names-its-agent.md) | A local record names its agent in `tool.name`; absent means Claude Code | accepted |
| [0016](0016-claude-runs-plan.md) | Claude runs `/plan` (G1) for ideas in scope; the human keeps `/approve`, merging, `/harden` and `/release` | accepted |
| [0017](0017-agent-adapters.md) | One adapter per agent, in a hook part and an editor part; the hook command names its agent, and none means Claude Code | accepted |
| [0018](0018-containment-by-folder-identity.md) | A check that acts only on a path outside some folders compares folders by identity (device and inode), not by path text | accepted |
| 0019, 0020 | Unused: numbers skipped while plans reserved the next free number. Numbers are never reused. | unused |
| [0021](0021-bound-matching-work-per-event.md) | Bound the work per keystroke and hover by precomputing each line's newest match, and cap what the store loads (amends 0006, 0008) | accepted |
| [0022](0022-short-and-repeated-lines-match-in-blocks.md) | Short and repeated lines match only inside a block of one agent edit; a block's session wins over a match elsewhere (amends 0008) | accepted |
| [0023](0023-credit-typed-rewrites-to-a-person.md) | Credit a person only for keyboard-confirmed typing, in local per-file records an agent always outranks (amends 0006, 0022, 0024) | accepted |
| [0024](0024-changed-runs-inside-a-block-show-changed-since.md) | A changed run between two unchanged lines of one agent edit shows "changed since", judged per gap (amends 0008) | accepted |
| 0025 | Unused: number skipped while plans reserved the next free number. Numbers are never reused. | unused |
| [0026](0026-reload-only-what-changed.md) | Reload only what changed: cache sources by size and mtime, rebuild in two layers and swap whole, read transcripts in the background, release idle repositories (amends 0004, 0006) | accepted |
| [0027](0027-codex-hooks-json-and-user-trust.md) | Codex CLI hooks go in hooks.json only; Codex's hook trust stays the user's step | accepted |
| [0028](0028-in-process-plugin-delivery-and-changed-lines.md) | Plugin agents capture in-process through a stable loader; changed lines come from a before/after file comparison | accepted |
| [0029](0029-copilot-model-from-session-log-and-machine-free-hook-line.md) | Copilot: capture reads the model from the tail of Copilot's session log; every Copilot hook entry calls a per-machine launcher (amends 0017) | accepted |
| [0030](0030-offer-each-agent-once-per-user.md) | Each supported agent is offered once per user, claimed by an exclusive-create file in `~/.whoprompted/offered/` | accepted |
| [0031](0031-remove-all-data-scope.md) | Remove all data deletes what WhoPrompted recorded or can see (index-listed hooks and clones, the open repository, `~/.whoprompted/`, this editor's state), never committed files (amends 0011) | accepted |
| [0032](0032-windows-claude-code-hook-and-no-capture-budget.md) | On Windows, Claude Code runs the hook with no shell (exec form, Claude Code 2.1.139+; Git Bash line otherwise); capture has no time budget (amends 0002, 0007) | accepted |
| [0033](0033-copilot-windows-command-without-a-script.md) | On Windows, Copilot's hook is one fixed PowerShell command that reads the Node path from a local file, with no script file (amends 0029) | accepted |
| [0034](0034-codex-windows-command-through-cmd.md) | On Windows, Codex's hook is one `commandWindows` line through `cmd.exe` that works in PowerShell and cmd; Codex 0.131.0+ (amends 0027) | accepted |
| [0035](0035-open-session-for-every-agent.md) | Open a session with each agent's own resume command, started without a shell after a local check that the session exists; a Windows `.cmd` shim is never started (amends 0010, 0017) | accepted |
| [0036](0036-git-config-preview-from-git.md) | Every git config preview is what git itself writes to a copy of the file (amends 0007) | accepted |
| [0037](0037-one-capped-reader-for-hook-files.md) | Setup, status and detection read hook and settings files through one capped reader that accepts only regular files (4 MB); a refusal is an error, never "absent" | accepted |
| [0038](0038-split-wide-edits-into-bounded-records.md) | Capture splits a wide edit into several records, each under 500,000 bytes of ranges and line hashes; a range is never split (amends 0008) | accepted |
| [0039](0039-offer-setup-once-per-machine.md) | Setup is offered once per machine: `~/.whoprompted/offered/` on the machine the extension runs on is the only "offered" state (amends 0030) | accepted |
| [0040](0040-windows-repo-node-path-no-follow-walk.md) | On Windows, a Node path from a repository hook entry is judged by a walk that never follows a link inside the repository; one that leads into it is never accessed (amends 0018) | accepted |

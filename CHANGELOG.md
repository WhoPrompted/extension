# Changelog

All notable changes are recorded here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [SemVer](https://semver.org/).
The release PR updates this file (see the `release-procedure` skill).

## [Unreleased]

## [1.2.0] - 2026-12-22

A minor release: automatic setup on Windows for Claude Code, GitHub Copilot and Codex CLI, **Open session** for every agent, and fixes to security, sharing and capture. The record format is unchanged, and records written by 1.0.x and 1.1.x read as before.

### Added
- **Windows setup for Claude Code, GitHub Copilot and Codex CLI**, as opencode and pi already had. Setup, the hook status, Remove, Restore and the clean-up on uninstall work for them on Windows too. Claude Code runs the hook without a shell on Claude Code 2.1.139 or newer (older ones get a line through Git Bash), from the stable `~/.whoprompted/` copy, so capture no longer stops when the extension updates; a hook you pasted by hand under the old manual steps is listed, and setup replaces it. Codex needs 0.131.0 or newer on Windows. The git commit hook (sharing records) stays a manual step there. This was built from the agents' documentation and tested with a simulated platform: it is not yet confirmed on a real Windows machine (#96, #131, #132). Where setup cannot be sure, it writes nothing and shows a manual step: a repository-only hook when it cannot check whether git tracks the file (a version 4 git index, for example), or a Git Bash line whose home folder or Node.js path holds `$` or a backtick. A Node.js path in a repository's hook entry that leads into the repository is never accessed; the status view shows it as "check by hand" (#146, #147, #150).
- **Open session** for every agent: Claude Code, Codex CLI, GitHub Copilot, opencode and pi, on macOS, Linux and Windows. One click resumes the session in a new terminal with the agent's own command, after checking that the agent has it on your machine; nothing opens, and no new session starts, if it does not. Claude Code's terminal is no longer restored after a reload or restart (#97, #87).

### Changed
- Without Node.js 18 or newer, WhoPrompted shows an error on every window load, with no way to hide it, and sets up nothing. Before, it was a warning you could hide (#96).
- Setup is offered once per machine, not once per editor: each SSH host, WSL distribution or dev container gets its own offer, also after a container rebuild. On a remote machine you already used with 1.1 you may see it once more, if an agent there has no hook (#59).

### Security
- A repository file committed as a link to an endless device, a pipe or a huge file could use up memory or stall the extension when WhoPrompted read it. Hook, settings and ignore files must now be regular files of at most 4 MB; anything else is left alone, and setup shows a manual step with the reason, also for a file of your own over that size (#149).
- Windows: WhoPrompted no longer opens agent hook files or `.agent-trace/` records that a repository commits as symbolic links. A link to a network share could make Windows send your sign-in credentials to that server (GHSA-xxh6-4mq2-r2ph).
- Repairing or removing WhoPrompted's block in the `pre-commit` hook no longer writes through a link the repository commits. A hook file that is a symbolic link, or sits behind one, or leads outside the repository gets a manual step instead (#72).

### Fixed
- An edit with very many separate changes (more than about 6,850) is no longer dropped whole: it is split into several records. The limits on what the editor reads still apply (see the README's known limits) (#26).
- Setting up two or more agents for this repository only in one run no longer leaves the second agent's hook file visible to git (#136).
- When the Node.js path holds a character a shell line cannot hold safely, the manual step no longer shows a line built from that path, which would have captured nothing without any message. It gives the reason and the fix (#153).
- Files that are not UTF-8 (Latin-1, UTF-16) are no longer damaged. Setup and Remove leave such a `.gitignore`, `.gitattributes`, `info/exclude`, `pre-commit` or agent settings file unchanged and show a manual step with the reason; Restore writes the backup back byte for byte, and "already matches" now means identical bytes (#58).
- Sharing works in a sparse checkout that leaves out `.agent-trace/`. Before, every commit there failed to share, silently, and the records piled up on your machine. They go out with your next commit of their file. Teammates' records show only if you include the folder (see the README's known limits) (#50).
- The edits of a file you rename or move before committing are shared under its new name, in the commit that renames it, as long as git reports a rename (it does not for a file never committed before or one rewritten almost entirely). Before, they were never shared. Edits committed before the rename still show only under the old name (#56).
- Codex CLI and GitHub Copilot no longer record an edit to a file over 4 MB, the limit opencode and pi already had. The size is measured when the hook runs, after the edit; the other files of the same edit are still recorded. Claude Code has no limit (#123).
- Remove all data lists the hooks it removes, and shows their diffs, in the same order every time (sorted by file). On Windows its list of things to delete by hand no longer depends on another screen's wording. If its result document cannot be opened, the final notification still appears with the counts and the uninstall advice (#123).
- A commit made through a scratch git index (a `GIT_INDEX_FILE` not named `index`) no longer leaves its records in WhoPrompted's local store on every later run (#69).
- Capturing a Write of a very large file (over 20,000 lines) skips the slower whitespace-insensitive comparison for every line that landed in the file unchanged (#70).
- A failed `git` call while sharing no longer looks like "nothing is staged": WhoPrompted leaves everything as it is and shares with a later commit (#56).
- The sharing setup's preview of the clone's git config now shows it exactly as git writes it. Before, the hook command was shown in quotes that git does not write, so the file after Apply differed from the diff you approved (#83). Remove's and Remove all data's preview of it is now git's own output too: before, it dropped the final newline when WhoPrompted's section was the last one in the file, so the file differed by one byte from the diff you approved (#142).

## [1.1.0] - 2026-12-13

A minor release: four more agents, "a person" for lines you rewrite by typing, `changed since` on lines something else changed, and **Remove all data**. The record format is unchanged, and records written by 1.0.x read as before.

### Added
- **Codex CLI** capture on macOS and Linux. Onboarding adds a `PostToolUse` hook on `apply_patch` to Codex's `hooks.json` (all projects, or this repository only). Codex runs it only after you trust it with `/hooks`; WhoPrompted never does that for you. Needs Codex 0.124.0 or newer (#88).
- **opencode 2.x** capture on macOS, Linux and Windows. Onboarding writes one small loader file into opencode's `plugins/` folder; the capture runs inside opencode, so no program starts per edit. A whole-file write credits only the lines that changed. The edits opencode has waiting are held in at most 32 MB of memory (#89, #107).
- **pi 1.x** capture on macOS, Linux and Windows. Onboarding writes one small loader file into pi's `extensions/` folder; run `/reload` in pi or restart it afterwards (#90).
- **GitHub Copilot** capture (agent mode in VS Code and the Copilot CLI) on macOS and Linux. WhoPrompted writes its own hook file: all projects, this repository only, or committed for your team (shown as a file you will commit; a teammate captures from it only after setting up Copilot in WhoPrompted on their machine). The model is read from Copilot's local session log. When it is not in the log yet, the hover first shows "model unknown", then looks again, and the commit looks once more (#92, #113). Checked by hand only through Copilot Fusion so far.
- Lines you rewrite by typing show "a person · rewrote it <when>". Only typing counts: paste, delete, accepted suggestions, formatters and other tools never credit you. This stays on your machine (#15).
- A line inside an agent's block that something else changed (a formatter, a script, a paste) shows `changed since <agent> wrote it`, so you can still open the session behind it (#80).
- A start-up notice names agents that WhoPrompted newly supports, that are installed on your machine and not set up. Each agent is offered once per user account, across windows and editors (#18).
- **Remove all data...** in Manage agent hooks deletes every hook WhoPrompted recorded (in every clone), the uncommitted records it can find, `~/.whoprompted/` (backups included) and this editor's saved state, after one confirmation. Committed files stay. Run it before uninstalling the extension (#115).

### Changed
- Hover and the line note stay fast as trace history grows: after a change WhoPrompted re-reads only the packs and records that changed, not the whole history (#55).
- Uninstalling the extension also removes the Copilot launcher `~/.whoprompted/copilot.sh`. A committed Copilot hook file stays in place (#92).

### Fixed
- Codex and Copilot capture no longer read or record a file outside the project, or a pipe or device file, and Copilot credits only a call that succeeded. A path the agent names is checked as opencode's and pi's are (#119).
- A short or repeated line such as `}` or `return false;` showed the newest agent that wrote the same text, anywhere in the file. It now shows an agent only inside a block of two or more lines from one agent edit (#57).
- A crafted trace pack in a repository could stall the editor. Packs above 16 MB are skipped, each file keeps its newest 50,000 ranges and 500,000 line hashes, and the matching work per hover or keystroke is bounded (#32).
- On macOS, Manage agent hooks could run a Node.js path inside the repository when it was spelled in different letter case. Folders are now compared by identity (#33).

### Internal
- Capture is split into one part per agent behind a shared writer, so adding an agent no longer touches the shared code; Claude Code's hook line and records are unchanged (#54).
- 125 new tests (262 in all), including the consent checks of onboarding and Remove, and a check that `package.json` and the code agree (#53).
- `@vscode/vsce`'s `minimatch` is overridden to a patched version; `npm audit` reports nothing (#34).

## [1.0.1] - 2026-12-11

A patch release: bug fixes and internal checks, no new features and no change to the record format.

### Changed
- The store listing has search keywords and the categories AI and Visualization, and its README links point at `main` (#44).
- The README states that attribution follows a line within its file (renaming or moving code to another file drops it), and describes more exactly when records from other tools show (#44).
- Records on your machine can now name the agent that wrote them. A record with no agent name is still read as Claude Code, so nothing changes today; it keeps a later version, which records other agents, from being shown as Claude Code in an older install (#51).

### Fixed
- When a formatter or another editor changed the file before capture ran, the lines it moved could show the agent as their author. Capture now records the agent's own lines, so only lines the agent wrote are attributed (#45).
- After `git commit <path>` or `git commit --only <path>`, the next ordinary commit no longer deletes the trace pack, and the attribution it holds is kept (#46).
- Setting up again now replaces a WhoPrompted hook whose Node.js was removed or moved (for example after an nvm upgrade), in Claude Code settings and in the git hook, instead of saying "Nothing to change". The status view already marks such a hook as broken (#47).
- A `package.json` with `"type": "module"` in a folder above `~/.whoprompted/` no longer breaks the hook: the extension writes `~/.whoprompted/package.json` marking it CommonJS, and uninstall removes it (#48).
- Setup, status, Remove and Open session now use the same Claude Code config folder: `$CLAUDE_CONFIG_DIR` when absolute, otherwise `~/.claude`. The hook was written to `~/.claude/settings.json` even when Claude Code reads another folder (#49).
- The manual Windows git hook line ends with `|| true`, so a missing `hook.js` or Node never blocks a commit.

### Internal
- Every pull request into `main` and every publish now runs the full release checks, and the actions in the workflows are pinned by commit SHA (#52, #35).

## [1.0.0] - 2026-12-10

First public release. WhoPrompted shows which AI agent wrote a line of code, which model, and which session, right in the editor.

### Added
- Capture of Claude Code edits as [Agent Trace](https://agent-trace.dev) records, written by a hook as the agent edits (#2).
- Hover on an agent-written line shows the agent, model, session ID and when; the line under your cursor also gets a faint end-of-line note (setting `whoprompted.annotation.enabled`) (#3).
- Attribution follows the line's content, so it survives lines inserted above, moved or copied blocks, re-indenting, undo and a restart, and it shows on a teammate's clone after commit and pull (#5).
- **Open session** in the hover resumes the Claude Code session in a VS Code terminal (needs the `claude` command-line tool) (#11).
- Onboarding finds your agents and sets up capture for all projects or one repository. Every change is shown as a diff first and nothing is written until you click Apply (#4).
- **WhoPrompted: Manage agent hooks** shows the status of the hooks and can Remove or Restore them. Uninstalling the extension removes its hooks at the next editor start (#13).
- Published to the VS Code Marketplace and Open VSX as `PrakashSewani.whoprompted` (#8).

### Fixed
- Backup copies of same-named files no longer collide, so uninstall and Remove clean up every clone (#25).
- On Windows the share step runs git only by absolute path, never a `git.exe` from the repository root (#36).
- The store listing and README now describe v1 correctly: Claude Code only (#28).

### Known limits
- Edits made by shell commands (`sed`, scripts, formatters) are not recorded.
- Windows setup is manual for now (#7).
- v1 supports Claude Code only; other agents are not recorded.
- Code written before you set up capture shows no agent.
- A record with more than about 6,850 separate ranges is dropped (#26).

[Unreleased]: https://github.com/WhoPrompted/extension/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/WhoPrompted/extension/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/WhoPrompted/extension/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/WhoPrompted/extension/releases/tag/v1.0.1
[1.0.0]: https://github.com/WhoPrompted/extension/releases/tag/v1.0.0

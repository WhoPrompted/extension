# Changelog

All notable changes are recorded here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [SemVer](https://semver.org/).
The release PR updates this file (see the `release-procedure` skill).

## [Unreleased]

### Added
- **Remove all data...** in Manage agent hooks deletes every hook WhoPrompted recorded (in every clone), the uncommitted records it can find, `~/.whoprompted/` (backups included) and this editor's saved state, after one confirmation. Committed files stay. Run it before uninstalling the extension (#115).
- A start-up notice names agents that WhoPrompted newly supports, that are installed on your machine and not set up. Each agent is offered once per user account, across windows and editors (#18).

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

[Unreleased]: https://github.com/WhoPrompted/extension/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/WhoPrompted/extension/releases/tag/v1.0.0

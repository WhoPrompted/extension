![WhoPrompted](images/readme-banner.png)

# WhoPrompted

See which AI agent, model and session wrote each line of code, on hover in VS Code: GitLens, but for agents.

## Install

**Requires Node.js 18 or newer** on the machine where your agent runs: the capture hooks of Claude Code, Codex CLI and GitHub Copilot are a Node script, and WhoPrompted looks for Node before it sets up any agent, opencode and pi included (they capture inside their own process and need no Node while they run). Without Node.js, WhoPrompted shows an error on every window load (it cannot be hidden) and sets up nothing. Setup is automatic on macOS and Linux. On Windows it is automatic for Claude Code, Copilot, opencode and pi; Codex CLI is not captured there, and sharing records with commits (the git hook) is a manual step.

Install **WhoPrompted** (`PrakashSewani.whoprompted`) from the Extensions view in VS Code, from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=PrakashSewani.whoprompted), or from [Open VSX](https://open-vsx.org/extension/PrakashSewani/whoprompted) for VSCodium, Cursor and Windsurf (now Devin Desktop). Only VS Code is tested by the maintainer; the forks are best-effort.

**Known limits**
- Edits made by shell commands (`sed`, scripts, formatters) are not recorded: agents run those without an edit hook. A line such a command changes inside an agent's block shows `changed since <agent> wrote it`.
- `changed since` can also appear on an unrelated line: two partial copies of one block with exactly the missing number of lines between them, or an unchanged short line between two changed lines. It always names the agent that wrote the surrounding lines.
- "A person" is credited only for typing the editor can see. An extension that types through the `type` command, or a paste of 1 or 2 characters, at your cursor is credited as you. Not tested: a real IME composition, an AI item in the suggestion list, an edit from a second window, a Vim-style extension, and macOS keys (tested on Windows). Your rewrite stays on this machine and does not reach teammates yet.
- Claude Code, Codex CLI, opencode, pi and GitHub Copilot (agent mode and the Copilot CLI) are supported. Other agents are not recorded.
- Open session needs the agent's own command-line tool. On Windows it starts a `.exe` (the installers' own, or the program inside an npm package) and never a `.cmd` file; an install it cannot resolve that way (pnpm or Volta shims, for example) gets the "cannot be started" message. If you set the folder where an agent keeps its sessions only in a shell or a setting the editor cannot see, Open session reports it as not found there.
- Windows: Claude Code, Copilot, opencode and pi are set up and recorded automatically. Codex CLI is set up the same way and needs Codex 0.131.0 or newer there. Copilot on Windows needs Windows PowerShell 5.1 or PowerShell 7 to be allowed to start; WhoPrompted changes no Windows setting. Not yet confirmed on a real Windows machine: how Copilot treats an older committed hook file there, how it runs the Windows command, and how Codex runs its Windows command in PowerShell 7, Windows PowerShell and cmd and whether it shows anything when Node.js or the hook copy is missing. If Codex picks the Microsoft Store build of PowerShell, users report that every Codex hook fails with "Access is denied" before WhoPrompted's command runs; WhoPrompted cannot prevent that. Sharing records with commits needs the git commit hook, which is a manual step on Windows (below). If Claude Code is older than 2.1.139 or its version cannot be read, setup writes a line that runs through Git Bash, which Claude Code then needs on Windows. If Node.js or `~/.whoprompted/hook.js` goes missing on Windows, Claude Code shows a hook error on each edit until you set up again or remove the hook.
- opencode 2.x only: opencode 1.x (the `opencode-ai` package) uses a different plugin API and is not recorded. Edits opencode makes through shell commands are not recorded. A line opencode wrote in a session whose model WhoPrompted had not seen yet (for example when opencode was already running) shows "model unknown". When opencode is already holding about 32 MB of files waiting for their edit to finish (many large files edited at once), the oldest waiting edit is not recorded.
- pi 1.x only (`@earendil-works/pi-coding-agent`): pi 0.x (the old `@mariozechner` package) is not recorded. Edits pi makes through its shell tools are not recorded. `pi -ne` (`--no-extensions`) captures nothing. WhoPrompted looks for pi's folder in `PI_CODING_AGENT_DIR` as VS Code sees it, or `~/.pi/agent`; `--agent-dir`, or a variable set only in pi's own shell, is not seen (the status row shows the path it checked). Two edits to one file in one pi message also credit the first edit's lines to the second record. Edits pi's `codemode` makes through its built-in `edit` and `write` are captured. After setup, pi needs `/reload` or a restart; this has not been checked against a running pi yet.
- Edits Codex makes through shell commands other than `apply_patch` are not recorded.
- Copilot was checked by hand on macOS with Copilot's automatic model choice. A model you pick yourself is recorded in the same log, the same way. VS Code's agent mode uses the same hook and session log and is expected to behave the same. Inline completions are not captured, nor are edits made through shell commands or Copilot's cloud agent, and VS Code's legacy Local session target is not captured. The model comes from a local log Copilot does not document, and Copilot writes it to that log slightly after the edit: the first hover on a new Copilot edit can show "model unknown". WhoPrompted looks again on a later hover (at most every few seconds) and once more when you commit, so the model normally appears. When it is never found, "model unknown" stays; it is never guessed. A committed Copilot hook file captures for a teammate only after they set up Copilot in WhoPrompted on their own machine.
- Sparse checkout: the editor reads only the packs that are checked out. If your sparse definition leaves out `.agent-trace/`, teammates' records do not show, and your own shared ones stop showing once git tidies the folder away (for example on a branch switch). Your commits still carry your records. To see everyone's, include the folder (cone mode: `git sparse-checkout add .agent-trace`).
- Code written before you set up capture shows no agent.
- A record with more than about 6,850 separate ranges is dropped (#26).
- Memory grows with all the trace history loaded in a window; there is no total limit.
- The first hover on an edit from a new Claude Code turn may show "model unknown"; the next hover shows the model.
- Trace packs are capped so a crafted one cannot freeze the editor: a pack above 16 MB, or one that is not a regular file, is skipped; each file keeps its newest 50,000 ranges and 500,000 line hashes (older lines may show no agent); a line is checked against at most 100,000 lines and 8,000,000 characters of whole-range records per hover or keystroke, past that it shows nothing, so a single whole-range record longer than 100,000 lines never shows (#32). On a very long history of one file with many long repeated lines, the per-version matching budget can run out before the last lines of the file: those lines show nothing (#57).

From source: `npm ci && npm run package`, then `code --install-extension whoprompted-<version>.vsix`.

## Usage

Open a file in a git repository that holds Agent Trace records (committed in `.agent-trace/`, or captured on this machine and not yet committed).

Hover a line an agent wrote to see the agent, model, session ID and when. A line inside an agent's block that something changed afterwards (you, a formatter, a script) shows the same hover starting with `changed since <agent> wrote it`, and its note ends with `· changed since`, so you can still open the session behind it. The line your cursor is on also gets a faint end-of-line note; turn it off with the setting `whoprompted.annotation.enabled`.

On a line from Claude Code, Codex CLI, GitHub Copilot, opencode or pi, **Open session** resumes that session in a new VS Code terminal, with that agent's own resume command (for example `claude --resume <id>` or `codex resume <id>`). It needs the agent's command-line tool (an editor extension alone is not enough) and runs on macOS, Linux and Windows. Before it opens anything WhoPrompted checks that the agent has the session on your machine, by file names in the agent's own session folder (for opencode, by asking opencode itself). If it does not find it (a teammate recorded it, you moved or archived it, or the agent removed it), or cannot check, or the tool is not found, you get one message and can copy the ID instead; nothing opens and no new session is started. The terminal is not restored after you reload the window or restart the editor: one click opens it again, and no agent starts by itself. Codex and pi may ask a question of their own when you are in another folder. Not yet confirmed on a real Windows machine: every Windows launch, and whether a session from Copilot in VS Code agent mode resumes in the Copilot CLI.

When you type into a line an agent wrote, it shows "a person · rewrote it <when>" after about a second. It names nobody and has no session link. Only typing counts: pasting, deleting, accepting a suggestion, formatters, quick fixes, other extensions and agents never credit you; those lines show `changed since <agent> wrote it` or nothing. This stays on your machine; sharing it with teammates is planned (#82).

Attribution follows the line's content. It survives lines inserted above, moved or copied blocks (both copies show the agent), re-indenting, undo and a restart. It shows on a teammate's clone after commit and pull. It follows a line within its file: renaming the file or moving code to another file drops it.

When a line shows nothing:
- You changed it at the edge of a block, added it between agent lines, or rewrote the whole block, or something changed it and the line count between the agent's unchanged lines differs (for example a formatter splitting one line in two). A rewrite of a single short or repeated line (for example a lone `}`) shows nothing, and so does a rewrite that equals another agent line in the file (that line shows the agent).
- The buffer has unsaved changes to it.
- Its record has no per-line hashes (one from another tool) and the whole range no longer matches at its recorded position.
- The file could not be read when the edit was captured.
- It is short (at most 12 letters or digits, such as `}`, `return false;` or `init();`) or appears more than once in the file, and it is not part of a block: a short or repeated line shows the agent only together with the lines beside it from the same edit, in order, and at least one of them longer. An agent edit made only of short lines shows no agent, even in place, and neither does a lone line copied elsewhere in the file.

Two or more lines you type that repeat, in order, adjacent lines an agent wrote show the agent, as a copied block would. A single line shows it only if it is long and appears once in the file.

### Set up capture (Claude Code, Codex CLI, GitHub Copilot, opencode and pi)

On first start (and any time via the Command Palette: **WhoPrompted: Manage agent hooks**) the extension finds your agents and asks whether capture should run for all projects or this repository only. It also offers to set up sharing for the current repository. It shows every change as a diff first and writes nothing until you click Apply.

Four things are kept current on every start, before you click anything, all in `~/.whoprompted/`: the extension's own copy of `hook.js` (with a small `package.json` that marks it CommonJS, so a `"type": "module"` package.json in a parent folder cannot break it), a `version` file, the `editors.json` list of editors that have WhoPrompted, and `plugin.cjs`, the code opencode's and pi's loaders run. If you set up Copilot, its launcher `copilot.sh` is also kept pointing at the current Node.js. No setting, hook or repository file is touched before Apply.

Files it changes are backed up to `~/.whoprompted/backups/` first (with an `index.json` log), and writes are atomic. It never edits a settings file that git tracks, a husky/lefthook/pre-commit-framework file, or anything it cannot parse. In those cases it shows manual steps instead.

Hooks run from the copy of `hook.js` in `~/.whoprompted/`, so updating the extension never breaks them. Claude Code's settings are read from `$CLAUDE_CONFIG_DIR` when that is set to an absolute path, otherwise from `~/.claude`. Setting up again replaces a WhoPrompted hook whose Node.js was removed or moved.

**Codex CLI.** Onboarding lists Codex CLI when it finds it, and installs a `PostToolUse` hook on `apply_patch` into Codex's `hooks.json`: `$CODEX_HOME/hooks.json` for all projects (`~/.codex/hooks.json` when `CODEX_HOME` is not set to an absolute path; the diff shows the path), or `<repo>/.codex/hooks.json` for this repository only. It never writes Codex's `config.toml`, and it refuses a repository `hooks.json` that git tracks (choose all projects instead); an untracked one is kept out of git through the clone's `info/exclude`. If it can read the version of the `codex` command and that is older than 0.124.0 (0.131.0 on Windows), it installs nothing and says so. On Windows, Codex found through npm is not refused because its version could not be started: WhoPrompted reads the version from the npm package instead, and if it still cannot read it, setup goes on and states the minimum. On Windows the hook entry also holds a `commandWindows` line that starts `cmd.exe` with absolute paths, built to run in PowerShell 7, Windows PowerShell and cmd and to show nothing when Node.js or the hook copy is missing (not yet confirmed on a real Windows machine); setup refuses, with the reason, a path it cannot use safely (not on a drive letter, or with characters such as `&`, `%` or `"`), and a repository file is kept out of git without running git.

**Codex runs the hook only after you trust it.** WhoPrompted cannot do this for you and never writes Codex's trust record. After setup, open Codex, run `/hooks`, review the WhoPrompted hook and trust it. For a repository hook, Codex loads it only in a project you have trusted. If the hook changes (for example, a different Node.js), trust it again. The status view always reminds you of this for Codex, because it cannot see Codex's trust.

A Codex line shows Codex CLI, the model from Codex's edit event, the session ID and the time. The version is shown as unknown. Codex's `apply_patch` can change several files at once: each file gets its own record, and a deleted file gets none.

**GitHub Copilot.** Onboarding lists GitHub Copilot when it finds it (agent mode in VS Code and the Copilot CLI) and writes WhoPrompted's own hook file, never editing another hook file of yours, at one of three places: all projects (`~/.copilot/hooks/whoprompted.json`, or under `$COPILOT_HOME` when that is set to an absolute path; the diff shows the path), this repository only (`.github/hooks/whoprompted.local.json`, kept out of git through the clone's `info/exclude`, and refused if git tracks it), or **committed for your team** (`.github/hooks/whoprompted.json`). The diff marks the committed file as one you will commit and share with your team. Every entry calls a small launcher written on your machine only after you approve the setup (`~/.whoprompted/copilot.sh`, or `copilot.node` on Windows, a one-line file holding your Node.js path that a fixed PowerShell command reads), so a committed file holds no path or name from your machine. For a teammate who pulls it, it does nothing, quietly, until they set up Copilot in WhoPrompted themselves (that writes only the launcher and changes no repository file). A Copilot line shows GitHub Copilot, the model Copilot used for that edit, the session ID and the time (the version is shown as unknown). Only lines Copilot added or changed are credited, and a created file credits all its lines. On Windows the same three places work, with no Windows setting changed and no git program started. A hook file committed before 1.2 has only the macOS and Linux command: choosing the committed place on Windows offers a diff that adds the Windows command to WhoPrompted's entry (a file you will commit and share), and Manage agent hooks shows that file as not working on Windows until then. On macOS and Linux such a file keeps counting as set up and is never changed without a new setup.

**opencode (macOS, Linux and Windows).** Onboarding lists opencode when it finds it and writes one small file, `whoprompted.js`, into opencode's plugins folder: `~/.config/opencode/plugins/` for all projects (the diff shows the path), or `<repo>/.opencode/plugins/` for this repository only (macOS and Linux; on Windows only all projects is offered). opencode loads plugins from those folders and reloads them by itself, so there is nothing to restart. The file only loads `~/.whoprompted/plugin.cjs`, which runs inside opencode: no program is started per edit and Node.js is not used for opencode's own capture. It refuses a repository file that git tracks (choose all projects instead); an untracked one is kept out of git through the clone's `info/exclude`, and it never overwrites a `whoprompted.js` it did not write.

**pi (macOS, Linux and Windows).** Onboarding lists pi when it finds it and writes one small file, `whoprompted.js`, into pi's extensions folder: `<agent-dir>/extensions/` for all projects (`$PI_CODING_AGENT_DIR`, or `~/.pi/agent`; the diff shows the path), or `<repo>/.pi/extensions/` for this repository only (macOS and Linux; on Windows only all projects is offered). **Run `/reload` in pi or restart it** before capture starts. For a repository file, pi asks to trust the project the first time it sees a `.pi` folder, and loads the file only once the project is trusted. The file only loads `~/.whoprompted/plugin.cjs`, which runs inside pi: no program is started per edit. It refuses a repository file that git tracks (choose all projects instead); an untracked one is kept out of git through the clone's `info/exclude`, and it never overwrites a `whoprompted.js` it did not write.

A pi line shows pi, the model pi used (as `provider/model`; "model unknown" when pi gave none), the session ID and the time; the version is shown as unknown. Only lines pi added or changed are credited: a whole-file write over an existing file credits only the lines that differ, and a created file credits all its lines.

An opencode line shows opencode, the model opencode used for the session (as `provider/model`), the session ID and the time; the version is shown as unknown. WhoPrompted compares each file before and after opencode's edit, so a whole-file write over an existing file credits only the lines that changed, and a created file credits all its lines. A change that touches several files gets one record per file.

When a later version of WhoPrompted supports an agent that is installed on your machine and not set up, it shows one notice at start-up naming it, with Set up and Don't ask again. Each agent is offered once per user account, across windows and editors: closing the notice counts, and an agent you already set up, or set up and removed, is never offered. Manage agent hooks still sets any agent up.

### Check, remove or restore hooks

**WhoPrompted: Manage agent hooks** shows what is installed (all projects, this repository, this clone's git hook), flags a hook that cannot run (for example the Node.js it points to was removed), and offers **Remove** and **Restore from a backup**. Both show a diff first and write nothing until you click Apply. Remove takes out only what WhoPrompted added; the committed `.gitignore` and `.gitattributes` lines stay. Restore puts a backed-up file back exactly (restoring a clone's git config also reverts any remotes or upstreams changed since; Remove is the narrower way). Restore refuses a file that is, or sits under, a symlink, and says so. On Windows the view reads the Claude Code settings files, the Codex `hooks.json` files, the Copilot hook files and the opencode and pi loaders; Remove takes out those entries or files when you apply it and shows a manual step for the git hook. A Claude Code hook you pasted by hand under the old manual steps is listed too, and setup replaces it. A Copilot hook shows as a GitHub Copilot row for each place (all projects, this repository, committed) and is flagged when the launcher or its Node.js is missing; Remove takes out only WhoPrompted's entry from its own file, and removing the committed file is marked as a change you will commit. A Codex hook shows as a Codex CLI row (all projects, this repository) and is removed with the other hooks; Remove takes out only WhoPrompted's entry and leaves the rest of `hooks.json`. An opencode plugin shows as an opencode row, installed only while `~/.whoprompted/plugin.cjs` is also there, and Remove deletes the `whoprompted.js` file WhoPrompted wrote (on Windows too). A pi extension is listed the same way, as a pi row (with the path it checked), and removed the same way.

**Files that are not UTF-8.** WhoPrompted edits a `.gitignore`, `.gitattributes`, git `info/exclude`, `pre-commit` or agent settings file only if it is UTF-8 text. One saved as Latin-1 or UTF-16 is left unchanged: setup and Remove show a manual step that says why, and the other changes in the same run still go ahead (a hook kept out of git by an `info/exclude` line that cannot be written is not written either). Remove all data skips such a file and names it; uninstalling skips it without a message. Save the file as UTF-8 and run it again. A UTF-8 byte order mark is kept, except that setup shows the manual step for an agent settings file that has one. Restore writes the backup back byte for byte, whatever its encoding or line endings, and says before you click Apply when the diff may not show a file correctly.

**Remove all data** (in Manage agent hooks) is the way to leave nothing of WhoPrompted behind. Run it **before** uninstalling the extension: VS Code cannot ask anything at uninstall. It opens a list of what it will delete, shows each hook change as a diff, and asks once. It deletes every hook WhoPrompted recorded, in every clone, `~/.whoprompted/` (hook copies, the backups, the editor list and the notes of which agents were offered; **Restore from a backup** can then no longer undo anything), the uncommitted records it can find (in the clones it set up and in the open repository, with their worktrees) and this editor's saved state. Any other editor with WhoPrompted loses its hooks too. A file or folder that is, or sits under, a symlink is skipped and named. On Windows it also lists the hooks you must delete by hand. Afterwards, uninstall the extension before reloading: a reload recreates `~/.whoprompted/` and offers setup again. What stays: committed `.agent-trace/` records, committed hook files (such as the Copilot hook file), the committed `.gitignore` and `.gitattributes` lines, hooks you added by hand, uncommitted records in clones WhoPrompted never set up (they are not searched for), other editors' saved state, and uncommitted `.agent-trace/` files in a working tree.

**Uninstalling the extension** removes the hooks WhoPrompted set up, in every clone it recorded, and deletes `~/.whoprompted/hook.js` (and its `package.json`), `plugin.cjs` and the Copilot launcher (`copilot.sh`, or `copilot.node` on Windows), so hooks you added by hand stop running too. VS Code does this when the editor next starts, and only once no other editor on your machine still has WhoPrompted; until then the hooks keep running. A committed Copilot hook file stays in place, so uninstalling changes nothing your teammates see in git; it does nothing without WhoPrompted. Backups, the notes of which agents were offered (so "Don't ask again" survives a reinstall), uncommitted records, the saved state and `.agent-trace/` records are kept; to leave no data behind, run **Remove all data** (above) first. On Windows it removes the Claude Code and Codex CLI entries and the personal and local-only Copilot hook files WhoPrompted added, the Copilot launcher, `plugin.cjs` and the opencode and pi loader files WhoPrompted created, and nothing else. Without a message, it skips any file that is, or sits under, a symlink: a repository reached through a symlinked folder (for example `~/code` linked to `/Volumes/x`), or one under `/tmp` on macOS. Remove those hooks by hand (see Manual setup).

### Manual setup (Windows git hook, or if you prefer to do it by hand)

Capture records which lines Claude Code wrote, with its model and session, as [Agent Trace](https://agent-trace.dev) records. It prints nothing,
adds nothing to the agent's context and makes no network calls. Two parts: a Claude Code hook that records each edit, and a git hook that
shares the records with your commits. Both use `hook.js`; below, `/abs/path/to/hook.js` is its absolute path: `~/.whoprompted/hook.js` once the extension has run (on Windows too, where the extension keeps it current), or `dist/hook.js` after `npm ci && npm run build`. On Windows the extension sets up the Claude Code hook itself; the steps below are for the git hook, and for Claude Code if you prefer to do it by hand (use forward slashes in the paths).

**1. Claude Code hook (per user).** Add to `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`, if you set that) or the repo's `.claude/settings.local.json`. Do not put it in committed
project settings: teammates without WhoPrompted would get a failing hook.

```json
{ "hooks": { "PostToolUse": [ { "matcher": "Edit|Write", "hooks": [ { "type": "command", "command": "node /abs/path/to/hook.js" } ] } ] } }
```

**2. Git hook (per clone).** Add to `.git/hooks/pre-commit` and make it executable. It does nothing and exits 0 if `hook.js` or Node is missing.

```sh
#!/bin/sh
HOOK=/abs/path/to/hook.js
[ -f "$HOOK" ] && command -v node >/dev/null 2>&1 && node "$HOOK" share || true
```

If the clone already has a pre-commit hook (husky, lefthook, the pre-commit framework, `core.hooksPath`), add the last two lines to it instead
of replacing it. Keep `|| true`; do not use `exit 0`, which would hide a failure of the hooks before it. If the hook is skipped
(`--no-verify`, some Git GUIs), records stay on your machine and are shared with the next commit that runs it.

**3. Two lines per repository.** The packs live in `.agent-trace/`, which is gitignored on purpose so it stays out of `git status` and content searches.

```
# .gitignore
/.agent-trace/
# .gitattributes
.agent-trace/** -diff linguist-generated=true
```

**How it works.** Each edit becomes a record in `<git-dir>/whoprompted/pending/`. When you commit, records for files in that commit are
written to one new `.agent-trace/<time>-<random>.jsonl` and added to the commit, so they travel with it through push, pull, squash and merge.
Edits you never commit stay local. Records hold a hash of each range (taken from the file as saved, right after the edit), never source text, prompts or machine paths. `find` and `ls -a` can
still list the pack files; content searches and `git status` do not.

**Turn it off.** Run **WhoPrompted: Manage agent hooks** and choose **Remove** (macOS and Linux; it shows a diff first), or do it by hand: remove the Claude Code hook entry (stops new records) and the git hook lines (stops sharing). Delete `<git-dir>/whoprompted/`
to drop records not yet committed.

Not captured yet: changes made by shell commands (`sed`, formatters), notebooks, and agents other than Claude Code, Codex CLI, opencode, pi and GitHub Copilot (the manual steps above are for Claude Code).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md). How the extension treats untrusted repositories: [docs/security.md](docs/security.md).

## License

[MIT](LICENSE)

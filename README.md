![WhoPrompted](images/readme-banner.png)

# WhoPrompted

See which AI agent, model and session wrote each line of code, on hover in VS Code: GitLens, but for agents.

## Install

Not published yet. It will ship on the VS Code Marketplace and Open VSX.

From source: `npm ci && npm run package`, then `code --install-extension whoprompted-<version>.vsix`.

## Usage

Open a file in a git repository that holds Agent Trace records (committed in `.agent-trace/`, or captured on this machine and not yet committed).
Hover a line an agent wrote to see the agent, model, short session ID and when, with a **Copy session ID** link for the full ID. The line your
cursor is on also gets a faint end-of-line note; turn it off with the setting `whoprompted.annotation.enabled`. A line shows nothing if its content
no longer matches what the record describes (you edited it, or it has unsaved changes), or if the record has no `sha256:` content hash. Following moved lines is not built yet.

### Capture Claude Code edits (manual setup, until onboarding ships)

Capture records which lines Claude Code wrote, with its model and session, as [Agent Trace](https://agent-trace.dev) records. It prints nothing,
adds nothing to the agent's context and makes no network calls. Two parts: a Claude Code hook that records each edit, and a git hook that
shares the records with your commits. Both use `dist/hook.js` (`npm ci && npm run build`); below, `/abs/path/to/dist/hook.js` is its absolute path.

**1. Claude Code hook (per user).** Add to `~/.claude/settings.json` or the repo's `.claude/settings.local.json`. Do not put it in committed
project settings: teammates without WhoPrompted would get a failing hook.

```json
{ "hooks": { "PostToolUse": [ { "matcher": "Edit|Write", "hooks": [ { "type": "command", "command": "node /abs/path/to/dist/hook.js" } ] } ] } }
```

**2. Git hook (per clone).** Add to `.git/hooks/pre-commit` and make it executable. It does nothing and exits 0 if `hook.js` or Node is missing.

```sh
#!/bin/sh
HOOK=/abs/path/to/dist/hook.js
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

**Turn it off.** Remove the Claude Code hook entry (stops new records) and the git hook lines (stops sharing). Delete `<git-dir>/whoprompted/`
to drop records not yet committed.

Not captured yet: changes made by shell commands (`sed`, formatters), notebooks, and agents other than Claude Code.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

## How this repo is run

Work flows through GitHub Issues with human-approved gates, built by a small team of Claude Code agents, feature-first. See
[`AGENTS.md`](AGENTS.md) for the contract and [`docs/workflow.md`](docs/workflow.md) for the flow.

| Command | What it does |
|---|---|
| `/idea <text>` | Capture an idea as an issue |
| `/plan <#>` | **G1.** Approve the idea; plan drafted and architect-reviewed |
| `/approve <#>` | **G2.** Accept the reviewed plan; it is queued |
| `/build <#>` | Implement on a feature branch, PR into `dev` |
| `/review <#>` | Review the PR against the plan; you merge (**G3**) |
| `/harden` | Switch to hardening: tests, security, docs |
| `/release` | **G4.** Version, changelog, `dev` to `main` |
| `/phase`, `/status` | Show or switch the phase; cheap status board |

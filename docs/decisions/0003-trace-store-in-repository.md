# 0003. Share trace records through the repository as write-once files added at commit time

- Status: accepted; the capture read and hash rules are amended by [ADR 0005](0005-capture-hashes-the-edited-file.md); the record gains per-line hashes by [ADR 0008](0008-match-lines-by-content.md)
- Date: 2026-12-09
- Issue: #2

## Context
- **Sharing.** The human chose to share records through the repository, so another machine that clones or pulls sees them.
- **History rewrites.** Records must survive squash, rebase and merge (this repo squash-merges) and never conflict.
- **Token cost.** Records must stay out of `git status`, which Claude Code reads at session start, and out of agents' searches.
- **Ignored files.** Nothing about ignored files may be shared.
- **Capture budget.** Capture runs on every edit: it prints nothing, exits 0 and finishes in under 50 ms.
  - Node cold start is about 24 ms and a git spawn about 5 ms (measured on macOS, 2026-12-09).
- **Search behaviour.** On macOS and Linux, Claude Code searches with `find`/`grep` (embedded bfs/ugrep) through Bash. Glob and Grep are the defaults on Windows. A probe on 2026-12-09 found:
  - `grep`, `rg` and the Grep tool skip `.gitignore`d paths, even tracked ones.
  - `find` and the Glob tool list them.
- **Agent Trace.** The spec (RFC 0.1.0 and the v1 JSON Schema, both at agent-trace.dev) leaves storage to implementers.
  - github.com/cursor/agent-trace returned 404 on 2026-12-09, so the reference implementation was not reviewed.

## Decision
Two stages, both in `dist/hook.js`:

1. **Capture.** The Claude Code PostToolUse hook for `Edit|Write`:
   - Writes one record per edit as its own file in a local spool, `<git-dir>/whoprompted/pending/`, using write-to-temp then rename.
   - Reads only the event, plus the one-line `.git` file in worktrees and submodules. (Amended by ADR 0005: it also reads the edited file once, to hash its real lines.)
   - Starts no process.
2. **Share.** `hook.js share`, run from the clone's git `pre-commit` hook:
   - Takes the pending records whose file is staged in this commit and completes each one (model: ADR 0004).
   - Writes them as lines of one new, uniquely named `.agent-trace/<utc-time>-<random>.jsonl`, then stages it with `git add -f`. (Amended by #50: `git update-index --add -- <path>`, which also works when a sparse checkout leaves `.agent-trace/` out.)
   - Always exits 0 and prints nothing.
   - Deletes a pending record only after a commit containing its pack exists. If a pack was unstaged or deleted (aborted commit, reset, clean), the next run stages it again or returns its records to the spool.
   - Duplicates are allowed; readers drop duplicate record ids.

Each repository gets two lines:
- `/.agent-trace/` in `.gitignore`.
- `.agent-trace/** -diff linguist-generated=true` in `.gitattributes`.

Packs are never edited after commit. Readers use the committed packs plus the local spool.

**Where hook lines go.** Hook files are often committed and shared with teammates who may not have WhoPrompted or Node (husky, lefthook, `core.hooksPath`).
- The git hook line is guarded: it does nothing and exits 0 when `hook.js` or Node is missing.
- The Claude Code hook entry goes in user settings or `.claude/settings.local.json`, never in committed project settings.

**Record**: it must validate against the published v1 schema.
- `version` is `"0.1"`. The schema requires major.minor; the spec's own examples use "0.1.0", which fails that check. Readers accept both forms.
- `tool` is `{name: "claude-code", version}`.
- `contributor` is `{type: "ai", model_id: "anthropic/<id>"}`, with `model_id` omitted when unknown.
- `metadata["io.github.whoprompted"].session_id` holds the session.
- Each range has `content_hash` set to `"sha256:<hex>"`: a hash of its lines joined by `\n`, with any trailing `\r` removed. (ADR 0005: the lines come from the edited file, not the event's patch, which turns tabs into spaces.)
- ADR 0008: `metadata["io.github.whoprompted"].line_hashes` holds, per range in order, one hash per line (first 16 hex characters of SHA-256 over the line with all whitespace removed).
- A record never contains source text or an absolute path. The spool may hold local-only fields (`tool_use_id`, `transcript_path`); the share step strips them.

## Alternatives considered
- **Git notes.** Keyed by commit SHA, so they are lost on squash merges. Rebase drops them unless `notes.rewriteRef` is set, and it has no default. Notes are not fetched or pushed by default.
- **A separate ref or orphan branch.** It needs git plumbing on every edit, or a pusher plus push configuration in every clone.
- **Capture writes straight into the committed folder.**
  - Commits that name explicit paths leave records behind.
  - Every record shows in `git status`.
  - The hook would have to know the ignore rules.
- **One file per session.** A session that spans two branches causes add/add merge conflicts.
- **A gitignored local folder only.** Nothing is shared.

## Consequences
- **Gains**
  - Squash, rebase, cherry-pick and merge carry the packs like any other file. Unique names never conflict, and a revert removes that commit's records.
  - `git status` stays clean, and content searches never see records.
  - `git show` and `git log -p` print one "Binary files differ" line per pack.
  - Only files that get committed are shared, so ignored files never are, and edits nobody commits stay local.
- **Costs**
  - `find`, `ls -a` and Glob on Windows can still list the pack files.
  - Every clone needs a one-time git hook, chained with husky, lefthook, the pre-commit framework or `core.hooksPath` setups.
  - Every repository needs the two lines above. Onboarding (#4) automates this.
  - If hooks are skipped (`--no-verify`, some GUIs), records wait in the spool. Teammates without WhoPrompted are unaffected.
- **Amends `docs/architecture.md`:**
  - The capture hook may hash the lines it already holds. It still spawns no process. (Amended by ADR 0005: it reads the edited file once.)
  - Git work moves to the share step, at commit time and outside the 50 ms budget.
- **Watch**
  - Commits with a pathspec or `--only` (some IDEs) use a temporary index.
  - The number of pack files in long-lived repositories.
  - Whether `gh pr diff` honours `-diff`; it has `--exclude` as a fallback.

## Confirmation
Confirmed by the human's `/approve 2` (G2), 2026-12-09. Accepted in the build PR for #2.

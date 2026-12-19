# 0027. Codex CLI hooks go in hooks.json only; Codex's hook trust stays the user's step

- Status: accepted (the Windows command is added by [ADR 0034](0034-codex-windows-command-through-cmd.md))
- Date: 2026-12-12
- Issue: #6 (the Codex CLI issue split from it)

## Context
- Codex CLI reads hooks from `hooks.json` and from inline `[hooks]` tables in `config.toml`, at system, user (`$CODEX_HOME`, default `~/.codex`) and project (`<repo>/.codex/`) layers, and loads all of them. Project layers load only in projects the user has trusted. (Codex hooks documentation, read 2026-12-12 against Codex CLI 0.177.3; confirmed in #88, see `docs/agents.md`.)
- Non-managed hooks run only after the user trusts them in Codex (`/hooks`). Trust is recorded against the hook's hash, so a new or changed hook is skipped until trusted. Where trust is stored is not documented. `--dangerously-bypass-hook-trust` skips it for one run.
- The common hook input carries `session_id`, `transcript_path`, `cwd` and `model`; `PostToolUse` for edits has `tool_name` `apply_patch` and the patch text in `tool_input.command`.
- WhoPrompted has no TOML dependency. ADR 0007 already covers markers, backups, preview, `info/exclude` and the tracked-file refusal for a JSON settings file. The hook path `$HOME/.whoprompted/hook.js` is stable across extension updates.

## Decision
1. Codex setup writes only `hooks.json` (`$CODEX_HOME/hooks.json`, or `<repo>/.codex/hooks.json` for this repository), as one `PostToolUse` matcher group on `apply_patch` running `hookLine(..., 'codex')`, under ADR 0007's markers, backups, preview, exclude and refusal rules. It never reads or writes `config.toml`.
2. WhoPrompted never trusts a hook on the user's behalf: it writes no trust record and never uses or suggests the bypass flag. Onboarding says the hook starts working once the user trusts it with `/hooks` in Codex. Status cannot see Codex's trust, so its Codex row always notes that Codex runs the hook only once the user trusts it with `/hooks`. Repository scope also says Codex loads it only in a trusted project.
3. Capture stores the event's `model` as a local-only field. The Codex part's `model()` reads it from the record, with no transcript read and no subprocess. `version` is `unknown` unless the event carries one.

## Alternatives considered
- Hooks in `config.toml`: needs a TOML parser (a new dependency) and rewriting a file users edit by hand.
- Writing Codex's trust record, or the bypass flag: the storage is undocumented, so it would break silently, and it bypasses a consent step Codex gives the user on purpose.
- Reading the model from the transcript (as ADR 0004 does for Claude Code): the event already has it, so a file read would cost time on every edit for nothing.

## Consequences
- No new dependency, and Remove, Restore and uninstall work the same way as Claude Code's JSON file.
- Setup takes the user one more step in Codex. Any change to the hook line (a different Node path, for example) means trusting it again.
- If Codex drops `hooks.json` or the `model` field, or changes the trust model, this ADR is superseded through a re-plan.

## Confirmation
Accepted in the pull request of #88 after its AC1 check against Codex CLI's published documentation (version 0.177.3, read 2026-12-12). `docs/agents.md` lists what the documentation states and what it leaves open.

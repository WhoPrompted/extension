# 0034. On Windows, Codex's hook is one `commandWindows` line that runs through `cmd.exe` (amends 0027)

- Status: accepted
- Date: 2026-12-15
- Issue: #132

## Context
- Codex always runs a hook through a shell; there is no form without one (codex#54960, open). On Windows that is the session's shell: PowerShell 7, else Windows PowerShell 5.1, else cmd. `commandWindows` replaces `command` there. It first shipped in 0.131.0 (present in that tag's `hook_config.rs`, absent in 0.130.0). The shell choice is not documented. (Source at `rust-v0.177.4`, read 2026-12-15: `session/mod.rs`, `shell_detect.rs`, `command_runner.rs`.)
- PowerShell only prints a line that starts with a quoted path (codex#57050). Windows PowerShell 5.1 has no `&&` or `||`. `C:\Program Files\nodejs\node.exe` has a space, so quotes are needed in the usual case.
- Under cmd, Codex runs `cmd /c "<line>"`. By cmd's documented rule (`cmd /?`) only the outer pair of quotes is removed. A report says inner quotes still fail (codex#38168); not confirmed by us.
- PowerShell 7's host reads stdin itself only when the command uses `$input`; otherwise the program it starts inherits stdin (`ConsoleHost.cs`, `Executor.cs`, v7.4.0).
- Codex's trust hash covers the command in effect on the current system, so any change to the Windows line needs a new trust step, and `command` is not part of the hash on Windows.

## Decision
1. **The line**, written by setup with absolute paths and backslashes:
   ```
   C:\Windows\System32\cmd.exe /d /c if exist "<node.exe>" if exist "<home>\.whoprompted\hook.js" "<node.exe>" "<home>\.whoprompted\hook.js" codex
   ```
   `C:\Windows` is `%SystemRoot%` resolved at setup. The line starts with an unquoted path, so all three shells run it; the two `if exist` tests keep it silent with exit code 0 when Node.js or the hook copy is gone; it reads no environment variable and never uses `$input`.
2. **`command` stays in the same entry**: ADR 0007's guarded line with this machine's Node path. Codex requires the field and does not run it on Windows. It carries the `.whoprompted/` marker and the Node path, so the existing status, stale, Remove and uninstall checks work unchanged. On Windows an entry of ours with no `commandWindows` counts as stale.
3. **Unsafe paths are refused**, with the reason and no line to copy: a path that is not on a drive letter, or holds a character that cmd or PowerShell would interpret (`" % & | < > ^ $`, backtick, curly double quotes, `, ; =`, line breaks).
4. **Minimum Codex on Windows: 0.131.0.** For an npm install the version is read from the package's `package.json` beside the `.cmd` shim, never by running the shim. An unknown version does not block setup.

## Alternatives considered
- PowerShell code in the line (as ADR 0033 does for Copilot): fails when Codex falls back to cmd. Copilot always uses PowerShell; Codex does not.
- `powershell.exe -EncodedCommand <base64>`: safe quoting, but the user could not read the hook they are asked to trust, and it starts a second PowerShell.
- A launcher file rewritten when Node moves: avoids a new trust step in that one case, but adds a file with its own lifecycle and cmd's code-page problem for non-English paths. macOS and Linux have the same limit (ADR 0027).
- `node` from PATH: depends on the environment, and cmd looks in the current folder first.

## Consequences
- WhoPrompted updates never change the line, so trust holds. If Node.js moves, capture stops silently, status says so, and setup writes a new line that must be trusted again, as on macOS and Linux.
- Codex may change its shell choice without notice. The line works in the three shells known today; Git Bash is not covered.
- Not run on Windows by us. #127 checks it; if it fails in one of the shells, re-plan before release.
- If Codex really gives hooks an empty environment (codex#66000), the line still runs, but Node.js itself may not start without `SystemRoot`. #127 checks it (A3); if capture fails for that reason, the issue comes back before release.

## Confirmation
The owner approved #132's plan, and with it this decision (G2, 2026-12-15). Assumptions A1 to A3 (the Windows behaviour of Codex's shell choice, of the line in each shell, and of an empty hook environment) stay unconfirmed until the owner's hands-on check on a real Windows machine (#127); the code is written from the documents only.

# 0033. On Windows, Copilot's hook is one fixed PowerShell command that reads the Node path from a local file (amends 0029)

- Status: accepted
- Date: 2026-12-15
- Issue: #131

## Context
- ADR 0029 decision 3: every Copilot entry is one fixed line with nothing from the machine, because one of the three scopes is a committed file. That line is `bash` only. Once teams commit a line, changing it needs a commit in each repository.
- GitHub's hooks reference (read 2026-12-15): `bash` is for Unix, `powershell` for Windows; `exec`/`args` cannot be combined with them. The Copilot CLI falls back to Windows PowerShell 5.1 when PowerShell 7 is missing (changelog 1.0.45); 5.1 has no `&&` or `||`.
- Windows clients default to the `Restricted` script policy: `.ps1` files are blocked, single commands are not. How Copilot starts PowerShell (flags, policy) is not documented.
- A `.cmd` file is not blocked, but `cmd.exe` reads it in the console's code page and expands `%`, so a Node path under a home folder with a non-English name can break.
- PowerShell's `$HOME` can be a network home drive in version 5.1; Node's `homedir()`, where WhoPrompted writes, follows `USERPROFILE`.
- PowerShell 7's source (`ConsoleHost.cs`, `Executor.cs`, `NativeCommandProcessor.cs`, read 2026-12-15): with `-Command`, PowerShell reads stdin itself only when the command uses `$input`; a program that is first in its pipeline inherits stdin unread.

## Decision
1. **One entry, both commands, every scope and OS.** A newly written entry holds ADR 0029's `bash` line unchanged and a fixed `powershell` line. An existing entry is not touched on macOS or Linux; on Windows, setup adds only the `powershell` field to it, after a diff.
2. **The `powershell` line runs no script file.** It reads the Node path from the first line of `%USERPROFILE%\.whoprompted\copilot.node` (UTF-8) and runs that Node with `hook.js copilot`:
   ```powershell
   $ErrorActionPreference = 'Stop'; try { if ($env:USERPROFILE) { $d = $env:USERPROFILE + '\.whoprompted'; $n = Get-Content -LiteralPath ($d + '\copilot.node') -Encoding UTF8 -TotalCount 1; if ((Test-Path -LiteralPath $n) -and (Test-Path -LiteralPath ($d + '\hook.js'))) { & $n ($d + '\hook.js') copilot } } } catch { }; exit 0
   ```
   It must keep: no `$input` and nothing piped into Node (stdin stays the agent's raw UTF-8 bytes), no double quotes (safe through argument quoting), no `&&` or `||`, and silence with exit code 0 on every failure.
3. **`copilot.node` is the Windows launcher.** Line 1 is the absolute Node path, line 2 WhoPrompted's mark. It has `copilot.sh`'s lifecycle (ADR 0029): written only by an approved setup, rewritten at start-up when Node moves, deleted first by uninstall. A network or device path is refused.

## Alternatives considered
- `copilot.ps1`: blocked by the default script policy unless Copilot overrides it, which is not documented.
- `copilot.cmd`: the code page and `%` problems above; `chcp` could change the code page of the user's own terminal.
- `exec`/`args` for the two uncommitted scopes: a second form to maintain, nothing to keep it silent when Node is gone, and it cannot serve the committed scope.
- `powershell -ExecutionPolicy Bypass -File ...`: a second PowerShell start, and it overrides a policy the user or their company set.

## Consequences
- Capture needs no Windows setting, and the committed file stays free of machine details.
- The Windows logic sits in the committed line, so a fault found after release needs each team to commit an update. It is checked on a real Windows machine before 1.2 ships (#127).
- Assumption: Copilot passes the line to PowerShell as a command, and Windows PowerShell 5.1 passes stdin through as version 7 does. If the check shows missing events or damaged text, re-plan before release.
- Status on Windows compares the `powershell` field with the exact line; a committed entry without it shows as not working on Windows.

## Confirmation
The owner approved #131's plan, and with it this decision (G2, 2026-12-15). Assumptions A1 to A3 (the Windows behaviour of Copilot and of Windows PowerShell 5.1) stay unconfirmed until the owner's hands-on check on a real Windows machine (#127); the code is written from the documents only.

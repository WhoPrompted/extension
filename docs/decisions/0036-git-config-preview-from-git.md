# 0036. Every git config preview is what git itself writes to a copy of the file (amends 0007)

- Status: accepted
- Date: 2026-12-18
- Issue: #83 (setup), #142 (Remove)

## Context
- Sharing setup writes the clone's git config with `git config --local` (ADR 0007 decision 5), but it builds the preview itself, with its own copy of git's quoting rule. That copy puts quotes around the whole command. Git 2.56 does not, so the diff the person approves is not the file that gets written (#83).
- Git's rule is in `write_pair` in `config.c` (read 2026-12-18 at v2.0.0, v2.54.0 and master). Git adds quotes only when the value starts or ends with a space, or contains `;`, `#` or a carriage return. It escapes `\`, `"`, tab and newline with a backslash. The carriage-return case came in a 2025 security fix (git commit `05e9cd64ee`, released in 2.43.7 and later), so this rule has already changed once, in point releases.
- Git also decides the line breaks (checked on git 2.56, 2026-12-18). It ends every line it writes with a newline. It adds a newline before a new section when the file does not end with one. A replaced last line that had no newline gets one. Our replace preview kept the missing newline.
- Remove takes our section out with `git config --file <config> --remove-section hook.whoprompted`, but its preview (`dropSection`) is our own copy of git's format. When our section is the last one in the file, which is where setup puts it, git keeps the newline before it and the preview drops it. Git removes every `hook.whoprompted` section; the preview drops only the first (git 2.56, 2026-12-18; #142).
- Git writes the file while holding `config.lock`. A write of our own would not take that lock.
- The uninstall script shows no diff. VS Code kills it after 5 s, and it stops itself with `process.exit` at 4.5 s, so its pending `finally` blocks never run.

## Decision
1. **The preview is git's own output.** WhoPrompted copies the config's exact bytes into a new private folder under `~/.whoprompted/` (folder mode 700, file mode 600). It runs on the copy, with `--file <copy>`, the same `git config` commands that Apply will run on the clone: the key and value pairs for setup, `--remove-section hook.whoprompted` for Remove and Remove all data. It reads the copy back as the right side of the diff, then deletes the folder before the preview is shown. Setup and Remove share this one copy step. No WhoPrompted code quotes, escapes, places or removes a git config line.
2. **Apply does not change.** Setup still runs `git config --local` on the clone, and Remove still runs `git config --file <config> --remove-section`, both after the existing check that the file's bytes are still the ones that were previewed.
3. **If git fails on the copy**, for example on a hook command set twice, no git config change is offered and nothing is written to that file. Setup and Remove show a manual step that says why. Remove all data names the file among the skipped files. The other files in the same action are still handled.
4. **Remove still decides by our exact section header** (`[hook "whoprompted"]` on a line of its own) whether to offer a change. Git decides what the change is.
5. **The uninstall clean-up makes no copy.** Nobody sees its diff, so it runs `--remove-section` on the file directly, as it does today. A copy there would have no reader. If the 4.5 s stop came in the middle, the copy would stay behind after the extension is gone. And a failure of the copy step would stop a removal that git would have made.

## Alternatives considered
- Fix our copy of the rule (quote only when git does, escape tabs, keep the newline on Remove): exact today, but it goes wrong whenever git changes its rule.
- Write the previewed bytes ourselves at Apply: exact by construction, but it skips git's `config.lock` and takes over a file format that ADR 0011 leaves to git.
- Compare the values git reads back: that is what the #53 check does today, and it is the gap #83 closes.
- Make the copy in the uninstall clean-up too, so there is one code path: rejected for the reasons in decision 5.

## Consequences
- Every git config diff is exactly what the person's own git will write, in any version. Nothing has to change when git changes its format.
- A copy of the clone's config (it can hold remote URLs with tokens) exists for a moment in `~/.whoprompted/`, next to the backups of the same file. It is gone before the diff is shown, so none is left while the person decides. If a crash leaves one behind, Remove all data deletes it. After an uninstall, one left by an earlier crash stays, like the backups.
- Each setup plan runs one or two more `git` processes, and each Remove plan one more per git config.
- Watch for: plan and Apply use the same `git` from the same process. A git upgrade between the preview and Apply could write different bytes, and nothing checks for that after Apply.

## Confirmation
Pending: confirmed when the owner approves the plans of #83 and #142 (G2).

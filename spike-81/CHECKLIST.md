## Owner checklist for spike #81 (about 30 minutes)

You run this on your Mac in a real, focused VS Code window. A throwaway logger extension writes one line per edit event (no document text, no clipboard text, no real paths, nothing from your other extensions) so the log can be pasted here as it is. Nothing in this repository changes: the harness lives on the never-merged branch `spike/81-edit-events`.

**What the agent already ran** (see the results comment on this issue): other-extension edits, the `type` and paste commands, snippets, line commands, find and replace, formatters, unfocused editors and a timer. That run had an **unfocused** window, so rows below that look the same still matter: you supply real keys and a focused window.

### Setup (about 5 minutes, once)

1. In Terminal.app or iTerm (a normal terminal, so `TMPDIR` is yours):
   ```sh
   git clone --depth 1 --branch spike/81-edit-events https://github.com/WhoPrompted/extension.git ~/whoprompted-81-harness
   sh ~/whoprompted-81-harness/spike-81/setup-scratch.sh ~/whoprompted-81-scratch
   code --new-window \
     --extensionDevelopmentPath="$HOME/whoprompted-81-harness/spike-81/logger" \
     --extensionDevelopmentPath="$HOME/whoprompted-81-harness/spike-81/prober" \
     --disable-extension prakashsewani.whoprompted \
     "$HOME/whoprompted-81-scratch"
   ```
   This opens an Extension Development Host on a scratch git repo (its name has `81` in it) with your normal Copilot and Claude Code. WhoPrompted itself is switched off in it. If the host asks to trust the folder, say yes.
2. Check the status bar (bottom left) says `Spike81: no row yet`. Open `dummy-81.js`. Do not edit any other file.
3. Close the secondary side bar and the panel if open (Cmd+Option+B, Cmd+J) so only the editor shows. Copilot rows reopen chat when needed.
4. Record versions in your final comment: `code --version`, `sw_vers`, and `code --list-extensions --show-versions | grep -i -E 'copilot|claude'`.
5. Settings are already in the scratch repo's `.vscode/settings.json`: format on type, format on save, inline suggestions, Copilot next-edit suggestions, word suggestions, auto-close, drag and drop, `checkJs`. If next-edit suggestions need a sign-in or opt-in in your account, turn them on once; if they are not offered, row 23 is "not tested".

### How each row works

- **Before each row press Ctrl+Option+Cmd+N** (or Command Palette: `Spike81: Next row`). The status bar shows the row number and name, and the log gets a `ROW` line. If the keys do nothing, use the palette; the number must go up by one each time.
- The **work area** is the run of blank lines at the bottom of `dummy-81.js` (from line 14). "A blank line" means any of them; earlier rows leave text behind, so just pick an empty one. Rows 11 to 14 use the three `var ...81` lines (11 to 13). Other rows name the existing line they need.
- Mouse clicks to place the caret add `sel` lines with kind `Mouse`. That is expected noise.
- Wait about one second after each row before pressing the marker for the next, so the log lines stay grouped.
- **Expected** says what the agent's probes saw for the same edit made by an extension. Your real keys may differ, and that difference is exactly what we are measuring. You do not need to judge anything: do the action, move on. Write "skipped" or "not offered" next to any row you could not do.

### Rows

| # | Do | Look for in the log (hypothesis from the probe run) |
|---|---|---|
| 1 | Click a blank line. Type `abc` at normal speed, one key at a time. | One `doc` line per key, each followed by a `sel` with kind `Keyboard` about 0.4 to 1.5 ms later. |
| 2 | Press Backspace three times. | `doc` lines with `del` 1. Probe: `sel` kind null (no Keyboard) for the command version. Real key may differ. |
| 3 | Press the Left arrow once, then Delete once. | Arrow gives a `Keyboard` `sel` and no `doc`. Delete gives `doc` with `del` 1 and, in the probe, no Keyboard `sel`. |
| 4 | Click at the end of any non-empty line in the work area and press Enter. | `doc` with `insLines` 1. Probe: `sel` kind null. |
| 5 | Double-click `foo` on line 8, Cmd+C, click a blank line, Cmd+V. | After Cmd+V: `doc` with `ins` 3, then a `sel` with kind `Keyboard` (the probe's paste command did this). |
| 6 | Double-click `foo` on line 8, Cmd+X. | `doc` with `del` 3, then `Keyboard` `sel` (the probe's cut did this). |
| 7 | Click a blank line. Press Option+E, then E (gives the letter e with an accent). | Record what appears. Possibly a replace (`del` 1 `ins` 1) after the dead key. |
| 8 | Option+click on three blank lines (three carets). Type `xy`. | One `doc` per key with three `ch` entries, then `Keyboard` `sel`. |
| 9 | Click a blank line. Type `(`, then `x`, then `)`. Then type `"` and `a`, then `"`. | `(` gives a `doc` with `ins` 2 (auto-close), the `)` overtype gives only a `sel`. Same for the quote. |
| 10 | Command Palette: `Snippets: Insert Snippet`, pick the first snippet. Press Tab twice, then Esc. | Command-driven. Probe: `doc`, then `sel` kind null, no Keyboard. Tab stops give `sel` only. |
| 11 | Click the line `var b81 = 2;` (line 12), Cmd+/. | `doc` `ins` 3 (`// `), `sel` kind null in the probe. |
| 12 | Click `var b81 = 2;` (it is now commented), Option+Down. | `doc` with 2 or 3 `ch` entries, no Keyboard `sel` in the probe. |
| 13 | Shift+Option+Down. | One `doc` with `insLines` 1, no Keyboard `sel` in the probe. |
| 14 | Click on one of the `var ...81` lines, Cmd+]. | `doc` with `ins` greater than `del`, no Keyboard `sel` in the probe. |
| 15 | Cmd+Option+F, find `foo`, Tab to the replace box, type `bar81`, press Enter once. | One replacement `doc`. Typing in the widget gives no editor events. |
| 16 | Press Cmd+Option+Enter (Replace All). Press Esc to close the widget. | One `doc` with several `ch` entries, no `sel`. |
| 17 | Double-click `unused81` on line 9 to select it, then drag the selection onto a blank line. | Likely two edits (one `del`, one `ins`) with a `Mouse` or null `sel`. |
| 18 | Cmd+Z once. | `doc` with `reason` `Undo`. |
| 19 | Cmd+Shift+Z once. | `doc` with `reason` `Redo`. |
| 20 | Click a blank line. Type `unu`, wait for the suggestion list, press Enter to accept `unused81`. | After the typed letters: a `doc` replacing `unu` with the word. Record the `sel` kind. |
| 21 | Click a blank line. Type `fu`, press Ctrl+Space. If any item in the list is from Copilot or another AI provider (it will have its own icon or label), arrow to it and press Enter. If there is none, write "none offered". | As row 20. We need to know if the log can tell the two apart. |
| 22 | Click a blank line. Type `// function that adds two numbers` then Enter. Wait up to 10 seconds for grey ghost text. Press Tab to accept it. If none appears, write "none shown". | `doc` with a large `ins` and probably several `insLines`. Record the `sel` kind. |
| 23 | Rename the parameter: click `x` in `function f81(x)` (line 4), type `y`. If a next-edit suggestion (arrow in the gutter or a diff hint) appears within 20 seconds, press Tab to accept. If none, write "not offered". | A `doc` from the accept. Record the `sel` kind and how far away the edit is. |
| 24 | Click a blank line. Type `if(x){`, press Enter, then type `}`. | The typed keys give `Keyboard` `sel`; format on type then adds a separate `doc` a few ms later with no `Keyboard` `sel` of its own. |
| 25 | Add two spaces at the start of line 3 (click line 3, press Home, type two spaces). Wait one second, press Cmd+S. | A formatter `doc` shortly before `willSave`. Record whether the log shows any `Keyboard` `sel` after it. |
| 26 | Click `missing81` on line 10 (it has a red squiggle). Press Cmd+. and pick any offered fix. If none, write "none offered". | `doc` from the fix. Record the `sel` kind. |
| 27 | Click `alpha` on line 2, press F2, type `alpha81`, press Enter. | `doc` entries on lines 2 and 5 (rename is a workspace edit). |
| 28 | In Terminal: `code -n ~/whoprompted-81-scratch` (a plain window). In it, open `dummy-81.js`, click a blank line, type `zz`, press Cmd+S. Click back to the Extension Development Host window and watch the status bar. Close the plain window. | A `doc` appears for the file with no `Keyboard` `sel` for it. Check the `focus` field for the host window. |
| 29 | **Copilot request 1 (Agent mode, auto model).** Open Copilot Chat, choose Agent mode. Send: `In dummy-81.js, add a one-line comment above the function f81. Edit only that file.` When it finishes, click Keep. | `doc` lines from the agent. Record `sel` kinds and `inActive`. Check the Keep click: does it add a `doc`? |
| 30 | **Copilot request 2 (inline chat).** Click line 6, press Cmd+I, send `add a comment on this line`. Accept the result. | `doc` lines from the inline edit. |
| 31 | **Claude Code diff accept.** In Claude Code's panel: `Add a comment line at the top of dummy-81.js`. When the proposed diff appears, accept it. | `activeEditor` lines show the diff view's `scheme`. Is the diff a `file` document? Then the real `doc` on accept. |
| 32 | In dummy-81.js press Cmd+S so it is clean. In Terminal: `echo '// disk81' >> ~/whoprompted-81-scratch/dummy-81.js`. Wait two seconds. | `doc` from the reload, no `Keyboard` `sel`. |
| 33 | Command Palette: `Spike81 prober: insert a character at the caret every 200 ms for 10 s`. Click a blank line and, straight away, keep typing `asdf` repeatedly for the full 10 seconds. | Interleaved `doc` lines: yours (followed by `Keyboard` `sel`) and the extension's (`Z`, no `Keyboard` `sel`). |
| 34 | Do not touch keyboard or mouse. Command Palette: `Spike81 prober: run the automatic probe suite`. Wait about 50 seconds until the log shows `PROBE DONE`. | The same probe suite as the agent's, now in a focused window. |

If a row's keys behave differently from the table, that is fine: write what you saw next to the row number. Do not retry.

### Hand back

1. In Terminal:
   ```sh
   cat "${TMPDIR}whoprompted-81-events.log" | pbcopy
   ```
2. Paste the log into a comment on this issue in a code fence. If GitHub says it is too long, split it at a `ROW` line into two comments.
3. In the same comment: the versions from setup step 4 and any "skipped / not offered / behaved differently" notes by row number.
4. Delete the throwaway when finished: `rm -rf ~/whoprompted-81-harness ~/whoprompted-81-scratch "${TMPDIR}whoprompted-81-events.log"`.

The log holds only counts, line and column numbers, timings, event kinds, URI schemes (`file`, `chatSessionInput` and so on) and the ids and versions of Copilot, Claude Code and the two harness extensions. If you want to check, `grep -c` any word from your own code in it; there will be none.

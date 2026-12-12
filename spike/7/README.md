# Spike #7: hook start time on Windows and the no-Node fallback

This branch (`spike/7-windows-timing`) is never merged. The finding is on issue #7; the pull request that closes it carries docs only.

- `bench.mjs`: starts `dist/hook.js` as an agent does (new process per edit, stdin piped, monotonic clock, 100 runs per cell, first run counted), through each shell, with no shell, and through an editor executable as Node. Every hook run must write one spool record.
- `editors.mjs`: installs VS Code, VSCodium, Windsurf (Devin Desktop) and Cursor with the vendor installer or archive, proves each runs as Node, and compares the executable path across versions where an older build exists.
- `av.ps1`: Microsoft Defender state, turning protection back on, detection history, an EICAR check.
- `.github/workflows/spike-7-timing.yml`: runs on push to this branch. A commit message containing `[full]` runs the three timing jobs; `[probe]` runs only the Defender check.
- `results/`: the JSON of the run linked in the finding, plus local-machine runs (`*local-dev-mac*`, a maintainer-class laptop, for comparison with the hosted macOS VM).

To repeat: push a commit with `[full]` in its message to this branch.

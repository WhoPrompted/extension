#!/bin/sh
# Throwaway spike for issue #81. Creates a scratch git repo OUTSIDE the WhoPrompted repo. Usage: setup-scratch.sh <dir>
# The directory name must include 81 so the log and screenshots are obviously from the spike.
set -e
D="${1:?usage: setup-scratch.sh <dir including 81 in its name>}"
case "$D" in *81*) ;; *) echo "dir name must include 81"; exit 1;; esac
mkdir -p "$D/.vscode"
cd "$D"
git init -q 2>/dev/null || true
cat > dummy-81.js <<'JS'
import { b, a } from "./x-81.js";
const alpha = 1;
const beta   = 2;
function f81(x) {
return x+alpha
}
// line 7
foo foo foo
let unused81 = 3;
console.log(missing81);
var a81 = 1;
var b81 = 2;
var c81 = 3;









JS
printf 'const o = 1;\n' > other-81.js
printf 'const h = 1;\n' > hidden-81.js
cat > .vscode/settings.json <<'JSON'
{
  "editor.formatOnType": true,
  "editor.formatOnSave": true,
  "editor.inlineSuggest.enabled": true,
  "editor.quickSuggestions": { "other": true, "comments": false, "strings": false },
  "editor.wordBasedSuggestions": "matchingDocuments",
  "editor.autoClosingBrackets": "always",
  "editor.autoClosingQuotes": "always",
  "editor.dragAndDrop": true,
  "js/ts.implicitProjectConfig.checkJs": true,
  "github.copilot.nextEditSuggestions.enabled": true,
  "files.autoSave": "off",
  "workbench.startupEditor": "none",
  "telemetry.telemetryLevel": "off"
}
JSON
git add -A && git -c user.name=spike81 -c user.email=spike81@example.invalid commit -qm "scratch for #81" || true
echo "scratch repo ready: $D"

#!/usr/bin/env bash
# GitHub-side setup for a repo created from this template. Idempotent: safe to re-run.
#
#   bash scripts/bootstrap.sh              full setup
#   bash scripts/bootstrap.sh --skip-project   everything except the GitHub Project board
#   bash scripts/bootstrap.sh --dry-run    print what would run, change nothing
#
# It preflights, then degrades gracefully: features GitHub does not offer for this repo/plan are
# skipped with a warning, never a crash. All warnings are repeated in a summary at the end.
set -uo pipefail

SKIP_PROJECT=0
DRY=0
for a in "$@"; do
  case "$a" in
    --skip-project) SKIP_PROJECT=1 ;;
    --dry-run) DRY=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done

WARNINGS=()
if [ "$DRY" = 1 ]; then say() { printf '  (dry-run, nothing changed) %s\n' "$*"; }; else say() { printf '%s\n' "$*"; }; fi
warn() { printf 'warning: %s\n' "$*" >&2; WARNINGS+=("$*"); }
run()  { if [ "$DRY" = 1 ]; then printf '[dry-run] would run: %s\n' "$*" >&2; return 0; fi; "$@"; }

command -v gh  >/dev/null 2>&1 || { echo "error: the GitHub CLI (gh) is required: https://cli.github.com" >&2; exit 1; }
command -v git >/dev/null 2>&1 || { echo "error: git is required" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "error: run 'gh auth login' first" >&2; exit 1; }

REPO="$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null)" || { echo "error: run this inside a clone of a GitHub repo" >&2; exit 1; }
OWNER="${REPO%%/*}"; NAME="${REPO##*/}"
VIS="$(gh repo view --json visibility -q .visibility)"          # PUBLIC | PRIVATE | INTERNAL
DEFAULT_BRANCH="$(gh repo view --json defaultBranchRef -q .defaultBranchRef.name)"
say "repo: $REPO ($VIS), default branch: $DEFAULT_BRANCH"

# ---- preflight: token scopes ---------------------------------------------------------------------
SCOPES="$(gh auth status 2>&1 | grep -i 'token scopes' | head -1 || true)"
if [ "$SKIP_PROJECT" = 0 ] && [ -n "$SCOPES" ] && ! printf '%s' "$SCOPES" | grep -q "'project'"; then
  cat >&2 <<EOF
error: your gh token lacks the 'project' scope, which is needed for the GitHub Project board.
  Run:   gh auth refresh -h github.com -s project
  Then re-run this script. (Or run it with --skip-project to set up everything else now.)
EOF
  exit 3
fi
if [ -n "$SCOPES" ] && ! printf '%s' "$SCOPES" | grep -q "'repo'"; then
  echo "error: your gh token lacks the 'repo' scope. Run: gh auth refresh -h github.com -s repo" >&2; exit 3
fi

api_try() { # api_try <what> <gh api args...>  -> runs, warns on failure with GitHub's message
  local what="$1"; shift
  if [ "$DRY" = 1 ]; then printf '[dry-run] would call: gh api %s\n' "$*" >&2; return 0; fi
  local out; out="$(gh api "$@" 2>&1)" && return 0
  local msg; msg="$(printf '%s' "$out" | grep -o '"message":"[^"]*"' | head -1 | cut -d'"' -f4)"
  [ -n "$msg" ] || msg="$(printf '%s' "$out" | head -1)"
  warn "$what: skipped (${msg:-unknown error}). On a private repo with a free GitHub plan this feature is unavailable."
  return 1
}

# ---- 1. branches: template copies only carry the default branch (dev); create main from it --------
say "== branches"
if gh api "repos/$REPO/branches/main" >/dev/null 2>&1; then
  say "main exists"
else
  SHA="$(gh api "repos/$REPO/git/ref/heads/$DEFAULT_BRANCH" -q .object.sha)"
  run gh api -X POST "repos/$REPO/git/refs" -f ref=refs/heads/main -f sha="$SHA" >/dev/null && say "created main from $DEFAULT_BRANCH"
fi
if [ "$DEFAULT_BRANCH" != "dev" ]; then
  if gh api "repos/$REPO/branches/dev" >/dev/null 2>&1; then run gh repo edit --default-branch dev && say "default branch -> dev"
  else warn "no 'dev' branch exists; create it from $DEFAULT_BRANCH and set it as default"; fi
fi

# ---- 2. merge settings --------------------------------------------------------------------------
say "== merge settings"
# squash for feature PRs into dev; merge commit for the dev -> main promotion (squashing it would make dev and main diverge)
run gh repo edit --delete-branch-on-merge --enable-squash-merge --enable-merge-commit --enable-rebase-merge=false >/dev/null \
  || warn "could not update merge settings"

# ---- 3. branch protection (PR-only; no required reviewers so a solo owner can merge their own PRs) -
say "== branch protection"
for b in dev main; do
  api_try "branch protection on $b" -X PUT "repos/$REPO/branches/$b/protection" --input - >/dev/null <<'JSON' && say "protected $b"
{"required_status_checks":null,"enforce_admins":false,"required_pull_request_reviews":{"required_approving_review_count":0},"restrictions":null,"allow_force_pushes":false,"allow_deletions":false}
JSON
done
if [ "$VIS" != "PUBLIC" ]; then
  warn "private repo: if branch protection was skipped, nothing stops a direct push to dev/main except the deny rules in .claude/settings.json and your own discipline."
fi

# ---- 4. security features -----------------------------------------------------------------------
say "== security"
api_try "secret scanning + push protection" -X PATCH "repos/$REPO" --input - >/dev/null <<'JSON' && say "secret scanning + push protection on"
{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}
JSON
if [ "$VIS" = "PUBLIC" ]; then
  api_try "private vulnerability reporting" -X PUT "repos/$REPO/private-vulnerability-reporting" >/dev/null && say "private vulnerability reporting on"
fi
api_try "Dependabot alerts" -X PUT "repos/$REPO/vulnerability-alerts" >/dev/null && say "dependabot alerts on"
api_try "Dependabot security updates" -X PUT "repos/$REPO/automated-security-fixes" >/dev/null && say "dependabot security updates on"
if [ "$VIS" != "PUBLIC" ]; then
  warn "private repo: the local secret-scan hook (.claude/hooks/secret-scan.mjs) may be your ONLY secret guard. Run 'node .claude/hooks/secret-scan.mjs --tree' before sharing the repo."
fi

# ---- 5. labels ----------------------------------------------------------------------------------
say "== labels"
while IFS='|' read -r label color desc; do
  [ -z "$label" ] && continue
  run gh label create "$label" --color "$color" --description "$desc" --force >/dev/null || warn "label $label failed"
done <<'LABELS'
stage:idea|ededed|Captured, awaiting G1 (/plan)
stage:planned|c5def5|Plan drafted and architect-reviewed, awaiting G2 (/approve)
stage:approved|bfd4f2|Accepted and queued
stage:building|fbca04|Being implemented
stage:review|f9d0c4|PR under review, awaiting G3 (merge)
stage:hardening|d4c5f9|Merged; in the hardening phase
stage:released|0e8a16|Shipped
type:feature|1d76db|New capability
type:enhancement|5319e7|Improvement to existing behaviour
type:bug|d73a4a|Something is broken
type:enabler|0052cc|Technical work with no user story
type:security|b60205|Security finding
sev:critical|b60205|Fix before anything else
sev:high|d93f0b|Fix before release
sev:medium|fbca04|Fix soon
sev:low|c2e0c6|Fix when convenient
blocked|000000|Waiting on something else
LABELS

# ---- 6. GitHub Project board --------------------------------------------------------------------
if [ "$SKIP_PROJECT" = 1 ]; then
  warn "skipped the Project board (--skip-project). Stage labels still work as the source of truth; re-run later to add the board."
else
  say "== project board"
  STAGES="Idea,Planned,Approved,Building,Review,Hardening,Released"
  NUM="$(gh project list --owner "$OWNER" --format json -q ".projects[] | select(.title==\"$NAME\") | .number" 2>/dev/null | head -1)"
  if [ -z "$NUM" ]; then
    if [ "$DRY" = 1 ]; then echo "[dry-run] would run: gh project create --owner $OWNER --title $NAME" >&2; NUM=0
    else NUM="$(gh project create --owner "$OWNER" --title "$NAME" --format json -q .number 2>/dev/null)"; fi
  fi
  if [ -z "$NUM" ]; then
    warn "could not create or find the Project board (token scope or owner type). Labels still work."
  else
    run gh project link "$NUM" --owner "$OWNER" --repo "$REPO" >/dev/null 2>&1 || true
    FIELDS="$(gh project field-list "$NUM" --owner "$OWNER" --format json 2>/dev/null || echo '{}')"
    if [ "$DRY" = 0 ] && ! printf '%s' "$FIELDS" | grep -q '"name":"Stage"'; then
      # The built-in Status field's options are not editable from gh, so use a dedicated single-select field.
      gh project field-create "$NUM" --owner "$OWNER" --name Stage --data-type SINGLE_SELECT --single-select-options "$STAGES" >/dev/null \
        || warn "could not create the Stage field"
      FIELDS="$(gh project field-list "$NUM" --owner "$OWNER" --format json 2>/dev/null || echo '{}')"
    fi
    if [ "$DRY" = 0 ] && command -v node >/dev/null 2>&1; then
      PID="$(gh project view "$NUM" --owner "$OWNER" --format json -q .id 2>/dev/null)"
      FIELDS_JSON="$FIELDS" PID="$PID" NUM="$NUM" OWNER="$OWNER" node -e '
        const f = JSON.parse(process.env.FIELDS_JSON || "{}").fields || [];
        const stage = f.find((x) => x.name === "Stage");
        if (!stage) { console.error("Stage field not found"); process.exit(1); }
        const options = Object.fromEntries((stage.options || []).map((o) => [o.name, o.id]));
        const out = { owner: process.env.OWNER, number: Number(process.env.NUM), projectId: process.env.PID, stageFieldId: stage.id, options };
        require("fs").writeFileSync(".claude/project.json", JSON.stringify(out, null, 2) + "\n");
      ' && say "project #$NUM ready; ids saved to .claude/project.json" || warn "could not record Project ids; set-stage.mjs will only update labels"
      warn "GitHub CLI cannot create board views: in the Project UI, add a Board view grouped by 'Stage' (one-time, 10 seconds)."
    fi
  fi
fi

# ---- summary ------------------------------------------------------------------------------------
echo
if [ "${#WARNINGS[@]}" -eq 0 ]; then say "done: no warnings."; else
  say "done with ${#WARNINGS[@]} warning(s):"; for w in "${WARNINGS[@]}"; do say "  - $w"; done
fi

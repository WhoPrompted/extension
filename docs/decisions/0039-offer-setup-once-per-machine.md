# 0039. Setup is offered once per machine: `~/.whoprompted/offered/` on the machine the extension runs on is the only "offered" state (amends 0030)

- Status: accepted
- Date: 2026-12-20
- Issue: #59

## Context
- The extension is `extensionKind: ["workspace"]`: in a remote window (SSH, dev container, WSL) it runs on the remote, and `homedir()`, `~/.whoprompted/` and every agent's hook files are the remote's. `ctx.globalState` is not: it is kept by the editor on the user's own computer and shared by every remote that editor opens.
- `startup()` decides the first-run offer from `globalState` `whoprompted.onboardingOffered`, so a second remote or a rebuilt container never sees it (#59). ADR 0030 decision 4 then claims `claude-code` silently on that remote (`onboardingOffered` true, no `offered/` folder there), so Claude Code is also left out of the new-agent notice.
- ADR 0030's "once per user" was always "once per user account per machine" for agent claims: `~/.whoprompted/` is in the home folder of whichever machine the extension runs on.
- v1.0 (macOS/Linux) wrote `~/.whoprompted/hook.js`, `version` and `editors.json` at every start, before the Node.js check, and kept "offered" only in `globalState`. v1.1 creates `offered/` on every machine where it started twice with Node.js (decision 4's claim), including remotes where nothing was ever shown.

## Decision
1. **Scope.** Every "offered" decision for setup and for agents is per user account per machine, read from `~/.whoprompted/offered/` where the extension runs. `globalState` `onboardingOffered` no longer decides anything (it is still cleared by Remove all data). ADR 0030 decision 4 (the v1.0 `claude-code` claim) is removed.
2. **First run on this machine** is a load with Node.js where `offered/` did not exist when the load started, or, in a remote window (`vscode.env.remoteName` set), where `offered/.setup` does not exist. Agents found already set up are claimed silently (ADR 0030 decision 2). If no detected supported agent is left without a hook, nothing is shown and no marker is written.
3. **Claim, then show.** The first-run offer is shown only by the process that creates `offered/.setup` with exclusive create (the existing `claim()`; a dot-name can never be an agent slug). It then claims the agents it covers (ADR 0030 decision 3) and shows the offer. `EEXIST` means another window won: carry on to the new-agent notice. Any other error: show nothing this load.
4. **Local 1.1+ machines** (no remote, `offered/` exists, no `.setup`): write `.setup` silently. No offer.
5. **Unchanged:** the Node-returned re-offer (`nodeMissing`, still per editor; it now also claims `.setup`), the new-agent notice apart from decision 4, the sharing offer and its per-editor list, uninstall keeping `offered/`, Remove all data deleting it.

## Alternatives considered
- **Keep `globalState`, add a machine check**: two sources of truth for one fact, and `globalState` cannot tell machines apart.
- **Tell v1.0 machines apart by a pre-existing `~/.whoprompted/version`**: the same state is left by a machine where 1.0 or 1.1 ran without Node.js and never offered, so it would silently skip the offer there, the very failure #59 is about. Rejected; a 1.0 user who declined, skipped 1.1 and still has an agent without a hook sees the offer once more.
- **Re-offer on every 1.1 machine without `.setup`**: would ask local 1.1 users who declined again, which #59 AC7 forbids. Limited to remotes (decision 2), where 1.1's claims were mostly made silently by decision 4.
- **A machine ID** (`vscode.env.machineId`, hostname): machineId is the client's; hostnames repeat across containers. The home folder is what a rebuild wipes, so it is the right key.

## Consequences
- A fresh SSH host, WSL distribution or rebuilt container offers setup at its first load with Node.js and an agent without a hook.
- One extra offer is possible, once, for: a 1.0 user who declined and skipped 1.1, and a remote opened under 1.1 where the offer or notice was really shown. Accepted as the cost of reaching remotes 1.1 already silenced.
- A local fresh install with no supported agent no longer shows an offer that ends in "found no supported agent"; it offers at the first load where one is found.
- A home folder restored or shared between machines counts as one machine (#59 non-goal).

## Confirmation
Proposed in the architect review of #59; approved by the human at G2, 2026-12-20.

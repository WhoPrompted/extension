# 0030. Each supported agent is offered once per user, claimed by an exclusive-create file in `~/.whoprompted/offered/`

- Status: accepted (G2 2026-12-13)
- Date: 2026-12-13
- Issue: #18

## Context
- #18 shows one start-up notice for supported agents that are installed, not set up, and never offered before. It must work the same way for every agent in the registry (`src/extension/agents/index.ts`, ADR 0017) without per-agent code.
- "Offered" state today is per editor: `globalState` keys `whoprompted.onboardingOffered` and `whoprompted.sharingOfferedRepos` (`src/extension/onboarding.ts`). `globalState` is separate for VS Code, Insiders, Cursor and VSCodium. It is also not a lock: windows that VS Code restores together activate at nearly the same moment, and each one can read "not offered" before any of them writes (#18 AC9).
- Setup writes per-user agent configuration (ADR 0007), so one answer covers every editor on the account. `~/.whoprompted/` already holds per-user state shared by all editors (hook copy, backups, editor list for ADR 0011).
- An agent counts as supported on this platform when its editor part has `setup` (Codex CLI's is absent on Windows, #88). A part with `setup` also has a `slug`, the name its records carry (ADR 0015).
- v1.0 shipped Claude Code only. Its first-run offer covered Claude Code, and it recorded only the boolean `onboardingOffered`.

## Decision
1. **Claim, then show.** Offering agent `<slug>` means creating `~/.whoprompted/offered/<slug>` with exclusive create (`open(path, 'wx')`, empty file). Only the process that creates it may name that agent. `EEXIST` means it was already offered; any other error means "not offered this time" and nothing is shown for it (quiet, retried at a later start). The claim is made before the notice appears, so closing or ignoring the notice still counts as offered.
2. **Newly detected** is computed from the registry only: `supported()` agents that `detect()` finds, whose hook is in none of `setup.files(repo)` (`setup.hasHook`), and that have no claim file. An agent found already set up is claimed silently, so a later Remove does not bring the notice back (pending the human's answer in #18).
3. **First run claims what it covers.** When the first-run offer (or the Node-returned re-offer) is shown, every supported agent detected at that moment is claimed first. No #18 notice runs on that start.
4. **v1.0 migration, once.** If `~/.whoprompted/offered/` does not exist and this editor's `onboardingOffered` is true, claim `claude-code` before computing newly detected agents. This is the only agent-specific line and it never grows: later agents are new by definition.
5. **Order at start-up.** Hook copy, then Node (no Node: no claim and no notice, ADR 0007 decision 8), then first-run or this notice, then the sharing offer after the notice is answered or closed. The check runs off the activation path, as `startup()` does today.
6. **Set up from the notice** calls the existing onboarding flow with the claimed slugs as a filter and without the repository sharing question (the sharing offer keeps its own path).
7. **Uninstall leaves `offered/`.** `dist/uninstall.js` keeps removing only the files it lists (ADR 0011). "Don't ask again" survives a reinstall; Manage agent hooks still sets an agent up.

## Alternatives considered
- **`globalState` list of slugs, written before showing**: per editor, so Cursor and VS Code would each show it, and windows restored together can both show it. Rejected for AC9.
- **One lock file around a read-modify-write of `offered.json`**: needs stale-lock handling after a crash. Per-slug exclusive create needs none and a lost claim is harmless.
- **A "supported since" version per agent** to tell upgrades from new installs: per-agent data in every part, and it adds nothing over claim files plus decision 4.

## Consequences
- Adding an agent needs no change to the notice: a new part with `setup` and `slug` is new on every machine that has it, which is #18's upgrade rule.
- Codex CLI on Windows is not claimed while it has no setup there, so it is offered once when #88 adds Windows support.
- Two windows racing may split the agents between two notices; each agent is still named once. Accepted.
- Windows now gets `~/.whoprompted/offered/` even without hooks; it holds no paths or content, only empty files named by slug.
- There is no reset short of deleting the folder; the plan lists a reset as a non-goal.

## Confirmation
Proposed in the architect review of #18; accepted when the human approved the plan at G2 (2026-12-13).

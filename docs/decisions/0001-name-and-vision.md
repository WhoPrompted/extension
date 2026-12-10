# 0001. Name the project and fix its one-line vision

- Status: accepted
- Date: 2026-12-09
- Issue: none

## Context
A repository created from `template-oss-tool` has no identity yet.

## Decision
The project is **WhoPrompted** (`extension`, in the `WhoPrompted` GitHub org). Vision: see which AI agent, model and session wrote
each line of code, on hover in VS Code: GitLens, but for agents. Licence: MIT, no CLA, copyright Prakash Sewani.

## Alternatives considered
- **AgentBlame**: rejected, already taken by similar projects.

## Consequences
The name appears in the README, manifests and titles. Renaming later is a new ADR. "WhoPrompted" was free on npm and GitHub on
9 Dec 2026. Marketplace and Open VSX name check done 2026-12-10: free on both (see ADR 0009).

## Confirmation
Confirmed by Prakash Sewani in the `/bootstrap` session, 2026-12-09.

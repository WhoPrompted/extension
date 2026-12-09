# {{TITLE}}

{{VISION}}

> **New from the `template-oss-tool` template?** Open this repo in Claude Code and run `/bootstrap`. It sets the name, licence, GitHub
> plumbing, and the stack. Delete this block when it is done.

## Install

_TODO after the stack is chosen: the one familiar command users run to get it._

## Usage

_TODO: the smallest end-to-end example and its expected output._

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

## How this repo is run

Work flows through GitHub Issues with human-approved gates, built by a small team of Claude Code agents, feature-first. See
[`AGENTS.md`](AGENTS.md) for the contract and [`docs/workflow.md`](docs/workflow.md) for the flow.

| Command | What it does |
|---|---|
| `/idea <text>` | Capture an idea as an issue |
| `/plan <#>` | **G1.** Approve the idea; plan drafted and architect-reviewed |
| `/approve <#>` | **G2.** Accept the reviewed plan; it is queued |
| `/build <#>` | Implement on a feature branch, PR into `dev` |
| `/review <#>` | Review the PR against the plan; you merge (**G3**) |
| `/harden` | Switch to hardening: tests, security, docs |
| `/release` | **G4.** Version, changelog, `dev` to `main` |
| `/phase`, `/status` | Show or switch the phase; cheap status board |

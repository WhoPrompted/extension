![WhoPrompted](images/readme-banner.png)

# WhoPrompted

See which AI agent, model and session wrote each line of code, on hover in VS Code: GitLens, but for agents.

## Install

Not published yet. It will ship on the VS Code Marketplace and Open VSX.

From source: `npm ci && npm run package`, then `code --install-extension whoprompted-<version>.vsix`.

## Usage

Not built yet. Today the extension only registers "WhoPrompted: Show status". See [`docs/product.md`](docs/product.md) for what is coming.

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

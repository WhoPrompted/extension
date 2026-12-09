# Stack notes: guidance, not gospel

Qualitative shapes only. **No versions here on purpose**: resolve versions live and verify current practice with a search when the choice matters.

## The decision that matters most: distribution

| How users get it | What that implies |
|---|---|
| `npm i -g` / `npx` | TypeScript/Node; keep the dependency tree small; publishing is a registry release |
| `cargo install` / release binaries | Rust; single static binary; cross-compilation is part of release work |
| `go install` / release binaries | Go; trivial cross-compilation; no runtime needed |
| `pipx` / `uv tool` | Python; declare an entry point; pin for reproducibility |
| Native app (macOS/Windows/Linux) | Swift / C# / Rust+GUI; signing, notarisation and an update path are part of the product |
| Browser or editor extension | TypeScript; store review and manifest permissions shape the design |
| Container image / self-hosted service | Any language; image size, CVE surface and an upgrade path become your problem |
| Hosted web app / SaaS | Pick for the team's speed; auth, data, deployment and cost are the real decisions |
| A script users curl | Keep it dependency-free and auditable; checksums/signing matter |

If users cannot get it in one familiar step, it is not shippable regardless of code quality.

## CLI shape
- One executable, subcommands over multiple binaries. `--help` is documentation: make it honest.
- stdout is data, stderr is logs. `--json` for machine output; keep it stable once shipped.
- Exit codes are a contract. Config precedence: flags, then env, then file; document it.

## Library shape
- The public API is the product: small, explicit exports. Version honestly (semver); breaking change = major + migration note.
- Prefer zero runtime dependencies. Each one is a supply-chain liability.

## Service / app shape
- Decide auth, data ownership, and the deployment target before frameworks. Keep secrets out of the repo from day one.
- A single deployable beats a distributed system until you can prove you need one.

## Build-phase reminder
In `build` the repo has **no tests, lint or formatters** by design. Pick a stack that makes adding them later cheap (a standard test runner
and linter exist), but do not install them yet.

## Release hygiene
- The version lives in one manifest; a promotion PR `dev` -> `main` declares the bump and updates the changelog.
- Every merge to `main` triggers the release workflow. Tag only if the ecosystem requires it.
- Scope publishing credentials narrowly; add checksums/signatures for downloadable binaries and provenance where supported.

## Always
- Resolve versions live. Never copy a version out of this file, `docs/`, or a blog post.
- Two similar modules beat one premature abstraction; three is when you extract.
- The README and `--help` are part of the product; keep them true.

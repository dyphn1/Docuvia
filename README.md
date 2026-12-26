# Docuvia2

> See what a change needs you to decide, before you merge it.

Docuvia reads a change and tells the person responsible for it three things: what they have to decide, what the change can affect, and what could not be verified. It runs locally, quotes the file and line behind each decision, and says so when it does not know.

## What You Get

`docuvia review` prints a brief for a branch or pull request:

| Part                        | What it tells you                                                                                                                                                                                                     |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What you need to decide** | Changes to supported runtime or toolchain versions, new or breaking dependencies, removed commands and flags, and database migrations. README lines that still promise the old version are listed next to the change. |
| **What it can affect**      | The files that depend on what changed. Confirmed dependents and possible ones are kept apart, and only confirmed ones raise the risk level.                                                                           |
| **Not verified**            | What was not checked, and where the evidence is missing or out of date.                                                                                                                                               |

Which decisions are found depends on the project:

| Decision                       | npm (`package.json`) | Go (`go.mod`) | Rust (`Cargo.toml`) | Others |
| ------------------------------ | :------------------: | :-----------: | :-----------------: | :----: |
| Supported runtime or toolchain |          ✅          |      ✅       |         ✅          |   —    |
| New or breaking dependencies   |          ✅          |      ✅       |         ✅          |   —    |
| Removed commands and flags     |          ✅          |       —       |          —          |   —    |
| Database migrations            |          ✅          |      ✅       |         ✅          |   ✅   |

When a change touches something marked "—", the brief names it under "Not verified" instead of staying silent.

`--format=markdown` prints the same brief as a pull request comment with an impact map. `--format=html` prints it as one page to open in a browser: `npx docuvia review main --format=html > review.html`.

Also included:

- **`docuvia impact`** shows what depends on one symbol or file before you change it, including uncommitted changes and commits inside submodules.
- **`docuvia doctor`** also lists files, links and scripts that your documents name but the repository does not have.
- **Recorded decisions** keep the reason behind a piece of code next to it, and appear when that code is affected.
- **Local data**: the graph is a SQLite database inside your repository. No cloud service is required.

### Not done yet

- `review` does not detect changed permission or security rules, or changed defaults and behaviour. The brief says this each time.
- It does not infer what the author intended. It reports what the files show.
- Docuvia does not find contradictions in meaning by itself. An agent can report them, and `docuvia doctor --conflicts=<file>` checks the quotes and puts both statements side by side for you to decide.

The plan is in [#604](https://github.com/dyphn1/Docuvia/issues/604).

### Add-on: code lookup for AI agents

The same graph can be searched with `docuvia query` or through a local MCP server (`docuvia mcp`). `docuvia init` can install the integration for Claude, Cursor, GitHub Copilot, Codex, Continue and Hermes. Use plain text search to find code; use the graph for recorded decisions and dependents.

## Supported Languages

AST parsing (Tier A) covers every language below out of the box. LSP escalation (Tier B, `--escalate-to-lsp`) adds cross-file, LSP-precision `calls` edges on top, once its language server is installed and resolvable — see [Environment Setup](#environment-setup).

| Language                | File Extensions                                                         | AST Parsing (Tier A) | LSP Server (Tier B)              | Install Command                                                                                                     |
| ----------------------- | ----------------------------------------------------------------------- | :------------------: | -------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| TypeScript / JavaScript | `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`            |          ✅          | `typescript-language-server`     | `npm install -D typescript-language-server typescript`                                                              |
| Python                  | `.py`                                                                   |          ✅          | `pyright` (`pyright-langserver`) | `npm install -D pyright`                                                                                            |
| Go                      | `.go`                                                                   |          ✅          | `gopls`                          | `go install golang.org/x/tools/gopls@latest`                                                                        |
| Rust                    | `.rs`                                                                   |          ✅          | `rust-analyzer`                  | `rustup component add rust-analyzer`                                                                                |
| Java                    | `.java`                                                                 |          ✅          | `jdtls` (Eclipse JDT LS)         | `brew install jdtls` (macOS) / see [download page](https://download.eclipse.org/jdtls/)                             |
| C / C++                 | `.c`, `.h`, `.cpp`, `.cxx`, `.cc`, `.hpp`, `.hxx`, `.hh`, `.cu`, `.cuh` |          ✅          | `clangd`                         | `brew install llvm` (macOS) / `apt install clangd` (Linux) / [LLVM installer](https://releases.llvm.org/) (Windows) |
| C#                      | `.cs`                                                                   |          ✅          | `csharp-ls`                      | `dotnet tool install --global csharp-ls`                                                                            |
| PHP                     | `.php`, `.phtml`, `.php3`, `.php4`, `.php5`, `.phps`                    |          ✅          | `intelephense`                   | `npm install -D intelephense`                                                                                       |
| Ruby                    | `.rb`, `.rake`, `.gemspec`                                              |          ✅          | `ruby-lsp`                       | `gem install ruby-lsp`                                                                                              |

## Installation

### Environment Requirements

| Requirement            | Minimum Version                | Why                                                                                      |
| ---------------------- | ------------------------------ | ---------------------------------------------------------------------------------------- |
| Node.js                | 22 LTS+                        | Runs the CLI, MCP server, and all TypeScript packages                                    |
| pnpm                   | 9.15.9+ (`packageManager` pin) | Workspace-aware install/build/test across `lib/*`                                        |
| Git                    | 2.30+                          | Powers history ingestion (system `git` CLI)                                              |
| Per-language toolchain | See table above                | Only needed for that language's LSP escalation (Tier B); AST parsing needs nothing extra |

### Environment Setup

1. **Install Node.js and pnpm**

   ```bash
   corepack enable
   corepack prepare pnpm@9.15.9 --activate
   ```

2. **Install project dependencies and build**

   ```bash
   pnpm install
   pnpm run build
   ```

   If `docuvia` isn't resolvable afterwards (`npx --no-install docuvia --version` errors), re-run `pnpm install --force` once — this regenerates the workspace's `node_modules/.bin/docuvia` shim, which can go stale after a fresh clone or a Node/pnpm upgrade.

3. **(Optional) Install LSP servers for the languages you work in** — use the Install Command column above. TypeScript/Python/PHP servers are npm-distributed; installing them as project `devDependencies` (as shown) is the most reliable option, since Docuvia also falls back to `npx --no-install` when no local copy is found. Go/Rust/Java/C++/C#/Ruby servers are native binaries resolved from `PATH` first, then a set of well-known per-toolchain install directories (e.g. `~/go/bin`, `~/.cargo/bin`, `~/.dotnet/tools`) as a fail-safe, so a fresh shell that hasn't picked up `PATH` yet still finds them.

4. **Verify your setup**

   ```bash
   npx docuvia doctor
   ```

   `doctor` reports whether each installed language server actually resolves, without requiring a full `analyze --escalate-to-lsp` run first — it now fails (not just informs) when a language you've actually got queued for Tier B isn't ready, so fix that before running `analyze --escalate-to-lsp` for real (or pass `--fallback-ast` to degrade to AST-only precision instead of failing).

## Quick Start

```bash
# 1. Initialize Docuvia in a repo (this repo, or your own) — scaffolds .docuvia/,
#    runs the first AST ingestion, and installs agent integrations for every
#    supported platform (pass --platform=claude,codex,... to pick a subset)
npx docuvia init

# 2. See what your branch needs decided, what it can affect, and what was not verified
npx docuvia review main

# 3. Before changing a symbol or file, see what depends on it
npx docuvia impact verifyToken

# 4. Inspect graph size / row counts at any time
npx docuvia status

# Add-on: search the graph for a symbol or a recorded decision
npx docuvia query "AstWorkerPool" --format=human
```

Run `npx docuvia <command> --help` for the full flag reference, or see [CLI Commands](docs/gitbook/user-guide/cli.md) in the docs for a command-by-command deep dive (including `mcp`, `snapshot`/`hydrate`, and `export-topology`).

## Documentation

The complete documentation — including the critical system architecture and design principles — lives in the `docs/gitbook/` directory, structured as a GitBook. Start here:

- [Prologue: Vision & Goal](docs/gitbook/README.md)
- [Full Table of Contents](docs/gitbook/SUMMARY.md) — every architecture guide, coding guideline, CLI command reference, ADR, and workflow doc
- [System Architecture Guide](docs/gitbook/architecture/README.md)
  - [The Virtual Contracts Architecture](docs/gitbook/architecture/virtual-contracts-architecture.md)
  - [Application Lifecycle & State Management](docs/gitbook/architecture/application-lifecycle-and-state.md)
  - [Unified Error Handling Strategy](docs/gitbook/architecture/error-handling-architecture.md)
  - [Event-Driven Logging Architecture](docs/gitbook/architecture/logging-architecture.md)
  - [Strict Testing & Quality Gates](docs/gitbook/architecture/testing-and-quality-architecture.md)
- [Coding Guidelines](docs/gitbook/guidelines/README.md) — design spirit, file placement rules, naming conventions
- [User Guide: CLI Commands](docs/gitbook/user-guide/cli.md)
- [Architecture Decision Records](docs/gitbook/adr/README.md)

## Self-Hosting: Docuvia Analyzes Docuvia

Docuvia2 is self-hosted — it uses its own knowledge graph to develop and verify itself, rather than an external code-intelligence tool. Git hooks (installed via Husky) keep the local graph current as you work:

- **`post-commit`**: fires `docuvia analyze` in the background (Tier A — deterministic AST delta, sub-second, never blocks the commit).
- **`pre-push`** (off by default, turn on with `docuvia hooks enable tier-b-c-prepush`): runs `docuvia analyze --escalate-to-lsp --fallback-ast && docuvia snapshot && docuvia sync-knowledge` synchronously (Tier B — LSP-precision cross-file edges), so pushed code always carries corrected knowledge. `--fallback-ast` degrades to AST-only precision instead of failing when the LSP environment isn't ready — a manual `analyze --escalate-to-lsp` (without that flag) fails outright instead, so run `doctor` first. This never blocks the push on failure; see [PLAT-007: Tiered Background Knowledge Evolution](docs/gitbook/adr/platform/PLAT-007-tiered-background-knowledge-evolution.md).

Before making structural changes (by hand or via an AI agent), check the blast radius, and query the graph for the decisions behind the code:

```bash
npx --no-install docuvia impact <symbolOrFile>
npx --no-install docuvia query "<concept_or_file>" --format=prompt
```

## For AI Agents and Developers

Before contributing, please read [AGENTS.md](AGENTS.md) carefully to understand the strict architectural constraints of this repository, the project structure, and how to use Docuvia while working on it. It also carries the same Docuvia instructions above, so agent platforms that load `AGENTS.md` directly (e.g. Codex) pick them up automatically.

## License

Docuvia2 is released under the MIT license (see the `license` field in [package.json](package.json)).

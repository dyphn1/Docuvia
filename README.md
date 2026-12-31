# Docuvia

> See what a change needs you to decide, before you merge it.

Docuvia reads a change and tells the person responsible for it three things: what they have to decide, what the change can affect, and what could not be verified. It runs locally, quotes the file and line behind each decision, and says so when it does not know.

## What You Get

`docuvia review` prints a brief for a branch or pull request:

| Part                        | What it tells you                                                                                                                                                                                                     |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What you need to decide** | Changes to supported runtime or toolchain versions, new or breaking dependencies, removed commands and flags, and database migrations. README lines that still promise the old version are listed next to the change. |
| **What it can affect**      | The files that depend on what changed. Confirmed dependents and possible ones are kept apart, and possible ones never raise the risk level.                                                                           |
| **Not verified**            | What was not checked, and where the evidence is missing or out of date.                                                                                                                                               |

Which decisions are found depends on the project:

| Decision                       | npm (`package.json`) | Go (`go.mod`) | Rust (`Cargo.toml`) | Others |
| ------------------------------ | :------------------: | :-----------: | :-----------------: | :----: |
| Supported runtime or toolchain |          ✅          |      ✅       |         ✅          |   —    |
| New or breaking dependencies   |          ✅          |      ✅       |         ✅          |   —    |
| Removed commands and flags     |          ✅          |       —       |          —          |   —    |
| Database migrations            |          ✅          |      ✅       |         ✅          |   ✅   |

When a change touches something marked "—", the brief names it under "Not verified" instead of staying silent.

`--format=markdown` prints the same brief as a pull request comment with an impact map. `--format=html` prints it as one page to open in a browser: `docuvia review main --format=html > review.html`.

Also included:

- **`docuvia impact`** shows what depends on one symbol or file before you change it, including uncommitted changes and commits inside submodules.
- **`docuvia doctor`** also lists files, links and scripts that your documents name but the repository does not have.
- **Recorded decisions** keep the reason behind a piece of code next to it, and appear when that code is affected.
- **Local data**: the graph is a SQLite database inside your repository. No cloud service is required.

### Not done yet

- `review` compares the permissions of a GitHub Actions workflow, but not those of a single job, other security rules, or changed defaults and behaviour. The brief says this each time.
- It does not infer what the author intended. It reports what the files show.
- Docuvia does not find contradictions in meaning by itself. An agent can report them, and `docuvia doctor --conflicts=<file>` checks the quotes and puts both statements side by side for you to decide.

The plan is in [#604](https://github.com/dyphn1/Docuvia/issues/604).

### Add-on: code lookup for AI agents

The same graph can be searched with `docuvia query` or through a local MCP server (`docuvia mcp`). `docuvia init` can install the integration for Claude, Cursor, GitHub Copilot, Codex, Continue and Hermes. Use plain text search to find code; use the graph for recorded decisions and dependents.

## Install

You need Node.js 22 or newer and Git 2.30 or newer. Your project can be in any language.

```bash
npm install -g docuvia
```

The global install lets the Git hook find Docuvia after each commit. In a Node.js project, `npm install -D docuvia` works as well; then write `npx docuvia` instead of `docuvia`.

## Quick Start

```bash
# Once per repository: build the graph, add the Git hooks and the AI agents you use
docuvia init --platform=claude

# See what your branch needs decided, what it can affect, and what was not verified
docuvia review main

# Before changing a symbol or file, see what depends on it
docuvia impact src/auth.ts

# When something does not work
docuvia doctor
```

`init` adds every supported agent when you leave out `--platform`; `--platform=` adds none. `docuvia uninstall` removes what `init` added, and `--keep-decisions` keeps the decisions you recorded.

`docuvia --help` lists all commands, and `docuvia <command> --help` explains one with examples. The [CLI guide](docs/gitbook/user-guide/cli.md) goes into detail.

## Supported Languages

Docuvia reads every language below without further tools. For Java, PHP and Ruby this covers single files only: without a language server, `impact` does not know who uses a file from another one ([#697](https://github.com/dyphn1/Docuvia/issues/697)).

Optional: `docuvia analyze --escalate-to-lsp` confirms calls with a language server. Install the one for your language, build the project, and check it with `docuvia doctor`. Servers from npm are found in the project; the others on `PATH` or in the usual folders, such as `~/go/bin` and `~/.cargo/bin`.

| Language                | File Extensions                                                         | Built in | Optional language server         | Install Command                                                                                                     |
| ----------------------- | ----------------------------------------------------------------------- | :------: | -------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| TypeScript / JavaScript | `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`            |    ✅    | `typescript-language-server`     | `npm install -D typescript-language-server typescript`                                                              |
| Python                  | `.py`                                                                   |    ✅    | `pyright` (`pyright-langserver`) | `npm install -D pyright`                                                                                            |
| Go                      | `.go`                                                                   |    ✅    | `gopls`                          | `go install golang.org/x/tools/gopls@latest`                                                                        |
| Rust                    | `.rs`                                                                   |    ✅    | `rust-analyzer`                  | `rustup component add rust-analyzer`                                                                                |
| Java                    | `.java`                                                                 |    ✅    | `jdtls` (Eclipse JDT LS)         | `brew install jdtls` (macOS) / see [download page](https://download.eclipse.org/jdtls/)                             |
| C / C++                 | `.c`, `.h`, `.cpp`, `.cxx`, `.cc`, `.hpp`, `.hxx`, `.hh`, `.cu`, `.cuh` |    ✅    | `clangd`                         | `brew install llvm` (macOS) / `apt install clangd` (Linux) / [LLVM installer](https://releases.llvm.org/) (Windows) |
| C#                      | `.cs`                                                                   |    ✅    | `csharp-ls`                      | `dotnet tool install --global csharp-ls`                                                                            |
| PHP                     | `.php`, `.phtml`, `.php3`, `.php4`, `.php5`, `.phps`                    |    ✅    | `intelephense`                   | `npm install -D intelephense`                                                                                       |
| Ruby                    | `.rb`, `.rake`, `.gemspec`                                              |    ✅    | `ruby-lsp`                       | `gem install ruby-lsp`                                                                                              |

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

## Building from Source

```bash
corepack enable
corepack prepare pnpm@9.15.9 --activate
pnpm install
pnpm run build
```

If `npx --no-install docuvia --version` fails afterwards, run `pnpm install --force` once.

This repository uses Docuvia on itself. Read [AGENTS.md](AGENTS.md) before you contribute: it has the architecture rules, the project structure and how to use Docuvia here.

## License

Docuvia is released under the MIT license (see the `license` field in [package.json](package.json)).

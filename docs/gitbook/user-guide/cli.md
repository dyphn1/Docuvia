# CLI Commands

The `docuvia` Command Line Interface (CLI) shows what a change needs you to decide, what it can affect, and what could not be verified. The other commands keep the local graph behind those answers up to date, or search it.

The CLI is built with a script-first philosophy. Commands execute non-interactively by default to prevent hanging in CI or AI workflows. You can opt-in to a guided **Wizard-Style Interactive Shell** by appending the `--interactive` flag.

## Available Commands

| Command                                                 | Description                                                                            |
| :------------------------------------------------------ | :------------------------------------------------------------------------------------- |
| **[`docuvia review [baseRef]`](cli/review.md)**         | Show what a change needs you to decide, what it can affect, and what was not verified. |
| **[`docuvia impact <target>`](cli/impact.md)**          | Show what depends on a symbol or file before you change it.                            |
| **[`docuvia init`](cli/init.md)**                       | Initialize the local project, SQLite database, and configure platforms.                |
| **[`docuvia analyze [path]`](cli/analyze.md)**          | Analyze the project/file and construct the AST knowledge graph.                        |
| **[`docuvia snapshot`](cli/snapshot.md)**               | Commit the graph into git itself (local `docuvia-knowledge` branch).                   |
| **[`docuvia hydrate`](cli/hydrate.md)**                 | Rebuild `local.db` from the knowledge branch.                                          |
| **[`docuvia sync-knowledge`](cli/sync-knowledge.md)**   | Fetch, merge, and push the knowledge branch across clones.                             |
| **[`docuvia query [search_query]`](cli/query.md)**      | Query the local knowledge graph via the terminal (FTS Keyword Search).                 |
| **[`docuvia status`](cli/status.md)**                   | Check the health and statistics of the local SQLite index database.                    |
| **[`docuvia clean`](cli/clean.md)**                     | Wipe the local knowledge graph database (`local.db`).                                  |
| **[`docuvia export-topology`](cli/export-topology.md)** | Export the knowledge graph as an offline interactive topology map.                     |
| **[`docuvia mcp`](cli/mcp.md)**                         | Start the local MCP stdio server for direct integration.                               |
| **[`docuvia uninstall`](cli/uninstall.md)**             | Securely reverse `init` hooks and remove Docuvia artifacts.                            |
| **[`docuvia doctor`](cli/doctor.md)**                   | Diagnose Git sync issues, remote reachability, and SQLite health.                      |
| **[`docuvia hooks <subcommand>`](cli/hooks.md)**        | List/enable/disable/check Docuvia's toggleable automation hooks.                       |

> **Interactive Prompts (`--interactive`)**: A command stops with an error when a required argument is missing. With `--interactive`, on a terminal outside CI, `query` asks for it, `init` and `clean` ask for confirmation, and `uninstall` lets you choose the integrations.
>
> **Errors**: `docuvia` alone prints the list of commands. An unknown command, an unknown flag, or a flag without the value it needs stops with exit code 1 before anything runs, and says how to see the usage.
>
> **Strict Repo-Scoped Boundaries**: Commands will never modify machine-global state (e.g., OS configurations). All actions and artifacts are strictly confined to your current workspace.
>
> **Structured logs**: Every one-shot command writes a JSONL run log to `.docuvia/logs/<command>.log` — one line per event (`.start`, `.summary`, `.error`) — useful for auditing headless AI agent runs.

## Environment variables

A number that cannot be used is ignored.

| Variable                                                                                        | Default                         | Effect                                                                                                                                      |
| ----------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `LOG_LEVEL`                                                                                     | off                             | Warnings and errors are plain text. With a level, `stderr` gets a JSON log: `silent`, `fatal`, `error`, `warn`, `info`, `debug` or `trace`. |
| `DOCUVIA_PRETTY_LOGS`                                                                           | off                             | `1` makes that log readable. Needs the package `pino-pretty`.                                                                               |
| `DOCUVIA_WORKSPACE_ROOT`                                                                        | current folder                  | The project of the [MCP server](cli/mcp.md).                                                                                                |
| `DOCUVIA_LSP_BINARY`, `DOCUVIA_LSP_ARGS`, `DOCUVIA_LSP_TIMEOUT_MS`, `DOCUVIA_LSP_MAX_PROCESSES` | see [`analyze`](cli/analyze.md) | The language server.                                                                                                                        |
| `DOCUVIA_TIER_B_COMMIT_CAP`                                                                     | 512000                          | After this many bytes of changed source, `analyze` reminds you to run the language server step. It does not limit that step.                |

## Upgrading from 1.39

Use `sync-knowledge` to share decisions through Git. The `publish` command is gone. Use `query` or `impact` to inspect calls. Docuvia still blocks rules automatically when a language server proves them wrong. The `call-resolution` command and caller policy setting are gone.

Record decisions with `analyze <file> --agent-authored`. Docuvia ignores the old extraction queue and budget. Remove `--tier-c-all` from analyze scripts and `--skip-llm` from doctor scripts. Both flags still work with a warning and have no effect. Remove the old `AI_DOCUVIA_*` and `DOCUVIA_TIER_C_*` settings, `DOCUVIA_CALLS_CALLER_POLICY`, `DOCUVIA_API_URL` and `MCP_PAT` from your Docuvia configuration.

Run `docuvia init` again: it adds the `post-merge` hook and updates the hook of the agent. `doctor` fails until then, and names variables that are still set but no longer used (not `MCP_PAT`, which other tools use too).

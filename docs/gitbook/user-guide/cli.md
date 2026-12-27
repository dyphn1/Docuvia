# CLI Commands

The `docuvia` Command Line Interface (CLI) shows what a change needs you to decide, what it can affect, and what could not be verified. The other commands keep the local graph behind those answers up to date, or search it.

The CLI is built with a script-first philosophy. Commands execute non-interactively by default to prevent hanging in CI or AI workflows. You can opt-in to a guided **Wizard-Style Interactive Shell** by appending the `--interactive` flag.

## Available Commands

| Command                                                            | Description                                                                            |
| :----------------------------------------------------------------- | :------------------------------------------------------------------------------------- |
| **[`docuvia review [baseRef]`](cli/review.md)**                    | Show what a change needs you to decide, what it can affect, and what was not verified. |
| **[`docuvia impact <target>`](cli/impact.md)**                     | Show what depends on a symbol or file before you change it.                            |
| **[`docuvia init`](cli/init.md)**                                  | Initialize the local project, SQLite database, and configure platforms.                |
| **[`docuvia analyze [path]`](cli/analyze.md)**                     | Analyze the project/file and construct the AST knowledge graph.                        |
| **[`docuvia snapshot`](cli/snapshot.md)**                          | Commit the graph into git itself (local `docuvia-knowledge` branch).                   |
| **[`docuvia hydrate`](cli/hydrate.md)**                            | Rebuild `local.db` from the knowledge branch.                                          |
| **[`docuvia sync-knowledge`](cli/sync-knowledge.md)**              | Fetch, merge, and push the knowledge branch across clones.                             |
| **[`docuvia publish`](cli/publish.md)**                            | Publish L3 decisions to the remote server.                                             |
| **[`docuvia query [search_query]`](cli/query.md)**                 | Query the local knowledge graph via the terminal (FTS Keyword Search).                 |
| **[`docuvia status`](cli/status.md)**                              | Check the health and statistics of the local SQLite index database.                    |
| **[`docuvia clean`](cli/clean.md)**                                | Wipe the local knowledge graph database (`local.db`).                                  |
| **[`docuvia export-topology`](cli/export-topology.md)**            | Export the knowledge graph as an offline interactive topology map.                     |
| **[`docuvia mcp`](cli/mcp.md)**                                    | Start the local MCP stdio server for direct integration.                               |
| **[`docuvia uninstall`](cli/uninstall.md)**                        | Securely reverse `init` hooks and remove Docuvia artifacts.                            |
| **[`docuvia doctor`](cli/doctor.md)**                              | Diagnose Git sync issues, remote reachability, and SQLite health.                      |
| **[`docuvia hooks <subcommand>`](cli/hooks.md)**                   | List/enable/disable/check Docuvia's toggleable automation hooks.                       |
| **[`docuvia call-resolution quarantine`](cli/call-resolution.md)** | List, clear, and audit local Tier B rule quarantines.                                  |

> **Interactive Prompts (`--interactive`)**: A command stops with an error when a required argument is missing. With `--interactive`, on a terminal outside CI, `query` and `publish` ask for it, `init` and `clean` ask for confirmation, and `uninstall` lets you choose the integrations.
>
> **Errors**: `docuvia` alone prints the list of commands. An unknown command, an unknown flag, or a flag without the value it needs stops with exit code 1 before anything runs, and says how to see the usage.
>
> **Strict Repo-Scoped Boundaries**: Commands will never modify machine-global state (e.g., OS configurations). All actions and artifacts are strictly confined to your current workspace.
>
> **Structured logs**: Every one-shot command writes a JSONL run log to `.docuvia/logs/<command>.log` — one line per event (`.start`, `.summary`, `.error`) — useful for auditing headless AI agent runs.

## Environment variables

A number that cannot be used is ignored.

| Variable                                                                                                                         | Default                         | Effect                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LOG_LEVEL`                                                                                                                      | `warn`                          | Detail of the JSON log on `stderr`: `silent`, `fatal`, `error`, `warn`, `info`, `debug` or `trace`.                                                   |
| `DOCUVIA_PRETTY_LOGS`                                                                                                            | off                             | `1` makes that log readable. Needs the package `pino-pretty`.                                                                                         |
| `DOCUVIA_WORKSPACE_ROOT`                                                                                                         | current folder                  | The project of the [MCP server](cli/mcp.md).                                                                                                          |
| `DOCUVIA_LSP_BINARY`, `DOCUVIA_LSP_ARGS`, `DOCUVIA_LSP_TIMEOUT_MS`, `DOCUVIA_LSP_MAX_PROCESSES`                                  | see [`analyze`](cli/analyze.md) | The language server.                                                                                                                                  |
| `DOCUVIA_TIER_B_COMMIT_CAP`                                                                                                      | 512000                          | After this many bytes of changed source, `analyze` reminds you to run the language server step. It does not limit that step.                          |
| `AI_DOCUVIA_INTEGRATIONS_OPENAI_BASE_URL`, `AI_DOCUVIA_INTEGRATIONS_OPENAI_API_KEY`, `AI_DOCUVIA_MODEL`, `AI_DOCUVIA_FAST_MODEL` | none                            | The LLM. It is used only when the URL and a model are set.                                                                                            |
| `DOCUVIA_TIER_C_DAILY_CALL_CAP`                                                                                                  | 50                              | LLM calls per day for the queue that `analyze --escalate-to-lsp` works off.                                                                           |
| `DOCUVIA_TIER_C_DAILY_TOKEN_CAP`                                                                                                 | 100000                          | Estimated tokens per day for it.                                                                                                                      |
| `DOCUVIA_TIER_C_WALL_CLOCK_MS`                                                                                                   | 12000                           | Milliseconds per run.                                                                                                                                 |
| `DOCUVIA_TIER_C_ITEM_CAP`                                                                                                        | 20                              | Items per run.                                                                                                                                        |
| `DOCUVIA_TIER_C_LOAD_THRESHOLD`                                                                                                  | 0.8                             | The queue waits while the load per processor core is higher.                                                                                          |
| `DOCUVIA_CALLS_CALLER_POLICY`                                                                                                    | `scope-resolver-v1`             | For evaluation only: how a call is assigned to its caller. The others are `exact-enclosing-v1` and `exact-enclosing-v2`. A change rebuilds the graph. |

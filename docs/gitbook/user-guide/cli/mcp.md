# `docuvia mcp`

Start the local MCP stdio server to allow AI IDEs (Cursor, Windsurf) or Desktop clients (Claude Desktop) to query the knowledge graph.

## Usage

```bash
docuvia mcp
```

## Options

_(This command does not accept any options, arguments, or flags.)_

## Tool inputs

- `docuvia_init` sets up the graph and Git hooks. Run `docuvia init` in the project to install platform integrations.
- `docuvia_query` applies `limit` separately to results, callers and callees.
- `docuvia_detect_changes` accepts `baseRef`, `head` and `intent`. With `head`, supply a base ref and use the checked-out commit as the head. The tool reviews committed changes since the merge base. Without it, the tool reviews the working tree. Set `intent` to the path of a text file containing the issue or plan, as with `review --intent`. Relative paths start at the project root.

## Under the Hood

When you run `docuvia mcp`:

1. **Stdio Server**: The CLI launches an ongoing process that listens to `stdin` and writes to `stdout` following the JSON-RPC MCP specification.
2. **Tool Exposure**: It exposes `docuvia_init`, `docuvia_status`, `docuvia_query`, `docuvia_impact`, `docuvia_detect_changes` (the counterpart of `docuvia review`) and `docuvia_apply_decision` (records a decision for the next commit) to the connected LLM.
3. **Service Layer**: The MCP server wraps the identical `@workspace/core` logic as the standard CLI commands, ensuring behavioral parity.

_(Note: a tool call writes to the same JSONL logs in `.docuvia/logs/` as its command; `docuvia_apply_decision` only writes the staging file. The server itself logs to `stderr`.)_

## Configuration

Typically, you do not run this command manually. It is configured as a command in your AI client's MCP configuration:

```json
{
  "mcpServers": {
    "docuvia": {
      "command": "npx",
      "args": ["docuvia", "mcp"]
    }
  }
}
```

A client that starts the server in another folder, such as Claude Desktop, has to name the project: add `"env": { "DOCUVIA_WORKSPACE_ROOT": "/path/to/project" }` next to `args`.

## Examples

Start the MCP server manually (for testing stdio):

```bash
docuvia mcp
```

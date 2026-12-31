# `docuvia query`

The `query` command searches the local SQLite knowledge graph for specific nodes, concepts, or symbols.

When the shared snapshot comes from a newer version, Docuvia asks you to update. With `--format=json`, the result has a `versionWarnings` array for it.

> **Note:** Local Vector Search has been officially deprecated. The `query` command uses strict Heuristic Keyword Querying (FTS5 + BM25 matching) and 1-hop SQL joins. It does NOT invoke an LLM for agentic 4-way routing.

## Usage

```bash
docuvia query [search_query] [flags]
```

## Options

### Arguments

- `[search_query]`: The keyword or concept to search for. If omitted, the command will fail-fast unless `--interactive` is specified to trigger a prompt.

### Flags

- `--format=<human|prompt|json>`: Specify the output format. `human` formats the output into a terminal-friendly list, `prompt` packages the results into a strict `<docuvia_context>` XML block optimized for safe prompt injection, and `json` emits the structured `LocalQueryResult` verbatim (pure JSON on stdout, no banner/spinner — for scripted/agent use). An unknown value fails fast with a list of the available formats.
- `--limit=<number>`: Show at most this many results (default 10), and at most this many callers and this many callees; `1` or more. The number of callers and callees left out is shown. Without the flag, all callers and callees are shown.
- `--explain-resolution`: With `--format=json` or `--format=prompt`, include the complete per-call-site resolver, verification, dependency, and candidate evidence for call edges; the default output shows a summary of it. By default, call edges show a bounded certainty summary: likely results include confidence and up to two alternatives, while ambiguous results include at most three ordered candidates.
- `--path=<file or folder>`: Look up an exact name in a project-relative file or folder. For example, `docuvia query gitBlobOid --path=skills` uses the symbol in `skills/` or its subfolders. The callers, callees and decisions come from that match. If the name is absent there, the result is empty. The characters `_` and `%` are literal.
- `--quick`: Do not wait. After a large uncommitted change, building the graph that includes it takes several seconds. With this flag, `query` answers from the last commit, says how many changed files are left out (`uncommittedNotIncluded` in JSON, `<note>` in the prompt format), and lets the graph be built in the background for the next query. The search hook of Claude Code uses it.
- `--interactive`, `-i`: Opt-in to interactive prompts (e.g. to prompt for the missing `<search_query>`).

## Under the Hood

When you run `docuvia query`:

1. **FTS5 Search**: The query layer hits the SQLite FTS5 virtual tables to find matching L2 (Implementation) or L3 (Domain Concept) nodes.
2. **Context Block Assembly**: Instead of dumping raw JSON, the results can be formatted into a strict `<docuvia_context>` XML block when `--format=prompt` is used. This is designed for safe prompt injection, preventing context bloat. `--format=json` skips the XML projection and serializes the underlying `LocalQueryResult` object (L2/L3/context, including `matchType` and any `tierBCoverage` hint) directly, for scripts. The MCP query tool returns the `<docuvia_context>` text instead.
   Each call edge says how sure it is: `found in the code`, `verified by a language server`, or `possible`. Use `--explain-resolution` when the full source and dependency evidence is needed; MCP query accepts the equivalent `explainResolution: true` detail parameter.
3. **Command Logging**: A structured JSONL log is written to `.docuvia/logs/query.log`.

A language server can confirm the original target (`verified`) or replace a wrong target (`corrected`). Both appear as `verified by a language server`. JSON and prompt output keep the status. A refuted target with no confirmed replacement (`contradicted`) appears as `possible`. An `unverified` call keeps the label for its resolution class.

How a language server confirms a call, and when that ends, is described for [`impact`](impact.md).

## Examples

Find context regarding authentication (human readable):

```bash
docuvia query "authentication middleware" --format=human
```

Find context packaged for prompt injection:

```bash
docuvia query "verifyToken" --format=prompt
```

Emit the structured result for a script/agent (no banner, no spinner — parseable stdout):

```bash
docuvia query "verifyToken" --format=json
```

Interactive mode:

```bash
docuvia query --interactive
```

# `docuvia status`

Show local knowledge graph database row counts and high-level statistics of the local SQLite index.

A warning on standard error names the data of a newer snapshot that this version skips. Update Docuvia to use it.

## Usage

```bash
docuvia status
```

## Options

- `--ignore-uncommitted`: Do not count uncommitted files. By default an "Uncommitted Files" row appears when the working tree differs from `HEAD`, because the graph may not include those changes.

A "Calls Not Checked Again" row appears after a change that was too large to check all TypeScript and JavaScript calls again (more than 128 files). Some calls may be missing; `docuvia analyze --force` checks them all.

## Under the Hood

When you run `docuvia status`:

1. **Database Query**: It counts the L2 nodes (Implementation) and L3 nodes (Domain Concepts) currently stored in `local.db`, plus the workspace-wide Tier B coverage (`processed / total` files).
2. **Graph Freshness**: `fresh` when the graph describes `HEAD`, `stale` when it describes another commit or is empty although the repository has source files, `unknown` without Git or before the first analysis.
3. **UI Formatting**: The data is formatted into a clean CLI table using the interactive wizard shell.
4. **Command Logging**: A structured JSONL log is written to `.docuvia/logs/status.log`.

## Examples

Check the current graph stats:

```bash
docuvia status
```

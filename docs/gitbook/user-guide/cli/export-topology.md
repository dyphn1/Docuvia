# `docuvia export-topology`

The `export-topology` command generates static topological representations of the SQLite knowledge graph. It generates a detailed JSON representation and an offline interactive HTML/JS topology map.

## Usage

```bash
docuvia export-topology [flags]
```

## Options

_(This command does not accept positional arguments.)_

### Flags

- `--out=<path>`: Override the output directory path. Defaults to `<workspaceRoot>/.docuvia/`. It has to be inside the repository, also after following links.
- `--json-only`: Writes only the `topology.json` file and skips the HTML topology viewer generation.
- `--collapse=<auto|file|symbol>`: How much detail to show. `auto` (default) groups by file when the graph is large, `file` always does, and `symbol` shows every function and class.

On Windows, the drive letter can be uppercase or lowercase. The HTML viewer lists up to 25 neighbours per node and 20 search results. When it leaves entries out, it shows how many more there are.

## Under the Hood

When you run `docuvia export-topology`:

1. **Read-Side Query**: The system queries the `IGraphNodesRepo` to fetch `getAllNodes` and `getAllLinks`.
2. **Cross-Project Linking**: It reads global L1 tags to map boundaries.
3. **Artifact Generation**: It outputs `topology.json` and optionally `topology.html` to the designated output folder (typically `.docuvia/`). The HTML file contains an offline interactive map, drawn without any external library, which can be opened in any web browser to explore the architectural graph.
4. **Command Logging**: A structured JSONL log is written to `.docuvia/logs/export-topology.log`.

## Examples

Export the topology map to default `.docuvia/` folder:

```bash
docuvia export-topology
```

Export only JSON representation to a custom directory:

```bash
docuvia export-topology --out=./exports --json-only
```

Export one node per file:

```bash
docuvia export-topology --collapse=file
```

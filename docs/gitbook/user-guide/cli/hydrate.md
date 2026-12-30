# `docuvia hydrate`

Rebuilds the local SQLite database (`local.db`) from the git knowledge branch (`docuvia-knowledge`).

Docuvia reads version 1 call resolutions and translates corrections when the two target keys match on a proven call. The next save writes version 2 with `corrected`. If the resolution section is newer than your Docuvia, the graph and call sites still load. A newer snapshot format skips all versioned sections. The warning tells you what was skipped and asks you to update.

## Usage

```bash
docuvia hydrate [flags]
```

## Options

- `--force`, `-f`: Load the snapshot even when it is refused: because it does not build on the local graph (it is of an older commit or of another line of work), because it is drastically smaller, or because a write from this workspace is not confirmed yet. The local graph is replaced.

## Under the Hood

This command ensures that the SQLite database accurately reflects the state stored in the Git branch. It reads the commits from `docuvia-knowledge`, parsing the stored JSON graph structures, and reconstructs the relationships and nodes inside the local SQLite database.

## Examples

Hydrate the local database from the knowledge branch:

```bash
docuvia hydrate
```

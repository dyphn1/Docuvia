# `docuvia snapshot`

Pack the local knowledge graph onto the hidden git knowledge branch (`docuvia-knowledge`) for versioning and distribution.

A save writes the current format. If the branch already has a newer format or section, Docuvia keeps that graph and saves any new decisions. Update Docuvia before sharing a new graph. Releases published before this change can still replace the graph without warning.

When Markdown paths under `knowledge/` clash after case folding or shortening a name to 100 characters, each distinct name gets a stable suffix. Decision cards use the resulting paths.

## Usage

```bash
docuvia snapshot
```

## Options

_(This command does not accept any options, arguments, or flags.)_

## Under the Hood

Nothing is written when the graph is empty, or when the branch already holds the graph of the current commit and the language server analysis has run for that commit. Without that analysis, every run adds a commit, even when its content is the same.

When you run `docuvia snapshot`:

1. **Serialization**: The current state of `local.db` is read and serialized into `JSONL` (JSON Lines) and granular Markdown files.
2. **Wholesale Export**: Using the system `git` CLI, Docuvia streams the files to the `docuvia-knowledge` orphan git branch.
3. **Continuous Merge Strategy**: Unlike a destructive wipe, the branch utilizes a `merge` strategy, continuously stacking updates. If merge conflicts arise (e.g., from team members pushing concurrent knowledge updates), it automatically resolves them favoring the latest state.
4. **Commit Reverse Lookup**: The first 7 characters of your source code's commit hash are appended to the knowledge branch's commit message. This allows near-instant reverse lookup of architectural impact using `git log --grep="<7-char-hash>"`.
5. **Command Logging**: A structured JSONL log is written to `.docuvia/logs/snapshot.log`.

_(Note: the `post-commit` hook runs `docuvia analyze`, not this command. The `pre-push` hook runs it only after `docuvia hooks enable tier-b-c-prepush`; that is off by default.)_

## Examples

Save the graph now:

```bash
docuvia snapshot
```

# `docuvia review`

The `review` command reads a Git diff and tells the reviewer what they have to decide, what the change can affect, and what was not verified.

The terminal prints the decisions first, then one impact summary with the reason for the risk level, then any gaps. One confirmed dependent can give a change a MEDIUM rating. Changing more than 10 files also gives it at least MEDIUM.

## What it asks you to decide

| Kind               | Reported when                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime versions   | A published npm package's `engines` range, the `go` line of a `go.mod`, or the `rust-version` or `edition` of a `Cargo.toml` changes. README lines that still promise the old version are listed. |
| Dependencies       | A published npm package, a Go module or a Rust crate adds a dependency, or moves one to a version that may break it.                                                                              |
| Commands and flags | A documented flag, a documented command, or an executable of a shipped npm CLI is gone. Other languages are not checked.                                                                          |
| Migrations         | A database migration is added, edited or removed. Statements that delete or rewrite data are quoted.                                                                                              |
| Permissions        | The `permissions` of a whole GitHub Actions workflow change.                                                                                                                                      |

Every item quotes its file and line. Private npm packages, development dependencies and comment-only edits are ignored.

What counts as breaking follows each ecosystem: npm and Cargo treat a new `0.x` minor version as breaking; Go promises nothing below v1, so those moves are listed under "Not verified".

## What it says it did not check

If one way to write a documented flag is gone from the source, such as `--out=` or its short form `-o`, but its name remains, the brief asks you to check whether the parser still accepts it.

The brief ends with the gaps that apply to this change, for example manifests it cannot read (`pyproject.toml`, `pom.xml` and others), flags in Go or Rust code, `replace` lines in `go.mod`, Cargo features, and submodules that could not be read. The brief compares simple workflow-level GitHub Actions permission lists. It leaves job overrides, other security rules and changed defaults unchecked.

> **Note:** This command performs file-level change detection and risk scoring. It is completely unrelated to the deferred "Parallel Swarm Review" concept.

## Usage

```bash
docuvia review [baseRef] [--head <ref>] [--intent=<file>]
```

## Options

### Arguments

- `[baseRef]`: Specify the base git ref to compare against. Without it, the working tree is compared with `HEAD`, so only uncommitted changes are reviewed.
- `--head <ref>`: Opt into committed-range mode. `<ref>` must resolve to the checked-out `HEAD`.
  The command then reviews exactly the committed range `merge-base(baseRef, HEAD)..HEAD`;
  working-tree and untracked-file changes are excluded. Use this mode for CI or Pull Request
  review.

### Flags

- `--format=<human|json|markdown|html>`: Specify the output format. `human` (default) renders the decisions, the risk level and the analysis summary; `markdown` prints a Pull Request comment with an impact map; `html` prints one page to open in a browser; `json` emits the structured result verbatim (`brief`, `baseRef`, `filesChanged`, `affectedNodes`, `riskLevel`, `unconfirmedCount`, `analysis`) as pure JSON on stdout with the banner/spinner suppressed. An unknown value fails fast with a list of the available formats.
- `--intent=<file>`: A text file with the issue or plan the change answers, written before the work. Each decision then says which of its names (a dependency, a flag, a runtime, "migration") the text does not mention, and the checklist of the text is copied for you to confirm. Only words are compared: the command neither guesses what the author meant nor claims that a point is met. A pull request description is less useful here, because it is written after the change.

  ```bash
  gh issue view 123 --json title,body --jq '.title, .body' > request.md
  docuvia review main --intent=request.md
  ```

Without `--head`, review keeps its local working-tree semantics: it compares the supplied
`baseRef` directly against the current working tree, so uncommitted tracked edits are included.
This is useful as a pre-commit safety check. For a stable CI/PR review, use `--head HEAD` (or a
ref that resolves to the checked-out `HEAD`) so hook installation and other workspace mutations
cannot affect the file list.

## Under the Hood

When you run `docuvia review`:

1. **Git Diff**: Without `--head`, the command calculates changed files from `[baseRef]` to the
   working tree. With `--head`, `<ref>` must resolve to the checked-out `HEAD`; the command then
   resolves `merge-base([baseRef], HEAD)` and calculates the strict two-ref diff from that merge
   base to `HEAD`.
2. **Blast Radius Overlay**: For each changed file, it queries the SQLite `node_links` table to find incoming edges (dependents).
3. **Risk Scoring**: It flags changes as `LOW`, `MEDIUM`, `HIGH`, or `CRITICAL` depending on how many confirmed dependents the changed files have, scaled to the size of the graph. A change of very many files is at least `MEDIUM`. `UNKNOWN` replaces `LOW` when existing Go or Rust files that changed have no confirmed dependents, or a submodule could not be read. Dependents that are only guesses are listed and counted in `unconfirmedCount`; they never raise the risk.
4. **Decision Brief**: It compares both sides of the changed manifests, migrations and CLI sources, and states which commit the graph was built from when that differs from the reviewed one.
5. **Command Logging**: A structured JSONL log is written to `.docuvia/logs/review.log`.

## Examples

Review the current branch against `main`:

```bash
docuvia review main
```

Review the committed Pull Request range in CI:

```bash
docuvia review origin/main --head HEAD --format=json
```

## Recorded decisions

When source files changed and nobody has recorded a decision about one of them since the base, the text output ends the brief with one line that says how to record one. It is a reminder: many changes have no decision behind them, and the exit code does not depend on it. `--format=json` has it as `isWithoutDecision`.

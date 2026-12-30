# `docuvia hooks`

`hooks` manages Docuvia's toggleable automation behaviors after `init`/`uninstall` have already run. `init`/`uninstall` own "install/remove everything for platform X"; `hooks` owns fine-grained enablement on top of that — disabling a hook here never removes the files `init` wrote, it only gates whether the automatic trigger those files (or the git hooks) contain actually fires.

## Usage

```bash
docuvia hooks <subcommand> [hookName]
```

## Options

### Subcommands

- `list`: Print every hook name and its current enabled/disabled status. Ignores `[hookName]`.
- `enable <hookName>`: Turn a hook on, then print a confirming status table of every hook (the same
  output `list` produces) — so the toggle's effect is visible in the same invocation.
- `disable <hookName>`: Turn a hook off, then print the same confirming status table as `enable`.
- `check <hookName>`: Exit `0` if the hook is enabled, `1` if it's disabled or `<hookName>` isn't a valid name. No stdout on the happy path — this is primarily for **internal/scripted use** (the `tier-b-c-prepush` pre-push hook's `&&` chain shells out to it, and the post-commit flush step performs the equivalent check internally), not typical interactive use. A human checking hook status wants `list`, not `check`. After a read failure the hook's default applies.

### Flags

_(This command does not accept any flags.)_

## Hook names

The Git hooks run where `docuvia init` has run, in any worktree of the repository. They check for the local `docuvia-knowledge` branch.

Git runs `post-commit` after a commit and `post-merge` after a successful merge, including a fast-forward pull. Both run `docuvia analyze` in the background. Only `post-commit` writes staged decisions, so a pull cannot attach your pending decision to someone else's commit. For `git checkout` and `git reset`, run `docuvia analyze` yourself.

The Git hooks and `context-injection` look for `docuvia` in the project (`node_modules/.bin`), then on the `PATH`, then through `npx --no-install`.

- **`context-injection`**: A Claude Code `PreToolUse` script (`docuvia-hook.js`, written by `init`). When the agent searches for one name (`Grep`, `grep`/`rg` in `Bash` or `PowerShell`, or `Select-String` in `PowerShell`) or reads a project file, it adds what the graph records about it: decisions and dependents. For `Grep` with a path, and `grep` or `rg` in `Bash` with one file or folder, it looks up the name there. It skips inverted matches and commands that only filter piped output. A recursive search still counts, as do `xargs grep` and `Get-ChildItem | Select-String`. Wider patterns and names the graph does not know add nothing. It never blocks the tool, stops after 4 seconds, and adds at most 4,000 characters. An agent gets the same content once per session, and again after an hour. Run `docuvia init` again to update an older installation. Whether it works in Cursor has not been confirmed.
- **`commit-l3-write`**: The post-commit hook step (`docuvia analyze --flush-staged-l3`) that drains any decisions staged via `docuvia analyze <file> --agent-authored --stage` into `l3_nodes`, tagged with the commit that triggered the flush. See [`docuvia analyze`](analyze.md) (Mode D) for the staging/flush mechanics this hook automates.
- **`tier-b-c-prepush`**: The pre-push hook's existing Tier B/C batch (`analyze --escalate-to-lsp --fallback-ast && snapshot && sync-knowledge`). Disabling it makes `docuvia hooks check tier-b-c-prepush` exit `1`, which short-circuits that `&&` chain before any of those commands run — the push itself is never blocked either way, since the hook's own trailing `exit 0` is unaffected by the toggle. When it is enabled but `docuvia` is not found or does not start, the hook prints one line about it.

`context-injection` and `commit-l3-write` are **on by default**. `tier-b-c-prepush` is **off by default**, because it pushes the `docuvia-knowledge` branch (file paths, code structure and recorded decisions) to your remote. Turn it on to share the graph with your team: `docuvia hooks enable tier-b-c-prepush`. The toggle only ever gates the _automatic_ trigger, never the underlying CLI capability: with `tier-b-c-prepush` disabled, you can still run `docuvia analyze --escalate-to-lsp` by hand at any time.

## Config file

Hook state lives in a flat JSON file, `.docuvia/hooks-config.json` (e.g. `{ "context-injection": true, "commit-l3-write": true, "tier-b-c-prepush": false }`) — not in `local.db`. `enable`/`disable` read-modify-write the whole file and create `.docuvia/` first if it doesn't exist yet (so `hooks enable` works even before `docuvia init` has run). A missing file is treated as "never configured" and reports the defaults; an unparseable or wrong-shape file logs a warning and falls back to the same defaults rather than crashing or overwriting something it can't trust. A valid file that's missing one of the three keys (e.g. written by an older Docuvia version) has the gap filled in from the defaults, so a hook added in a later release reports correctly without requiring a config migration.

## Examples

List every hook and its current status:

```bash
docuvia hooks list
```

Turn off the post-commit step that writes staged agent-authored decisions:

```bash
docuvia hooks disable commit-l3-write
```

Re-enable it later:

```bash
docuvia hooks enable commit-l3-write
```

Check a hook's status from a script (exit code only, no output):

```bash
docuvia hooks check tier-b-c-prepush && echo "enabled"
```

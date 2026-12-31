# `docuvia uninstall`

Securely reverses `init` hooks and removes Docuvia artifacts, leaving the repository pristine.

## Usage

```bash
docuvia uninstall [flags]
```

## Options

_(This command does not accept positional arguments.)_

### Flags

- `--platform=<slug1,slug2,...>`: Remove only the integrations of the named platforms. The graph, the recorded decisions, the Git hooks and every other platform stay as they are. Available slugs: `cursor`, `claude`, `copilot`, `codex`, `continue`, `hermes`. Without this flag, every platform, the graph and the Git hooks are removed, except what a `--keep-…` flag or your answer to `--interactive` keeps. The skill files need `--skills`.
- `--keep-decisions`: Remove everything except the recorded decisions. They are saved to the hidden `docuvia-knowledge` branch first, and a later `docuvia init` brings them back. If they cannot be saved, nothing is removed. Decisions that still wait for a commit (`analyze --stage`) stay in `.docuvia/pending-l3-decisions.json`.
- `--keep-db`: Reverse the agent integrations but leave `.docuvia/` (including `local.db`) and the hidden `docuvia-knowledge` git branch in place. By default `uninstall` drops all three — the local database (sharing logic with `docuvia clean`), the rest of the `.docuvia/` directory (logs, lockfiles, `export-topology` artifacts — `clean` deliberately leaves these behind, see [`docuvia clean`](clean.md)), and the orphan `docuvia-knowledge` branch itself.
- `--skills`: Also remove the skill files that `docuvia init --skills` installed. This deletes **every** folder in `.claude/skills/` whose name starts with `docuvia-`, with all files in it, including a skill of your own with such a name.
- `--interactive`, `-i`: Choose the integrations from a list, on a terminal outside CI and without `--platform`. When there is no such terminal, the command stops with exit code 1 and deletes nothing. When all of them are chosen, you are asked what should stay: nothing, the decisions, or the whole graph; a `--keep-…` flag answers that question already. If you leave some out, only the chosen ones are removed.

## Under the Hood

This command gracefully undoes the integration steps performed by `docuvia init` and leaves your own text in shared files alone. Without `--platform` it deletes the local graph, unless `--keep-db` or your answer to `--interactive` keeps it. When something cannot be removed, for example a Git hook that you edited, the command names it and ends with exit code 1. For Continue it deletes `.continue/rules/docuvia.md` as a whole, with any edits you made there.

### Features

- **Global Config Reminder**: Never reads or writes the machine-global `claude_desktop_config.json` — `init` no longer writes an entry there either ([IFCE-002](../../adr/interface/IFCE-002-strict-repo-scoped-boundaries.md)). Instead, `uninstall` prints an informational reminder pointing at the resolved global config path and instructing the user to remove the Docuvia MCP entry manually if one is present, matching `init`'s print-only behavior.
- **Lossless Markdown Removal**: Safely slices out `<!-- docuvia:start -->` and `<!-- docuvia:end -->` blocks in `.cursorrules`, `CLAUDE.md`, `.github/copilot-instructions.md`, `AGENTS.md`, `.hermes.md`, etc., while creating `.bak` backup files to prevent accidental loss of user edits within those blocks. A file that has nothing else left is deleted, without a backup when the block was never edited. Docuvia never rewrites a shared file outside its own marker block, and never deletes a folder it doesn't exclusively own (see [PLAT-008](../../adr/platform/PLAT-008-retire-generic-markdown-for-named-platforms.md)) — the one exception is `.continue/rules/docuvia.md`, a file Docuvia alone creates, which is unlinked outright.
- **Legacy Cleanup**: Always attempts to strip leftover Docuvia blocks from `.windsurfrules` and `llms.txt` too, even though `init` no longer writes them — best-effort, so repos set up under a pre-PLAT-008 Docuvia version can still fully clean up with a plain `docuvia uninstall`.
- **Full Cleanup**: Deletes Docuvia-specific `.claude/hooks`, removes the three Git hooks `init` installed (post-commit, post-merge and pre-push — see `doctor`'s "hook present but docuvia not resolvable" check for why leaving them behind is a real footgun), and — unless `--keep-db` is given — drops the `local.db` database (sharing logic with the `clean` command), force-deletes the hidden `docuvia-knowledge` orphan branch, and removes everything else Docuvia wrote to `.docuvia/`. Files that you put there stay, and are listed. Your own lines in the Git hooks stay in place. The report lists each hook separately.

## Examples

Remove everything `init` installed, including the local database:

```bash
docuvia uninstall
```

Only remove the Cursor integration:

```bash
docuvia uninstall --platform=cursor
```

Remove Docuvia, but keep the decisions for later:

```bash
docuvia uninstall --keep-decisions
```

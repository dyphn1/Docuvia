# `docuvia init`

Initialize a Docuvia workspace in the current directory. Sets up the local SQLite database, configures prompt templates, and prepares the repository for AST analysis.

If the knowledge branch has a newer snapshot, Docuvia warns you. It keeps that graph when saving decisions. Update Docuvia to use the newer data.

## Usage

```bash
docuvia init [flags]
```

## Options

_(This command does not accept positional arguments.)_

### Flags

- `--platform=<slug1,slug2,...>`: Non-interactively pick which AI agent integrations to install. Available slugs: `cursor`, `claude`, `copilot`, `codex`, `continue`, `hermes`.
- `--skills`: Also install the four Docuvia skills for Claude Code into `.claude/skills/`. When that fails, the rest is still set up and the command ends with exit code 1.
- `--interactive`, `-i`: Opt-in to interactive prompts (wizard menu, confirmations). Required to see the platform selection checkboxes. If both `--platform` and `--interactive` are absent, Docuvia will default to installing every available platform non-interactively. When there is no terminal to ask on, or in CI, `init -i` says so, writes nothing and ends with exit code 1.

## Under the Hood

When you run `docuvia init`:

1. **Opt-in Interactivity**: Follows the `IFCE-004` design — does not automatically prompt based on raw TTY detection. Interactive confirmation and checkboxes only trigger when `--interactive` or `-i` is explicitly passed. When run headless or without `--interactive`, it installs all available platforms (or the specific ones passed to `--platform`) non-interactively.
2. **Workspace Scaffold**: Creates the `.docuvia/` directory and initializes `local.db`.
3. **Idempotent Re-run Check**: If the workspace already has a populated graph (a project row plus at least one indexed node), the **AST Indexing step below is skipped entirely** — no discovery, parsing, or knowledge-branch pack — and `local.db`/the knowledge branch are left untouched. `init` then proceeds straight to Agent Integrations, which is what makes a repeat `docuvia init --platform=X` a light "add one more platform" operation instead of a full re-ingest. This applies to every re-run, not just `--platform=`-scoped ones. To force a real refresh of the graph itself, use [`docuvia analyze`](analyze.md) (incremental) or `docuvia clean` + `docuvia init` (full re-init). An `init` that was interrupted starts over when you run it again.
   `init` installs `post-commit`, `post-merge` and `pre-push`. Run it again to add missing hooks or upgrade older ones. A hook that the project already has keeps its lines, its exit code and its right to stop a push: Docuvia adds its lines at the top, and on a push they run only after the project's checks passed. A hook that is not a shell script stays as it is, and `init` says so. Git shares the default hooks across worktrees. If the hook files live in the checkout, `init` lists any untracked files. Commit them to share the hooks with other worktrees and clones. If somebody works on Windows, also add `.husky/* text eol=lf` (with your folder) to `.gitattributes`: Git may otherwise check them out with Windows line endings, which `sh` cannot run. With Husky, run the project's install step in each checkout to create `.husky/_`. The hooks run where `docuvia init` has run, in any worktree of the repository. They check for the local `docuvia-knowledge` branch, so a fresh clone needs its own `init`.

   Decisions written with `analyze` are on the `docuvia-knowledge` branch, so `init` brings them back even after `.docuvia/` was deleted; decisions that only wait for a commit (`--stage`) are not.
   Only what is committed goes into the graph. `init` says so when there are uncommitted source files.

4. **AST Indexing**: Parses the repository and populates the local knowledge graph, reporting any files that failed to parse. Every parsed file is also queued for Tier B (see [`analyze`'s Mode C](analyze.md)), so a later `analyze --escalate-to-lsp` run resolves LSP-precision cross-file edges for this initial parse without needing a follow-up commit first — `init` stays behaviorally identical to `analyze`'s own empty-graph full-ingestion path here.
   For a large project, non-interactive `init` can restart with Node’s default heap limit after counting the files and before parsing them. You may see the initialization message twice. A heap limit you set yourself takes precedence.
5. **Agent Integrations**: Installs hooks/rules/MCP config for the selected platforms (`--platform=`, or the checkbox/all-platforms default described above). Each platform owns exactly one target — `cursor`/`claude` write a repo-scoped hooks dir plus MCP config, `copilot` writes `.github/copilot-instructions.md`, `codex` writes `AGENTS.md`, `continue` writes the dedicated `.continue/rules/docuvia.md`, `hermes` writes `.hermes.md` — see [PLAT-008](../../adr/platform/PLAT-008-retire-generic-markdown-for-named-platforms.md) for why the old single "Markdown Agents" bucket was split up. Everything written is repo-scoped ([IFCE-002](../../adr/interface/IFCE-002-strict-repo-scoped-boundaries.md) — no machine-global side effects). For Claude Desktop specifically, `init` prints the `mcpServers` JSON snippet and the machine-global config path instead of writing to it — copy-paste it yourself if you use Claude Desktop.
6. **Sharing**: The graph stays on your machine. `init` prints how to share it on every `git push` (`docuvia hooks enable tier-b-c-prepush`), which sends the `docuvia-knowledge` branch to your remote.
7. **Command Logging**: A structured JSONL log is written to `.docuvia/logs/init.log`.

## Examples

Interactive initialization (safest, prompt for platform selection):

```bash
docuvia init --interactive
```

Headless initialization, installing all platform integrations non-interactively:

```bash
docuvia init
```

Headless initialization, only installing Claude integrations:

```bash
docuvia init --platform=claude
```

Only installing Codex and Continue integrations:

```bash
docuvia init --platform=codex,continue
```

## Submodules

Run Docuvia in the superproject. One graph covers it and every checked-out submodule, nested ones included, with paths relative to the superproject. `init`, `status` and `impact` name submodules that are not checked out.

A commit inside a submodule reaches this graph when the superproject commits the new pointer. Until then, `status`, `impact` and `review` report the changed files as uncommitted. Running `init` inside a submodule creates a separate graph for that submodule only.

# `docuvia doctor`

Diagnose Git sync issues, remote reachability, and SQLite health to provide a transparent system status.

A newer snapshot produces a warning on standard error. Update Docuvia to use the newer data. The warning alone does not fail a check.

## Usage

```bash
docuvia doctor [flags]
```

## Options

_(This command does not accept positional arguments.)_

### Flags

- `--skip-db`: Skip the SQLite integrity check.
- `--skip-git`: Skip the Git remote reachability check, the git-hook health check and the document check (all need `IGitProvider`). The Tier B commit-cap check is gated by `--skip-db` instead — it reads a store-persisted counter, not git. The post-commit ingestion check (health check 9 below) needs both the db and git, so it is skipped by either flag.
- `--skip-hooks`: Skip the Claude/Cursor integration hook presence check.
- `--skip-logs`: Skip the `.docuvia/logs/*.log` analysis.
- `--skip-lsp`: Skip the search for language servers.
- `--skip-llm`: Skip the connection to the LLM.
- `--fix`: Repair the post-commit, post-merge and pre-push hooks. It replaces the text of an older Docuvia version, removes a doubled block, and makes a hook executable again (not on Windows, which has no such permission). This is the **only** `doctor` flag that changes files, and it changes nothing else.
- `--conflicts=<file>`: Print a page for settling contradictions instead of running the checks. See below.

## Settling contradictions between documents

Whether two statements contradict each other takes understanding, so an agent looks for them and a person decides. Docuvia sits in between: it checks that every quote really stands in its file, corrects its line number, leaves out what it cannot find, and puts both statements side by side. It does not judge whether they contradict each other.

1. Ask your agent, for example: "Find statements in our entry documents and agent instructions that contradict each other or the code. Follow the JSON format of `docuvia doctor --conflicts`, copy every quote word for word from one line, and save it as `conflicts.json`."

   ```json
   {
     "conflicts": [
       {
         "topic": "Which Node version is needed?",
         "kind": "code",
         "a": { "file": "README.md", "line": 12, "text": "Node.js 20 LTS+" },
         "b": {
           "file": "package.json",
           "line": 8,
           "text": "\"node\": \">=22\""
         },
         "note": "Node 20 cannot satisfy >=22."
       }
     ]
   }
   ```

   `kind` is `code` when a file in the repository settles the question, and `person` when only a person can. `note` is optional.

2. Create the page and open it in a browser. It works offline and sends nothing:

   ```bash
   docuvia doctor --conflicts=conflicts.json > conflicts.html
   ```

3. Choose the right statement for each, then hand the text at the bottom of the page to your agent.

## Under the Hood

Provides an isolated, fast health check for the environment to determine why network or storage operations might be failing.

### Health Checks

1. **SQLite Integrity (Storage)**: Runs `PRAGMA integrity_check` against `.docuvia/local.db`.
2. **Git Network Status (Network)**: Performs a remote reachability test with a strict **5000ms timeout** to prevent `git` from hanging indefinitely on bad connections or SSH prompts. Without a remote named `origin` it is `PASS`: there is nothing to reach.
3. **Integration Hooks (`agent_hooks_claude`/`agent_hooks_cursor`)**: Verifies that the Claude/Cursor hook files installed by `docuvia init` are present, one diagnostic per platform. Always `PASS` either way — not selecting a platform at `init` is a legitimate state, not a defect.
4. **Log Analysis (Logs)**: Parses `.docuvia/logs/*.log` files to surface any critical errors directly.
5. **Tier B Commit-Cap (`tier_b_commit_cap`)**: Passively reports whether the Tier B commit-cap has been exceeded since the last LSP-escalation batch — always reports `PASS` (a normal, expected state either way; not itself a defect) with an informative message, backing up the same nudge `analyze` prints at commit time. Silently skipped if no local database exists yet (already covered by the SQLite Integrity check's own failure).
6. **Commit and merge hooks (`git_hook`)**: If `post-commit` is installed, this check also expects `post-merge`. Run `docuvia doctor --fix` or repeat `docuvia init` to add it. If another worktree has the hook but this one lacks it, or the Husky shim is missing, commits here leave the graph stale. Commit the hook files. If the project uses husky, also run its install step (for example `npm install`) in this worktree.

   Detects a hook file with more than one Docuvia block, of the same or of different versions (all of them would run on every commit — `FAIL`, fix with `--fix`), a hook with Windows line endings, which `sh` cannot run (`FAIL`, fix with `--fix`), a hook that's still only the legacy block (`FAIL`, fix with `--fix` or by re-running `docuvia init`), or a healthy-shaped hook where `docuvia` is found neither in the project, nor on the `PATH`, nor through `npx --no-install` (`FAIL` — the hook would silently no-op on every commit). No hook installed at all is `PASS` (absence isn't the defect this check targets).

7. **Tier C LLM Reachability (`llm_reachability`)**: A lightweight reachability probe against the LLM service configured via `AI_DOCUVIA_INTEGRATIONS_OPENAI_BASE_URL`. Without the URL or without a model (`AI_DOCUVIA_MODEL` or `AI_DOCUVIA_FAST_MODEL`) it is not configured, which is `PASS` (Tier C is inactive by choice); configured but unreachable is `FAIL`, bounded by a short (~4s) timeout, not the 30s chat-completion timeout.
8. **LSP Binary Presence (`lsp_binary_<language>`)**: Reports whether each queued language's LSP resolves, independent of whether a Tier B batch has ever run — reuses the exact same pre-flight gate `analyze --escalate-to-lsp` itself uses, scoped to only the language(s) actually present in the Tier B queue (so an unrelated language's missing binary never fails doctor for a project that doesn't use it). `PASS` with "Not enabled" while nobody has used that step in this repository. After that, `FAIL` when unavailable — an unready LSP environment wastes a full `analyze --escalate-to-lsp` batch's wall-clock time and produces misleadingly incomplete results, so this is a real defect, not merely informative.
9. **Post-Commit Ingestion Health (`post_commit_ingestion`)**: Detects a dead post-commit hook pipeline that the hook-file check above structurally can't — a hook file can be perfectly installed and still never run, because its backgrounded `&` process can die with the hook's shell (or `npx --no-install` can fail before any JSONL is written), silently leaving `lastIngestedSourceSha` behind `HEAD` forever. Compares `lastIngestedSourceSha` against `HEAD`: `PASS` when they match (graph fully up to date); `PASS` with a note when behind `HEAD` but `analyze.log` has an entry from the last 10 minutes, also of a run that only started or that failed (likely still in flight from the post-commit hook); `FAIL` when behind `HEAD` with no recent `analyze.log` activity — the exact symptom of issue #58 — suggesting a manual `docuvia analyze` and a look at `.docuvia/logs/post-commit-hook.log` or `.docuvia/logs/post-merge-hook.log`. Every message also carries the current Tier C queue size, so a permanently-empty queue is visible rather than silent. Silently skipped when no db / unborn `HEAD` (already covered by other checks).
10. **Documents (`document_references`)**: Lists files, folders and `npm run` scripts that Markdown documents name but the repository does not have, with the line. Changelogs, ADRs and folders named `archive` or `results` are left out because they record the past; so are test data, code blocks, placeholders, build output, anything listed in `.gitignore`, folders that start with a dot, and sentences about files that are to be created or that were removed. Several missing files of one folder are listed as one entry. With more than 10 entries, the whole list is written to `.docuvia/logs/document-references.txt`. A finding is shown as `FAIL` but does not change the exit code. Skipped by `--skip-git`.

The other checks:

| Check                                              | Fails when                                                                                   |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `db_runner`, `git_runner`                          | the part of Docuvia that reads the database or calls Git is missing                          |
| `db_found`                                         | there is no `.docuvia/local.db`                                                              |
| `graph_empty`                                      | the database exists but has no code in it                                                    |
| `sqlite_wal_bloat`                                 | the write-ahead log of the database has grown too large                                      |
| `pre_push_hook`                                    | the pre-push hook is outdated, not executable, or cannot find `docuvia`                      |
| `tier_b_coverage`                                  | FAILs when language server analysis ran and covered less than 50% of the files               |
| `tier_c_queue`                                     | an LLM is configured, items wait, and the last run finished none of them                     |
| `l2_semantic_coverage`                             | an LLM is configured, but too few symbols have a description                                 |
| `staged_l3_decisions`                              | decisions wait in the staging file and nothing will write them                               |
| `detached_decisions`                               | decisions lost the link to their file; also lists, without failing, those whose file is gone |
| `worktree_divergence`                              | another worktree has its own `.docuvia/local.db`                                             |
| `canary_self_test`                                 | names that are in the graph cannot be found by searching for them                            |
| `call_graph_resolution`, `agent_authored_adoption` | never; they say how many calls were matched, and how many decisions agents recorded          |

## Examples

Run every check:

```bash
docuvia doctor
```

Skip the network check when working offline:

```bash
docuvia doctor --skip-git
```

Repair the Git hooks (changes nothing else):

```bash
docuvia doctor --fix
```

# `docuvia analyze`

`analyze` is Docuvia's ingestion command — it keeps the local knowledge graph (`local.db`) up to date with your source code. It has five modes, dispatched in this order: `--flush-staged-l3` wins outright over everything else; otherwise a path argument given with `--agent-authored` switches to a pure data write (no LLM call); otherwise a plain path argument runs focused LLM decision extraction; otherwise `--escalate-to-lsp` runs the Tier B batch; with none of those, it runs auto mode — see [Tiered Background Knowledge Evolution](../../adr/platform/PLAT-007-tiered-background-knowledge-evolution.md) (PLAT-007) for the full Tier A/B/C contract:

Git hooks capture compatibility warnings in their log. Update Docuvia if the log reports a newer snapshot.

## Usage

```bash
docuvia analyze [path] [flags]
```

## Options

### Arguments

- `[path]`: A specific file or directory to run focused LLM decision extraction against — or, combined with `--agent-authored`, the target to write agent-supplied decisions against. Omit it to run auto mode — this is the mode the post-commit hook and most manual invocations use. Takes priority over `--escalate-to-lsp` if both are somehow given; `--flush-staged-l3` takes priority over `[path]` in turn (any path given alongside it is ignored).

### Flags

- `--escalate-to-lsp`: Runs the Tier B batch — LSP-precision cross-file `calls` edges over the files Tier A queued since the last batch (see Mode C below). This is the flag IMPT-002 names as "the core quality engine"; it is now implemented for real (spawn-per-batch `typescript-language-server`), not a no-op.
- `--fallback-ast`: Only relevant with `--escalate-to-lsp`. Skips the environment-readiness gate entirely and proceeds straight to the batch (which degrades honestly if the LSP truly isn't available). On an interactive terminal this skips the "LSP prerequisites aren't ready — continue with AST-only precision?" prompt; non-interactively it skips the hard failure the gate would otherwise raise. The pre-push hook always passes this flag so a push is never blocked by an unready LSP environment.
- `--full`: Queues every tracked file for `--escalate-to-lsp`. Large projects can take a long time.
- `--format=json`: Prints the Tier B result as JSON.
- `--lsp-timeout=<ms>`: How long to wait for a language server; `0` waits without limit. Takes precedence over `DOCUVIA_LSP_TIMEOUT_MS`.
- `--lsp-processes=<number>`: How many language servers to run at once. Each one takes memory; by default the number depends on the cores and the memory. Takes precedence over `DOCUVIA_LSP_MAX_PROCESSES`.
- `--force`, `-f`: Force re-running full AST ingestion even if HEAD matches the last-ingested source commit (bypassing the fast-path no-op check).
- `--interactive`, `-i`: Opt-in to interactive prompts/confirmation dialogs. Without this flag, commands will fail-fast or degrade non-interactively.
- `--agent-authored`: Requires `[path]`. Skips the LLM-config requirement and the LLM call entirely — persists a decisions payload you already have verbatim, with `source='agent-authored'` in `l3_nodes` instead of the default `source='analyze'`. See Mode B below for the payload shape and input sources.
- `--decisions-file=<path>`: Reads the `--agent-authored` payload from a file instead of stdin. Ignored when `--agent-authored` is not also given.
- `--stage`: Only relevant with `--agent-authored`. Instead of writing straight to `l3_nodes`, appends the payload's decisions to a local staging file, `.docuvia/pending-l3-decisions.json`, for the post-commit hook to drain later (see Mode D below). Fast, local, no DB open, no LLM call. Ignored when `--agent-authored` is not also given.
- `--tier-c-all`: Only relevant with `--escalate-to-lsp`. Drains every queued Tier C item in one run, removing the wall-clock and item-count caps. Budget exhaustion and per-item poison-pill eviction (3 consecutive failures → removal) still apply. Useful for catching up when the Tier C queue is large; without this flag, each `analyze` run processes at most 20 items within a 12-second window.
- `--flush-staged-l3`: A fourth, mutually-exclusive mode with no `[path]` — see Mode D below. This is what the post-commit hook itself runs; you normally don't invoke it by hand.

> **Language scope:** LSP-precision cross-file edges cover TypeScript/JavaScript, Python, Go, Rust, C/C++, Java, C#, PHP and Ruby, each through its own language server, which has to be installed. The result lists skipped file types.

## Mode A — No path: auto mode (ingestion)

> **Breaking change from earlier builds:** no-arg `analyze` used to be a read-only
> project-type/tag scan that never touched the graph. It now performs real ingestion — the scan
> becomes a step of that, not the whole command.

Auto mode picks one of three outcomes, in this order:

1. **Fast-path no-op**: if `HEAD` already equals the source commit the graph was last ingested
   from, `analyze` exits immediately (sub-second) without touching the filesystem further. This is
   what makes it safe to run on every commit.
2. **Full ingestion**: if the graph has no project row or no L2 nodes yet (a fresh workspace, or
   one whose `local.db` was deleted), `analyze` first tries to load a snapshot from the
   knowledge branch and to parse only what changed since. When that is not possible, for example
   without a snapshot, with `--force`, or with one in an outdated format, it runs the same discovery -> config-scan ->
   AST-parse -> persist pipeline `docuvia init` uses. The project-type/tag scan's output is
   reported as part of this.
3. **Delta ingestion**: otherwise, `analyze` diffs the last-ingested source commit against `HEAD`,
   re-parses only the added/modified/renamed source files (filtered by the same ignore/oversize
   rules as full ingestion), and drops deleted files' nodes. A lightweight structural classifier
   flags files whose public surface (not just internal logic) changed — the accumulated list feeds
   the Tier B batch (Mode C below), which is the "quality backstop" for cross-file drift this
   file-local delta can't see.

Every run — no-op, full, or delta — writes a structured JSONL log to `.docuvia/logs/analyze.log`.

When the post-commit hook triggers auto mode (the default way it runs), the hook backgrounds it
with `nohup`, one step after the other, and redirects its stdout/stderr to `.docuvia/logs/post-commit-hook.log` (issue #58) —
the process survives the hook's shell exiting, and a `docuvia` that cannot be found or a startup crash
that happens before any JSONL can be written is visible in that file and via `docuvia doctor`'s
`post_commit_ingestion` check, instead of being silently swallowed.

## Mode B — Path given: focused LLM decision extraction

Passing a file or directory switches to a focused pass: Docuvia reads the target's source,
sends it to an LLM, and extracts concrete implementation decisions/rules/context as L3 nodes
attached to the graph (deduplicated by content hash). This requires
`AI_DOCUVIA_INTEGRATIONS_OPENAI_BASE_URL` and a model
(`AI_DOCUVIA_MODEL`/`AI_DOCUVIA_FAST_MODEL`) to be set — missing env vars are a hard failure. `AI_DOCUVIA_INTEGRATIONS_OPENAI_API_KEY` is sent as the key when it is set.

### Mode B variant — `--agent-authored`: write decisions you already have, no LLM call

Add `--agent-authored` and Docuvia skips the LLM entirely: instead of reading and summarizing the
target's source itself, it persists a decisions payload _you_ supply, verbatim, with
`source='agent-authored'` in `l3_nodes` (the plain Mode B path above still stamps the default
`source='analyze'`). This is the write surface an AI coding agent uses to record its own
already-produced rationale — no LLM call, no missing-env-var failure, since none of that machinery
is touched.

The payload is read from **stdin by default**, or from a file via `--decisions-file=<path>` (for
shells where piping is awkward, e.g. Windows PowerShell):

```json
{
  "decisions": [
    {
      "title": "Use optimistic locking for the session table",
      "content": "Chosen over pessimistic locks to avoid holding a row lock across the LLM round-trip; a retry-on-conflict loop wraps the write instead.",
      "nodeType": "decision",
      "confidence": 0.9
    }
  ]
}
```

- `title` (string, non-empty), `content` (string), `nodeType` (one of `"change"`, `"rule"`,
  `"decision"`, `"context"`), `confidence` (number, `0`-`1`) — all four are required per entry.
- Unlike the LLM path (which coerces an invalid/missing `nodeType` to `"context"` rather than
  failing), `--agent-authored` **hard-fails** on a schema violation — missing/empty `title`, an
  out-of-range `confidence`, an unrecognized `nodeType`, or malformed JSON all exit non-zero with a
  message naming the problem. An agent's own structured payload is a caller that can simply fix its
  input; silently coercing it would hide a real bug in whatever produced the payload.
- `{"decisions":[]}` is valid and succeeds with 0 persisted, 0 deduplicated.
- If the target cannot be attached to the graph yet, the decisions are **staged instead of dropped**
  (issue #557). This happens when `[path]` is a new or uncommitted file that has not been ingested,
  or when the workspace has no graph yet. The command prints a warning saying how many decisions
  were staged and why, and they land through the Mode D flush once a commit touching that file is
  ingested. Before this, the write reported `0 persisted` and the decisions were lost.

Add `--stage` to append the payload to a local staging file instead of writing straight to
`l3_nodes` — see Mode D below for why, and for how staged decisions eventually land in the graph.
Like the direct (non-stage) `--agent-authored` path, `--stage` hard-fails with an
`FS_READ_FAILED` error if `[path]` doesn't exist at input time — a typo'd or nonexistent target
is caught immediately rather than silently leaving an entry pending forever.

## Mode C — `--escalate-to-lsp`: the Tier B batch

Tier B checks queued files with a language server for each language. TypeScript asks for definitions at call sites. Go and Rust ask for references to symbols. Docuvia checks that a reference matches a call before counting it as verified.

The result gives the number of files processed for each language and explains why any files were skipped or failed. A partial run says **Tier B batch incomplete**. With `--format=json`, look for `complete: false` and the `languages` array. Each entry has `languageId`, `filesProcessed` and a `reason` when work was missed. For example, Go can process 12 files while Rust processes none because its server failed to start. The Go results still count.

A file count measures progress through the queue. Only a unique answer for a specific call verifies its target.

Tier B writes cross-file calls to the graph and repairs incoming links. This is normally composed with `snapshot` by the pre-push hook
(`analyze --escalate-to-lsp --fallback-ast && snapshot`) — exactly one snapshot lands on the
knowledge branch per batch, not per commit.

**Environment-readiness gate:** before running the batch, `--escalate-to-lsp` checks whether the
LSP environment is actually ready (binary resolvable, project dependencies installed/built) for
every language queued. The gate only stops when none of them is ready. With `--interactive`, on a terminal outside CI, this prompts ("LSP prerequisites aren't ready —
continue with AST-only precision?"). Otherwise it **fails outright** (exit `1`, no batch run) —
running an unready environment silently wastes a full batch's wall-clock time and produces results
indistinguishable from a healthy run unless you read the JSONL log line-by-line. Pass
`--fallback-ast` to skip the gate and get the old **honest degradation** behavior instead: the
batch leaves AST-level edges untouched, logs why, and exits `0`. The pre-push hook always passes
`--fallback-ast` — a push must never be blocked by an unready LSP environment. Run `docuvia doctor`
to check readiness ahead of time.

**Q1 named-import certification:** amendment 3 re-evaluated the existing VS Code and Docuvia temporal labels after the #578 inventory fix. The packaged artifact is active for `q1:named-import:v1`; only proven sites with a current portable identity and matching source hash can skip Tier B, and only outside the deterministic canary sample (10% by default). Quarantines always override certification. See the [Q1 recertification report](../../analysis/tiered-call-resolution-certification-q1-recert.md) for evidence and pins.

To see whether the packaged certification is active, inspect `.docuvia/logs/analyze.log` after a Tier B batch for the `analyze.tierB.call_resolution_certification` event. `certificationStatus: "trusted"` with `certifiedRuleSignatures` containing `q1:named-import:v1` means the Q1 gate is active. `rejected` or `missing` includes the reason and leaves every call site on Tier B.

**Binary resolution** (never bundled with docuvia): `<project>/node_modules/.bin` first, then
`npx --no-install typescript-language-server`. Config-overridable via environment variables read
by the CLI: `DOCUVIA_LSP_BINARY` (absolute path or bare command), `DOCUVIA_LSP_ARGS`
(a JSON array such as `["--stdio"]`, or words separated by spaces, with quotes around a word that contains one), `DOCUVIA_LSP_TIMEOUT_MS` (whole-batch timeout, generous by default), and
`DOCUVIA_TIER_B_COMMIT_CAP` (bytes of changed source, default 512000).

## Mode D — `--flush-staged-l3`: drain staged agent-authored decisions

No `[path]` is given or needed — this flag wins outright over every other mode (any path given
alongside it is ignored). It is the post-commit hook's own invocation, not something you typically
run by hand: `analyze <path> --agent-authored --stage` (Mode B variant above) only ever appends to
a local staging file, `.docuvia/pending-l3-decisions.json`; this is the step that actually drains
it into `l3_nodes`.

1. **Self-gated first**: if the `commit-l3-write` hook is disabled (`docuvia hooks disable
commit-l3-write`), this exits as a no-op immediately — nothing is read or written.
2. Reads the staging file. If it's empty, exits as a no-op.
3. Resolves the current commit (`HEAD` — this step runs _after_ the post-commit hook fires, so
   `HEAD` is the commit that was just made) and its changed-file list.
4. Persists only the staged entries whose file is in _that commit's_ changed-file list, tagged with
   the real commit sha. Everything else — staged mid-session but not yet committed, or staged for a
   file this commit didn't touch — is left in the staging file untouched, for a later commit to
   pick up. (Matching assumes the command runs from the repo root — the post-commit hook always
   does; a manual `--flush-staged-l3` from a subdirectory would match nothing, so run it from the
   repo root.)
5. A persist failure partway through leaves the _entire_ staging file unchanged (no partial drop)
   — the next flush retries from the same state rather than silently losing the remainder.
6. The flush runs alongside the post-commit `analyze` that ingests the same commit, so a file the
   commit just added may not have an L2 node yet. Such entries are kept with the commit they
   belong to (`awaitingIngestionOf`) and land on the next flush once ingestion has caught up, even
   if that later commit does not touch the file, still stamped with their original commit (issue
   #557).

`.docuvia/logs/analyze.log` gets a summary line either way (flushed/deduplicated/still-pending
counts, or the disabled/empty no-op reason).

## Examples

Update the graph from the current source state (auto mode):

```bash
docuvia analyze
```

Extract decisions from a specific module (focused LLM extraction):

```bash
docuvia analyze src/auth/
```

Run the Tier B LSP-escalation batch manually (what the pre-push hook does automatically):

```bash
docuvia analyze --escalate-to-lsp && docuvia snapshot
```

If your environment isn't ready yet, this fails with a message telling you to build the project
and run `docuvia doctor`. To get the old degrade-instead-of-fail behavior (e.g. for a CI script
that shouldn't hard-fail on a missing language server), pass `--fallback-ast`:

```bash
docuvia analyze --escalate-to-lsp --fallback-ast && docuvia snapshot
```

Stage an agent-authored decision for a file, piping the payload on stdin (flag _after_ the path):

```bash
echo '{"decisions":[{"title":"Use optimistic locking here","content":"Avoids holding a row lock across the LLM round-trip.","nodeType":"decision","confidence":0.9}]}' | docuvia analyze src/auth/session.ts --agent-authored --stage
```

It flushes into `l3_nodes` automatically the next time you commit a change touching
`src/auth/session.ts` — no need to run `--flush-staged-l3` yourself.

Write an agent-authored decision straight to `l3_nodes` immediately, no staging, from a file
instead of stdin (e.g. in a Windows PowerShell session where piping JSON is awkward):

```bash
docuvia analyze src/auth/session.ts --agent-authored --decisions-file=decisions.json
```

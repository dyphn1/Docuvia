/** Names and defaults around Git that more than one package needs. */

/** Git's conventional name for the default/primary remote. */
export const GIT_DEFAULT_REMOTE_NAME = "origin" as const;

const pathOnlyHook =
  `#!/bin/bash\n# Docuvia Knowledge Graph Evolver Hook\n` +
  `# Non-intrusively extracts AST deltas in the background\n` +
  `if command -v docuvia > /dev/null 2>&1 || command -v npx > /dev/null 2>&1; then\n` +
  `  mkdir -p .docuvia/logs\n` +
  `  # In the background, so that the commit does not wait, and one after the other, so that only one\n` +
  `  # process needs memory. The second step writes the decisions that waited for this commit.\n` +
  `  nohup sh -c 'PATH="$PWD/node_modules/.bin:$PATH"; command -v docuvia > /dev/null || docuvia() { npx --no-install docuvia "$@"; }; docuvia analyze; docuvia analyze --flush-staged-l3' >> .docuvia/logs/post-commit-hook.log 2>&1 &\n` +
  `fi\n`;
const backgroundHook =
  `#!/bin/bash\n# Docuvia Knowledge Graph Evolver Hook\n` +
  `# Non-intrusively extracts AST deltas in the background\n` +
  `if [ -e node_modules/.bin/docuvia ] || command -v docuvia > /dev/null 2>&1 || command -v npx > /dev/null 2>&1; then\n` +
  `  mkdir -p .docuvia/logs\n` +
  `  # In the background, so that the commit does not wait, and one after the other, so that only one\n` +
  `  # process needs memory. The second step writes the decisions that waited for this commit.\n` +
  `  nohup sh -c 'PATH="$PWD/node_modules/.bin:$PATH"; command -v docuvia > /dev/null || docuvia() { npx --no-install docuvia "$@"; }; docuvia analyze; docuvia analyze --flush-staged-l3' >> .docuvia/logs/post-commit-hook.log 2>&1 &\n` +
  `fi\n`;
const previousPushHook =
  `#!/bin/bash\n# Docuvia Tier B Batch Hook (LSP escalation + snapshot + knowledge sync)\n` +
  `# Runs synchronously (generous timeout) so pushed code carries corrected knowledge -- see\n` +
  `# docs/gitbook/analysis/phase1-decision-integration.md §8h and\n` +
  `# docs/gitbook/analysis/phase2-sync-knowledge-scheduling.md.\n` +
  `PATH="$PWD/node_modules/.bin:$PATH"\n` +
  `command -v docuvia > /dev/null 2>&1 || docuvia() { npx --no-install docuvia "$@"; }\n` +
  `if docuvia hooks check tier-b-c-prepush 2> /dev/null; then\n` +
  `  { docuvia analyze --escalate-to-lsp --fallback-ast && docuvia snapshot && docuvia sync-knowledge; } || echo "docuvia: tier-b/sync failed for this push -- run 'docuvia doctor' for details"\n` +
  `elif grep -q '"tier-b-c-prepush": *true' .docuvia/hooks-config.json 2> /dev/null; then\n` +
  `  echo "docuvia: this push did not share the graph, because docuvia was not found or did not start -- run 'docuvia doctor' for details"\n` +
  `fi\n` +
  `# Never blocks the push on a Tier B/sync-knowledge failure -- PLAT-007's reliability\n` +
  `# requirement (failures surface as a one-line push-time hint plus JSONL logs / doctor,\n` +
  `# never as a blocked push).\n` +
  `exit 0\n`;
/** Its function starts at the end of the hook, whatever the project does in between. */
const PRE_PUSH_HOOK_LAST_LINE = "trap docuvia_after_checks EXIT";

/** Docuvia-specific git conventions — the domain semantics layered on top of `IGitProvider`'s raw primitives. */
export const GitConstants = {
  KNOWLEDGE_ROOT: "docuvia-knowledge",
  /** Commits of the knowledge branch to look through. It holds few and small ones, so this does
   *  not cut anything off. */
  KNOWLEDGE_LOG_SCAN_LIMIT: 5000,
  KNOWLEDGE_DIR_NAME: "knowledge",
  GRAPH_DIR_NAME: "graph",
  /** Subdirectory of `KNOWLEDGE_DIR_NAME` holding L3 decision cards (phase2-l3-distribution.md
   *  L3DIST-001): one file per `content_hash`, `knowledge/_l3/<content_hash>.md`. */
  L3_DIR_NAME: "_l3",
  NODES_JSONL_NAME: "nodes.jsonl",
  EDGES_JSONL_NAME: "edges.jsonl",
  /** Snapshot metadata required to reconstruct project rows and Tier-B file coverage on hydrate. */
  METADATA_JSON_NAME: "metadata.json",
  /** Commit-message trailer key (STOR-001 point 4) carrying the full 40-char source-commit sha, read back by Phase 2's nearest-ancestor hydration lookup. */
  SOURCE_COMMIT_TRAILER_KEY: "Docuvia-Source",
  POST_COMMIT_HOOK_NAME: "post-commit",
  /** In every hook that updates the graph. */
  POST_COMMIT_HOOK_MARKER: "docuvia analyze",
  /** In the hooks that also find a `docuvia` on the PATH, and not only through `npx`. */
  HOOK_LOOKS_ON_PATH_MARKER: "command -v docuvia",
  /** Only in hooks that also write the decisions that waited for the commit (#42). */
  POST_COMMIT_FLUSH_L3_MARKER: "docuvia analyze --flush-staged-l3",
  /** Only in the hook that ran both steps at once in the background (#58). */
  POST_COMMIT_NOHUP_MARKER: "nohup npx --no-install docuvia analyze",
  /** Only in the current hook, which runs one step after the other. */
  POST_COMMIT_SEQUENTIAL_MARKER: "docuvia analyze; docuvia analyze",
  /** The first line of every version of the hook. `doctor --fix` finds the blocks by it, also
   *  when somebody edited them. */
  DOCUVIA_HOOK_HEADER_COMMENT: "# Docuvia Knowledge Graph Evolver Hook",
  HUSKY_SHIM_DIR: "_",
  POST_MERGE_HOOK_NAME: "post-merge",
  /** A pull can bring in someone else's commit while a local decision is still staged. */
  POST_MERGE_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Knowledge Graph Evolver Hook\n` +
    `# Non-intrusively extracts AST deltas in the background\n` +
    `if git show-ref --verify --quiet refs/heads/docuvia-knowledge 2>/dev/null && { [ -e node_modules/.bin/docuvia ] || command -v docuvia > /dev/null 2>&1 || command -v npx > /dev/null 2>&1; }; then\n` +
    `  mkdir -p .docuvia/logs\n` +
    `  # In the background, so that the merge does not wait.\n` +
    `  nohup sh -c 'PATH="$PWD/node_modules/.bin:$PATH"; command -v docuvia > /dev/null || docuvia() { npx --no-install docuvia "$@"; }; docuvia analyze' >> .docuvia/logs/post-merge-hook.log 2>&1 &\n` +
    `fi\n`,
  /** Plain `sh`: husky runs hooks with `sh -e` whatever their first line says. `nohup`, because
   *  the process otherwise ended with the shell of the hook and the graph silently stopped
   *  (#58); `disown` and `setsid` are not available everywhere. The output goes to a log for the
   *  same reason. One step after the other, because a commit otherwise needed the memory of four
   *  processes: 300 MB and more, 190 of them for two `npx` that only wait. Like `npx
   *  --no-install` it looks in the project, then on the PATH; `npx` stays for a global folder
   *  that is not on the PATH. */
  POST_COMMIT_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Knowledge Graph Evolver Hook\n` +
    `# Non-intrusively extracts AST deltas in the background\n` +
    `if git show-ref --verify --quiet refs/heads/docuvia-knowledge 2>/dev/null && { [ -e node_modules/.bin/docuvia ] || command -v docuvia > /dev/null 2>&1 || command -v npx > /dev/null 2>&1; }; then\n` +
    `  mkdir -p .docuvia/logs\n` +
    `  # In the background, so that the commit does not wait, and one after the other, so that only one\n` +
    `  # process needs memory. The second step writes the decisions that waited for this commit.\n` +
    `  nohup sh -c 'PATH="$PWD/node_modules/.bin:$PATH"; command -v docuvia > /dev/null || docuvia() { npx --no-install docuvia "$@"; }; docuvia analyze; docuvia analyze --flush-staged-l3' >> .docuvia/logs/post-commit-hook.log 2>&1 &\n` +
    `fi\n`,
  PREVIOUS_POST_COMMIT_HOOK_CONTENT: backgroundHook,
  PATH_ONLY_POST_COMMIT_HOOK_CONTENT: pathOnlyHook,
  /** The hook before it ran one step after the other, kept to replace and to remove it. */
  PARALLEL_POST_COMMIT_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Knowledge Graph Evolver Hook\n` +
    `# Non-intrusively extracts AST deltas in the background\n` +
    `if command -v npx > /dev/null 2>&1; then\n` +
    `  mkdir -p .docuvia/logs\n` +
    `  # Fire and forget (do not block commit) -- nohup keeps the process alive after this hook's\n` +
    `  # shell exits; output goes to a log file (not /dev/null) so failures are visible (issue #58).\n` +
    `  nohup npx --no-install docuvia analyze >> .docuvia/logs/post-commit-hook.log 2>&1 &\n` +
    `  # Flush any staged agent-authored L3 decisions for this commit (roadmap items 32-34, issue #42).\n` +
    `  # Self-gated internally on the commit-l3-write toggle -- see run-flush-staged-l3.ts.\n` +
    `  nohup npx --no-install docuvia analyze --flush-staged-l3 >> .docuvia/logs/post-commit-hook.log 2>&1 &\n` +
    `fi\n`,
  /** Earlier hooks, word for word, to replace and to remove them. This one had no second step. */
  PRE_FLUSH_L3_POST_COMMIT_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Knowledge Graph Evolver Hook\n` +
    `# Non-intrusively extracts AST deltas in the background\n` +
    `if command -v npx > /dev/null 2>&1; then\n` +
    `  # Fire and forget (do not block commit)\n` +
    `  npx --no-install docuvia analyze > /dev/null 2>&1 &\n` +
    `fi\n`,
  /** Earlier hook: without `nohup` and log. */
  PRE_NOHUP_POST_COMMIT_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Knowledge Graph Evolver Hook\n` +
    `# Non-intrusively extracts AST deltas in the background\n` +
    `if command -v npx > /dev/null 2>&1; then\n` +
    `  # Fire and forget (do not block commit)\n` +
    `  npx --no-install docuvia analyze > /dev/null 2>&1 &\n` +
    `  # Flush any staged agent-authored L3 decisions for this commit (roadmap items 32-34, issue #42).\n` +
    `  # Self-gated internally on the commit-l3-write toggle -- see run-flush-staged-l3.ts.\n` +
    `  npx --no-install docuvia analyze --flush-staged-l3 > /dev/null 2>&1 &\n` +
    `fi\n`,
  /** Earlier hook: it made a snapshot instead of an analysis. */
  LEGACY_POST_COMMIT_HOOK_MARKER: "docuvia snapshot",
  LEGACY_POST_COMMIT_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Knowledge Graph Evolver Hook\n` +
    `# Non-intrusively extracts AST deltas in the background\n` +
    `if command -v npx &> /dev/null; then\n` +
    `  # Fire and forget (do not block commit)\n` +
    `  npx --no-install docuvia snapshot > /dev/null 2>&1 &\n` +
    `fi\n`,
  LOCAL_REMOTE_URL_SCHEME: "file://",
  DEFAULT_REMOTE_NAME: GIT_DEFAULT_REMOTE_NAME,
  /** Prefix for a remote-tracking ref path (`refs/remotes/<remote>/<branch>`), used when reading
   *  the remote's copy of the knowledge branch tip during reconciliation. */
  REMOTE_REF_PREFIX: "refs/remotes/",
  /** The special ref name for the currently checked-out commit, used when walking source HEAD's
   *  ancestry during hydration's nearest-ancestor lookup. */
  HEAD_REF: "HEAD",
  /** One project per local.db (first row created by the `init` workflow). */
  DEFAULT_LOCAL_PROJECT_ID: 1,
  /** `docuvia_meta` key storing the knowledge-branch commit sha `local.db` was last hydrated from (STOR-002). */
  META_KEY_KNOWLEDGE_TIP_SHA: "hydratedKnowledgeSha",
  /** `<knowledge sha> <its source sha>` of a snapshot whose graph `hydrate()` did not load because
   *  local.db was not older (#650). */
  META_KEY_SKIPPED_SNAPSHOT: "skipped_snapshot",
  /** The tip of the knowledge branch and `HEAD` when decisions were loaded last. All worktrees share the
   *  branch, so another one can have added some (#790). */
  META_KEY_DECISIONS_LOADED_FROM: "decisionsLoadedFrom",
  /** The source commit the graph describes. `analyze` has nothing to do when it is `HEAD`, and
   *  otherwise reads what changed since. */
  META_KEY_LAST_INGESTED_SOURCE_SHA: "lastIngestedSourceSha",
  /** `docuvia_meta` key written instead of the one above when there is no commit to name. Either
   *  one says that a full ingestion reached its end; without both, `init` starts over (#672). */
  META_KEY_INGESTED_WITHOUT_COMMIT: "ingestedWithoutCommit",
  /** Version of the format of node keys (GRPH-006). An update of an older graph is refused,
   *  because it would mix two formats. */
  META_KEY_NODE_KEY_FORMAT_VERSION: "nodeKeyFormatVersion",
  /** Prefix, followed by the project id: what each C and C++ file declares and defines. Only in
   *  local.db; without it an update cannot tell which calls a change affects (#766). */
  META_KEY_C_BINDINGS_PREFIX: "c-header-bindings-v3:",
  /** JSON array of `{file, commitSha}`: files that wait for the language server. */
  META_KEY_TIER_B_QUEUE: "tierBQueue",
  /** `os.tmpdir()` prefix for `ensureKnowledgeBranch`'s scratch dir used to pack the empty initial snapshot. */
  EMPTY_KNOWLEDGE_TEMP_DIR_PREFIX: "docuvia-empty-knowledge-",

  /** The commit of the last complete Tier B batch. Written by `snapshot`, not by the batch. */
  META_KEY_LAST_TIER_B_BATCH_SHA: "lastTierBBatchSha",
  /** JSON `{ headSha, remainingQueue }`: a batch that is done but not in a snapshot yet; only
   *  then the queue is cleared. Empty means none, because the repository cannot delete a key. */
  META_KEY_TIER_B_BATCH_PENDING: "tierBBatchPending",
  /** Set while the graph is being packed, and left when that failed. Otherwise `hydrate` takes
   *  the older branch for newer data and overwrites the graph. Empty means not pending. */
  META_KEY_KNOWLEDGE_PACK_PENDING: "knowledgePackPending",
  /** Bytes of changed source since the last Tier B batch. Bytes and not commits, because one
   *  commit can be a large refactoring. */
  META_KEY_TIER_B_CHANGED_BYTES: "tierBChangedBytes",
  /** JSON array of script files whose calls the last updates could not prove, because the change was
   *  too large (#815). Some of their calls may be missing until `analyze --force`. */
  META_KEY_CALLS_NOT_PROVEN: "callsNotProven",
  /** "true" while an update writes to the graph; still so afterwards when it did not reach its
   *  end, and then the next one looks for all callers again. */
  META_KEY_UPDATE_STARTED: "updateStarted",
  /** After this many bytes `analyze` reminds of the Tier B batch. `DOCUVIA_TIER_B_COMMIT_CAP`
   *  overrides it. A guess: more than a usual commit, less than a refactoring. */
  DEFAULT_TIER_B_COMMIT_CAP_BYTES: 512_000,
  /** Share of files checked by a language server below which `doctor` fails. A guess. */
  DEFAULT_TIER_B_COVERAGE_FAIL_THRESHOLD: 0.5,

  /** After a day in the staging file `doctor` calls a decision stranded. Normally the next
   *  commit of its file writes it; two once waited for five days without anybody noticing. */
  DEFAULT_STAGED_L3_STRANDED_AFTER_MS: 24 * 60 * 60 * 1000,

  /** How many Tier B batches in a row got nowhere. At the limit below, the files that are left
   *  are given up; otherwise the same ones run into the deadline forever (#22). */
  META_KEY_TIER_B_ZERO_PROGRESS_BATCHES: "tierBZeroProgressBatches",
  /** See above. Three attempts, as in Tier C. */
  DEFAULT_TIER_B_ZERO_PROGRESS_MAX_BATCHES: 3,
  /** How old the last entry of `analyze.log` may be for `doctor` to assume that the hook is
   *  still working (#58). */
  DEFAULT_POST_COMMIT_INGESTION_GRACE_MS: 600_000,

  /** JSON by file: how many calls were matched (#221). `doctor` shows it. */
  META_KEY_CALL_RESOLUTION_STATS: "callResolutionStats",
  /** Share of matched calls below which `doctor` adds a note; it never fails for that. */
  DEFAULT_CALL_RESOLUTION_NOTE_THRESHOLD: 0.5,

  /** Files with fewer calls say nothing about that share. */
  DEFAULT_CALL_RESOLUTION_MIN_SAMPLE: 5,

  /** Names that `doctor` looks up to test the search (#221). */
  DEFAULT_CANARY_SAMPLE_SIZE: 20,

  PRE_PUSH_HOOK_NAME: "pre-push",
  PRE_PUSH_HOOK_LAST_LINE,
  /** In every pre-push hook of Docuvia. */
  PRE_PUSH_HOOK_MARKER: "docuvia analyze --escalate-to-lsp",
  /** Missing in hooks from before knowledge was shared on a push. */
  PRE_PUSH_SYNC_KNOWLEDGE_MARKER: "docuvia sync-knowledge",
  /** Missing in hooks that stopped when no language server was ready, and then shared nothing. */
  PRE_PUSH_ENV_GATE_MARKER: "--fallback-ast",
  /** Missing in hooks that ignored `docuvia hooks disable tier-b-c-prepush` (#42). */
  PRE_PUSH_HOOKS_CHECK_MARKER: "docuvia hooks check",
  /** Missing in hooks that said nothing when a step failed (#196). */
  PRE_PUSH_FAILURE_HINT_MARKER: "tier-b/sync failed",
  /** Runs on a push and not on a commit, so that the remote is asked once per push. Ends with
   *  the code of the project's own checks: Docuvia never blocks a push (PLAT-007) and never lets one
   *  through. A disabled hook prints nothing. It finds `docuvia` like the hook after a commit. */
  PRE_PUSH_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Tier B Batch Hook (LSP escalation + snapshot + knowledge sync)\n` +
    `# Runs when this hook ends: the checks of the project come first and keep their exit code.\n` +
    `# After a failed check nothing is shared, and a failure of Docuvia never blocks a push.\n` +
    `docuvia_dir=$PWD\n` +
    `docuvia_after_checks() {\n` +
    `  docuvia_code=$?\n` +
    `  trap - EXIT\n` +
    `  if [ "$docuvia_code" = 0 ] && cd "$docuvia_dir" && git show-ref --verify --quiet refs/heads/docuvia-knowledge 2>/dev/null; then\n` +
    `    PATH="$PWD/node_modules/.bin:$PATH"\n` +
    `    command -v docuvia > /dev/null 2>&1 || docuvia() { npx --no-install docuvia "$@"; }\n` +
    `    if docuvia hooks check tier-b-c-prepush 2> /dev/null; then\n` +
    `      { docuvia analyze --escalate-to-lsp --fallback-ast && docuvia snapshot && docuvia sync-knowledge; } || echo "docuvia: tier-b/sync failed for this push -- run 'docuvia doctor' for details"\n` +
    `    elif grep -q '"tier-b-c-prepush": *true' .docuvia/hooks-config.json 2> /dev/null; then\n` +
    `      echo "docuvia: this push did not share the graph, because docuvia was not found or did not start -- run 'docuvia doctor' for details"\n` +
    `    fi\n` +
    `  fi\n` +
    `  exit "$docuvia_code"\n` +
    `}\n` +
    `${PRE_PUSH_HOOK_LAST_LINE}\n`,
  /** Earlier hook: it stood after the lines of the project and hid their exit code (#831). */
  APPENDED_PRE_PUSH_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Tier B Batch Hook (LSP escalation + snapshot + knowledge sync)\n` +
    `# Runs synchronously (generous timeout) so pushed code carries corrected knowledge -- see\n` +
    `# docs/gitbook/analysis/phase1-decision-integration.md §8h and\n` +
    `# docs/gitbook/analysis/phase2-sync-knowledge-scheduling.md.\n` +
    `git show-ref --verify --quiet refs/heads/docuvia-knowledge 2>/dev/null || exit 0\n` +
    `PATH="$PWD/node_modules/.bin:$PATH"\n` +
    `command -v docuvia > /dev/null 2>&1 || docuvia() { npx --no-install docuvia "$@"; }\n` +
    `if docuvia hooks check tier-b-c-prepush 2> /dev/null; then\n` +
    `  { docuvia analyze --escalate-to-lsp --fallback-ast && docuvia snapshot && docuvia sync-knowledge; } || echo "docuvia: tier-b/sync failed for this push -- run 'docuvia doctor' for details"\n` +
    `elif grep -q '"tier-b-c-prepush": *true' .docuvia/hooks-config.json 2> /dev/null; then\n` +
    `  echo "docuvia: this push did not share the graph, because docuvia was not found or did not start -- run 'docuvia doctor' for details"\n` +
    `fi\n` +
    `# Never blocks the push on a Tier B/sync-knowledge failure -- PLAT-007's reliability\n` +
    `# requirement (failures surface as a one-line push-time hint plus JSONL logs / doctor,\n` +
    `# never as a blocked push).\n` +
    `exit 0\n`,
  PREVIOUS_PRE_PUSH_HOOK_CONTENT: previousPushHook,
  /** Earlier hook: it knew only `npx`, and said nothing without it (#778). */
  NPX_ONLY_PRE_PUSH_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Tier B Batch Hook (LSP escalation + snapshot + knowledge sync)\n` +
    `# Runs synchronously (generous timeout) so pushed code carries corrected knowledge -- see\n` +
    `# docs/gitbook/analysis/phase1-decision-integration.md §8h and\n` +
    `# docs/gitbook/analysis/phase2-sync-knowledge-scheduling.md.\n` +
    `if command -v npx > /dev/null 2>&1; then\n` +
    `  npx --no-install docuvia hooks check tier-b-c-prepush && { npx --no-install docuvia analyze --escalate-to-lsp --fallback-ast && npx --no-install docuvia snapshot && npx --no-install docuvia sync-knowledge || echo "docuvia: tier-b/sync failed for this push -- run 'docuvia doctor' for details"; }\n` +
    `fi\n` +
    `# Never blocks the push on a Tier B/sync-knowledge failure -- PLAT-007's reliability\n` +
    `# requirement (failures surface as a one-line push-time hint plus JSONL logs / doctor,\n` +
    `# never as a blocked push).\n` +
    `exit 0\n`,
  /** Earlier hook: without the hint. */
  HOOKS_CHECK_PRE_PUSH_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Tier B Batch Hook (LSP escalation + snapshot + knowledge sync)\n` +
    `# Runs synchronously (generous timeout) so pushed code carries corrected knowledge -- see\n` +
    `# docs/gitbook/analysis/phase1-decision-integration.md §8h and\n` +
    `# docs/gitbook/analysis/phase2-sync-knowledge-scheduling.md.\n` +
    `if command -v npx > /dev/null 2>&1; then\n` +
    `  npx --no-install docuvia hooks check tier-b-c-prepush && npx --no-install docuvia analyze --escalate-to-lsp --fallback-ast && npx --no-install docuvia snapshot && npx --no-install docuvia sync-knowledge\n` +
    `fi\n` +
    `# Never blocks the push on a Tier B/sync-knowledge failure -- PLAT-007's reliability\n` +
    `# requirement (failures only ever surface via JSONL logs / doctor, never to the pushing\n` +
    `# developer).\n` +
    `exit 0\n`,
  /** Earlier hook: without the check whether it is enabled. */
  ENV_GATE_PRE_PUSH_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Tier B Batch Hook (LSP escalation + snapshot + knowledge sync)\n` +
    `# Runs synchronously (generous timeout) so pushed code carries corrected knowledge -- see\n` +
    `# docs/gitbook/analysis/phase1-decision-integration.md §8h and\n` +
    `# docs/gitbook/analysis/phase2-sync-knowledge-scheduling.md.\n` +
    `if command -v npx > /dev/null 2>&1; then\n` +
    `  npx --no-install docuvia analyze --escalate-to-lsp --fallback-ast && npx --no-install docuvia snapshot && npx --no-install docuvia sync-knowledge\n` +
    `fi\n` +
    `# Never blocks the push on a Tier B/sync-knowledge failure -- PLAT-007's reliability\n` +
    `# requirement (failures only ever surface via JSONL logs / doctor, never to the pushing\n` +
    `# developer).\n` +
    `exit 0\n`,
  /** Earlier hook: it stopped when no language server was ready. */
  SYNC_KNOWLEDGE_PRE_PUSH_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Tier B Batch Hook (LSP escalation + snapshot + knowledge sync)\n` +
    `# Runs synchronously (generous timeout) so pushed code carries corrected knowledge -- see\n` +
    `# docs/gitbook/analysis/phase1-decision-integration.md §8h and\n` +
    `# docs/gitbook/analysis/phase2-sync-knowledge-scheduling.md.\n` +
    `if command -v npx > /dev/null 2>&1; then\n` +
    `  npx --no-install docuvia analyze --escalate-to-lsp && npx --no-install docuvia snapshot && npx --no-install docuvia sync-knowledge\n` +
    `fi\n` +
    `# Never blocks the push on a Tier B/sync-knowledge failure -- PLAT-007's reliability\n` +
    `# requirement (failures only ever surface via JSONL logs / doctor, never to the pushing\n` +
    `# developer).\n` +
    `exit 0\n`,
  /** Earlier hook: it did not share the graph. */
  LEGACY_PRE_PUSH_HOOK_CONTENT:
    `#!/bin/bash\n# Docuvia Tier B Batch Hook (LSP escalation + snapshot)\n` +
    `# Runs synchronously (generous timeout) so pushed code carries corrected knowledge -- see\n` +
    `# docs/gitbook/analysis/phase1-decision-integration.md §8h.\n` +
    `if command -v npx &> /dev/null; then\n` +
    `  npx --no-install docuvia analyze --escalate-to-lsp && npx --no-install docuvia snapshot\n` +
    `  # Phase 2: a sync-knowledge step composes here -- must not double-fetch (see §7a-5).\n` +
    `fi\n` +
    `# Never blocks the push on a Tier B failure -- PLAT-007's reliability requirement (failures\n` +
    `# only ever surface via JSONL logs / doctor, never to the pushing developer).\n` +
    `exit 0\n`,
} as const;

/** Where `docuvia_meta` has the source commit up to which decisions were compared with the code
 *  (GRPH-007). The first pass only sets it, so it is set as soon as there is a decision. */
export const DECISIONS_JUDGED_UP_TO = "l3ValidityJudgedSha";

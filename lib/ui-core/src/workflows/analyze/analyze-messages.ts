/** Progress/result messages for the `analyze` workflow. */
export const ANALYZE_MESSAGES = {
  /** No-arg auto mode (PLAT-007 Tier A) — printed before the fast-path/full/delta branch is known. */
  AUTO_ANALYZING: "Checking knowledge graph freshness...",
  AUTO_FULL_INGESTION:
    "No existing knowledge graph found — running full ingestion...",
  /** Mirrors `init`'s own step 4c -- a full re-ingestion (empty local graph, no hydratable
   *  knowledge-branch snapshot) leaves the branch exactly as empty as `init`'s own initial commit
   *  would, so it gets the same immediate pack rather than waiting for the next push/manual
   *  `docuvia snapshot`. */
  SNAPSHOT_AFTER_FULL_INGESTION_FAILED:
    "Failed to pack the knowledge graph onto the knowledge branch (non-fatal -- the local graph is intact; run `docuvia snapshot` manually or push to retry)",
  AUTO_DELTA_INGESTION: "Re-parsing changed files since the last analysis...",
  /** GRPH-006's delta-ingestion guard: printed instead of `AUTO_DELTA_INGESTION` when the graph's
   *  stamped `node_key` format version is missing/stale -- an incremental re-parse on top of it
   *  would silently mix old-flat and new-qualified `node_key` formats, so a full re-ingestion runs
   *  instead (`isNodeKeyFormatStale`). */
  NODE_KEY_FORMAT_STALE:
    "Knowledge graph predates the current node_key format -- running a full re-ingestion instead of a delta to avoid mixing old and new formats...",
  C_BINDINGS_MISSING:
    "Analyzing the whole project once, so that calls between C and C++ files are complete...",
  /** Delta-ingestion's ancestry guard: printed instead of `AUTO_DELTA_INGESTION` when `headSha` is
   *  not a descendant of (nor equal to) `fromSha` in the commit graph -- e.g. `git reset --soft`,
   *  an undone `commit --amend`, or a rebase aborted after `analyze` already ran mid-rebase. Trusting
   *  the `fromSha -> headSha` diff in that state runs it backward: real, still-on-disk files/symbols
   *  get silently misclassified as deleted or re-parsed from stale git-blob content
   *  (typescript-cli-benchmark.md §6.3). A full re-ingestion re-discovers everything from the actual
   *  working tree instead. */
  HEAD_NOT_DESCENDANT_OF_LAST_INGESTED:
    "HEAD has moved backward relative to the last-ingested commit (e.g. a soft reset, undone amend, or aborted rebase) -- running a full re-ingestion instead of a delta to avoid misclassifying still-present files as deleted...",
  AUTO_NOOP: "Knowledge graph already up to date with HEAD.",
  /** PLAT-007 Tier A's fast-path UX gap, found by the 2026-07-24 C# benchmark: the sha check is
   *  intentionally commit-triggered, not filesystem-watch-triggered, so it can't see uncommitted
   *  edits. Silently doing nothing left a human running `analyze` interactively with no signal
   *  their dirty working tree was skipped -- this variant says so explicitly. */
  SUBMODULES_UNREADABLE: (submodules: readonly string[]) =>
    `The commit recorded for these submodules is not available here: ${submodules.join(", ")}. Run "git submodule update --init --recursive" and try again.`,
  AUTO_NOOP_DIRTY_WORKTREE:
    "Knowledge graph already up to date with HEAD -- but the working tree has uncommitted changes that won't be reflected until they're committed (analyze's fast-path only tracks HEAD, not the filesystem).",
  /** §10c's commit-time nudge — non-blocking, exit-0; `doctor` reports the same condition
   *  passively as a backup (T4) for anyone who doesn't read console output or grep logs. */
  TIER_B_CAP_NUDGE:
    "Changed code since the last Tier B batch has exceeded the cap -- push, or run `docuvia analyze --escalate-to-lsp && docuvia snapshot`, to trigger it.",
  EXTRACTING: (targetPath: string) =>
    `Extracting decisions from ${targetPath}...`,
  FILES_DROPPED: (count: number) =>
    `Dropped ${count} file(s) from decision extraction (file-count/byte cap)`,
  /**
   * phase1-decision-integration.md §3b, case 3: no L2 node could be resolved for this
   * extraction run (empty or not-yet-ingested graph, or a project row that doesn't exist yet).
   * Decisions are still returned to the caller/CLI, just never persisted — never invent a
   * synthetic L2 anchor node.
   */
  DECISIONS_NOT_SAVED:
    "The decision is only in .docuvia/ for now. Run `docuvia snapshot` to save it to the knowledge branch.",
  NO_GRAPH_TO_ATTACH:
    "run `docuvia init` first — decisions need a graph to attach to",
  /** Roadmap item 37: a single non-source file can never have an L2 node (L2 file nodes only
   *  exist for tree-sitter-parseable files), so a decision anchored to it could never be
   *  persisted — the flush would silently retry it forever. Fail fast at `--agent-authored`
   *  stage/write time instead, pointing the agent at a parseable source file. */
  AGENT_AUTHORED_ANCHOR_UNRESOLVABLE: (targetPath: string) =>
    `cannot anchor a decision to ${targetPath}: it is not a parseable source file, so it can never have an L2 node. Write the decision against a source file this change touched (e.g. a .ts/.py/.go file) instead`,
  PATH_NOT_FOUND: (targetPath: string) => `Path does not exist: ${targetPath}`,
  FILE_READ_FAILED: "Failed to read file for decision extraction",

  /** `analyze --escalate-to-lsp` (Tier B batch, phase1-decision-integration.md §8). */
  TIER_B_STARTING: "Running the Tier B LSP escalation batch...",
  /** `analyze --escalate-to-lsp --full`'s queue-population step (typescript-cli-benchmark.md
   *  §5.3/§5.7 item 1) -- printed once the full-resync queueing itself completes, before the
   *  (now larger) queue is drained. */
  TIER_B_FULL_RESYNC_QUEUED: (filesQueued: number) =>
    `Full resync (--full): queued ${filesQueued} tracked file(s) for Tier B re-processing`,
  TIER_B_EMPTY_QUEUE: "Tier B queue is empty -- nothing to escalate.",
  TIER_B_DEGRADED: (reason: string) =>
    `LSP unavailable -- AST-level edges left untouched (${reason})`,
  TIER_B_UNPROCESSED: "File was not processed in this batch",
  TIER_B_UNSUPPORTED: "No language server is registered for this file type",
  TIER_B_SUMMARY: (
    processed: number,
    edges: number,
    permanentFailed: number,
    notApplicable: number,
    complete: boolean,
  ) =>
    `Tier B batch ${complete ? "complete" : "incomplete"}: ${processed} file(s) processed, ${edges} new link(s) added` +
    (notApplicable > 0
      ? `, ${notApplicable} file(s) not applicable to their LSP project (kept at Tier A)`
      : "") +
    (permanentFailed > 0
      ? `, ${permanentFailed} file(s) permanently failed (dropped from the re-try queue)`
      : ""),
  /** D6 (issue #11 plan A, Slice 3) -- the only way to tell "forward path engaged and matched
   *  reverse" apart from "callsByFile came back empty and the run silently measured
   *  reverse-vs-reverse" (false parity, see this event's own doc comment on `ANALYZE_EVENTS`).
   *  `staleSkipped` is the D5 guard's own count, folded in here rather than a separate line. */
  TIER_B_HOLLOW_ANSWER: (languageId: string, serverError?: string) =>
    `the language server for ${languageId} found no caller at all, although the code has calls between these files, so nothing counts as checked` +
    (serverError ? `. It reported: ${serverError}` : ""),
  TIER_B_FORWARD_SEEDED: (
    languageId: string,
    seeded: number,
    total: number,
    staleSkipped: number,
  ) =>
    `Tier B forward resolution seeded ${seeded}/${total} ${languageId} file(s) (staleness-skipped: ${staleSkipped})`,

  /** `analyze --flush-staged-l3` (issue #42, Decision 2's two-stage stage-and-flush design §8.2). */
  FLUSH_STAGED_L3_DISABLED:
    "commit-l3-write is disabled -- skipping the staged-L3 flush",
  FLUSH_STAGED_L3_EMPTY: "No staged L3 decisions to flush.",
  FLUSH_STAGED_L3_SUMMARY: (flushed: number, stillPending: number) =>
    `Flushed ${flushed} staged L3 decision(s)` +
    (stillPending > 0
      ? `, ${stillPending} left staged for a future commit.`
      : "."),
  /** A staged entry's `filePath` was deleted by the very commit that would have flushed it --
   *  nothing left to resolve an anchor `l2NodeId` from. Dropped rather than retried forever
   *  (a deleted file's node_key never resolves again). */
  FLUSH_STAGED_L3_FILE_DELETED: (filePath: string) =>
    `Staged L3 decision(s) for ${filePath} dropped -- the file was deleted by this commit`,
  FLUSH_STAGED_L3_ERROR: (message: string) =>
    `Flush of staged L3 decisions failed: ${message} -- the staging file was left untouched for the next flush to retry`,
  /** Issue #68's writer-side contradiction check: a staged decision re-states a titled claim
   *  already anchored to the same l2_node_id with divergent content. Warn-only (the write
   *  proceeds; upsertDecision's content-hash union is untouched) -- the point is to reach the
   *  writing agent while the disagreement is still cheap to fix. */
  L3_ANCHOR_CONTRADICTION: (
    stagedTitle: string,
    existingSource: string,
    existingCommitHash: string | null,
  ) =>
    `Staged decision "${stagedTitle}" conflicts with an existing ${existingSource} decision on the same anchor` +
    (existingCommitHash ? ` (written at commit ${existingCommitHash})` : "") +
    ` with divergent content -- verify which rationale is correct before building on either`,
} as const;

/** Structured-log event names appended to `analyze.log` by the `analyze` workflow. The old
 *  config-scan-only `analyze.start`/`analyze.summary` events died with the no-arg auto-mode
 *  breaking change (PLAT-007 Tier A; phase1-decision-integration.md §6a). */
export const ANALYZE_EVENTS = {
  AUTO_START: "analyze.auto.start",
  /** Run-level failure line covering the whole auto-mode dispatch (phase1-decision-integration.md §6c). */
  AUTO_ERROR: "analyze.auto.error",
  DELTA_NOOP: "analyze.delta.noop",
  DELTA_NO_HEAD: "analyze.delta.no_head",
  /** §10c's commit-time nudge (Tier A half; `doctor`'s passive backup is a separate event). */
  TIER_B_COMMIT_CAP_NUDGE: "analyze.auto.tier_b_cap_nudge",

  /** `runFullIngestion`'s own start/summary lines (§6a). */
  FULL_START: "analyze.full.start",
  FULL_SUMMARY: "analyze.full.summary",
  /** Per-file lines from `runParseAndPersist` (shared with `init`) attributed to full ingestion. */
  FULL_PARSE_FAILURE: "analyze.full.parse_failure",
  FULL_FILE_SKIPPED_OVERSIZED: "analyze.full.file_skipped_oversized",
  FULL_SNAPSHOT_FAILED: "analyze.full.snapshot_failed",
  /** Issue #221: per-run Tier A call-site resolution counters (aggregate over the run's files). */
  FULL_CALL_RESOLUTION: "analyze.full.call_resolution",
  /** `runDeltaIngestion`'s own start/summary lines (§6b). */
  DELTA_START: "analyze.delta.start",
  DELTA_PROOFS_SKIPPED: "analyze.delta.proofs_skipped_unproven",
  /** GRPH-006's delta-ingestion guard (`isNodeKeyFormatStale`) -- logged instead of `DELTA_START`
   *  when a stale/missing `node_key` format stamp forces a full re-ingestion in place of the
   *  delta this run would otherwise have performed. */
  DELTA_NODE_KEY_FORMAT_STALE: "analyze.delta.node_key_format_stale",
  DELTA_C_BINDINGS_MISSING: "analyze.delta.c_bindings_missing",
  /** Delta-ingestion's ancestry guard (`isAncestor`) -- logged instead of `DELTA_START` when
   *  `headSha` is not a descendant of `fromSha`, forcing a full re-ingestion in place of the delta
   *  this run would otherwise have performed (see `ANALYZE_MESSAGES.HEAD_NOT_DESCENDANT_OF_LAST_INGESTED`). */
  DELTA_HEAD_NOT_DESCENDANT: "analyze.delta.head_not_descendant",
  DELTA_SUMMARY: "analyze.delta.summary",
  DELTA_FILE_SKIPPED_OVERSIZED: "analyze.delta.file_skipped_oversized",
  /** Per-file line from `runParseAndPersist` attributed to delta ingestion. */
  DELTA_PARSE_FAILURE: "analyze.delta.parse_failure",
  /** Issue #221: per-run Tier A call-site resolution counters (aggregate over the run's files). */
  DELTA_CALL_RESOLUTION: "analyze.delta.call_resolution",
  FOCUSED_START: "analyze.focused.start",
  FOCUSED_ERROR: "analyze.focused.error",
  FOCUSED_SUMMARY: "analyze.focused.summary",
  FOCUSED_PERSISTED: "analyze.focused.persisted",
  FOCUSED_PERSIST_SKIPPED: "analyze.focused.persist_skipped",

  TIER_B_START: "analyze.tierB.start",
  /** `--full`'s queue-population step -- logged once, before `TIER_B_EMPTY_QUEUE`/the queue drain. */
  TIER_B_FULL_RESYNC_QUEUED: "analyze.tierB.full_resync_queued",
  TIER_B_EMPTY_QUEUE: "analyze.tierB.empty_queue",
  TIER_B_FILE_DROPPED_DELETED: "analyze.tierB.file_dropped_deleted",
  TIER_B_FILE_SKIPPED_LANGUAGE: "analyze.tierB.file_skipped_language",
  TIER_B_FILE_SKIPPED_NOT_APPLICABLE:
    "analyze.tierB.file_skipped_not_applicable",
  TIER_B_DEGRADED: "analyze.tierB.degraded",
  TIER_B_FILE_FAILED: "analyze.tierB.file_failed",
  TIER_B_SUMMARY: "analyze.tierB.summary",
  TIER_B_ERROR: "analyze.tierB.error",
  /** D6 (issue #11 plan A, Slice 3): logged once per forward-eligible language bucket (currently
   *  only typescript), before that bucket's `resolveEdges()` call -- Phase 4's calibration runbook
   *  checks this line before trusting any edge-count "parity" number, since an empty
   *  `ast_call_sites` table (stale `local.db` from before Phase 0's migration) makes forward
   *  silently degrade to reverse-via-fallback with no other visible error. */
  TIER_B_FORWARD_SEEDED: "analyze.tierB.forward_seeded",
  TIER_B_CALL_RESOLUTION_CANARY: "analyze.tierB.call_resolution_canary",
  TIER_B_CALL_RESOLUTION_CERTIFICATION:
    "analyze.tierB.call_resolution_certification",

  /** `analyze --flush-staged-l3` (issue #42 §8.2). */
  FLUSH_STAGED_L3_DISABLED: "analyze.flushStagedL3.disabled",
  FLUSH_STAGED_L3_SUMMARY: "analyze.flushStagedL3.summary",
} as const;

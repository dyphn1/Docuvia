import fs from "node:fs";
import path from "node:path";
import {
  CALL_RESOLUTION_RULE_CONFIGURATION_SHA256,
  CALL_RESOLUTION_Q1_NAMED_IMPORT_RULE_SIGNATURE,
  LinkTypes,
  EdgeResolutionSources,
  NODE_KEY_SYMBOL_SEPARATOR,
  type IGitProvider,
  type IGraphStore,
  type IKnowledgeGitService,
  type ILogger,
  type EdgeResolutionProviderConfig,
  type TierBLanguageId,
} from "@workspace/contracts";
import { GitConstants } from "@workspace/contracts";
import { appendAnalyzeLogLine } from "./analyze-log-writer.js";
import { ANALYZE_EVENTS, ANALYZE_MESSAGES } from "./analyze-messages.js";
import { AnalyzeResultKind, type TierBBatchResult } from "./analyze-result.js";
import {
  prioritizeTierBQueueByCallResolution,
  readTierBQueue,
  type TierBQueueEntry,
} from "./tier-b-queue.js";
import { queueFullTierBResync } from "./queue-full-tier-b-resync.js";
import {
  partitionQueueByLanguage,
  dispatchTierBLanguage,
} from "./tier-b-language-dispatch.js";
import { isTierBCommitCapExceeded } from "./tier-b-commit-cap.js";
import { runTierCDrain } from "./run-tier-c-drain.js";
import type { CallResolutionTierBCanaryPolicy } from "./call-resolution-tier-b-canary.js";
import {
  getTrustedCallResolutionCertificationEvidence,
  isCertificationDecisionTrusted,
  type CallResolutionCertificationDecision,
} from "./call-resolution-certification.js";
import {
  resolveEdgesForLanguageBuckets,
  type MergedEdgeResolutionOutcome,
} from "./tier-b-edge-resolution-orchestrator.js";

interface PendingTierBBatch {
  headSha: string;
  remainingQueue: TierBQueueEntry[];
}

/** Pino's numeric "error" level -- `doctor`'s `runLogsDiagnostics`/`scanLogFiles` scans every
 *  `.docuvia/logs/*.log` line for `entry.level >= 50` to decide whether a past run had a real
 *  failure worth surfacing. Every event this file writes via `appendAnalyzeLogLine` was missing
 *  `level` entirely (`entry.level && ...` short-circuits `undefined` to false), so a degraded
 *  Tier B batch could never trip that check -- doctor kept reporting the LOGS category healthy
 *  right after a run that produced zero edges. Tagged only on the genuinely bad outcomes below
 *  (degraded / per-file failure), not the routine start/empty-queue/summary-of-a-clean-run lines. */
const JSONL_LOG_LEVEL_ERROR = 50;
const JSONL_LOG_LEVEL_WARN = 40;

/** Tier B's own result shape, before the wrapper merges in Tier C's drain summary (§9d) --
 *  `runTierBBatchCore`/`emptyResult`/`finalizeBatch` only ever know about Tier B's own fields. */
type TierBOnlyResult = Omit<
  TierBBatchResult,
  | "tierCQueued"
  | "tierCProcessed"
  | "tierCPersisted"
  | "tierCDeduped"
  | "tierCFailed"
  | "tierCSkipped"
  | "tierCSkippedReason"
>;

export interface TierBBatchDeps {
  workspaceRoot: string;
  logger: ILogger;
  store: IGraphStore;
  git: IGitProvider;
  knowledgeGit: IKnowledgeGitService;
  providerConfig?: EdgeResolutionProviderConfig;
  commitCap?: number;
  // --- Tier C's §9d "fold into the same pre-push composition" fields (phase1-decision-integration.md §9) ---
  llmBaseUrl?: string;
  llmApiKey?: string;
  llmModel?: string;
  tierCDailyCallCap?: number;
  tierCDailyTokenCap?: number;
  tierCWallClockMs?: number;
  tierCItemCap?: number;
  tierCLoadThreshold?: number;
  force?: boolean;
  /** `--tier-c-all` (issue #145): drains every queued Tier C item in one run. */
  tierCDrainAll?: boolean;
  /** `analyze --escalate-to-lsp --full` (typescript-cli-benchmark.md §5.3/§5.7 item 1) --
   *  pre-populates `tierBQueue` with every currently-tracked file before the batch drains it. */
  full?: boolean;
  /** `--fallback-ast`: a missing language server is then no error in the log, so `doctor` does not
   *  fail for it on top of its own check (#770). */
  fallbackAst?: boolean;
  /** Unseen-certified signatures may keep non-canary sites on their strict result; all other
   *  sites remain on Tier B. Omit to preserve the legacy all-sites Tier B behavior. */
  callResolutionCanary?: CallResolutionTierBCanaryPolicy;
}

/**
 * `analyze --escalate-to-lsp` -- the Tier B batch (phase1-decision-integration.md §8; PLAT-007
 * Tier B), with Tier C's queue drain folded into the same run (§9d). A thin wrapper around
 * `runTierBBatchCore` (Tier B's own logic, unchanged) that also drains `tierCQueue` and merges
 * its summary into the same `TierBBatchResult` -- Tier C never gets its own CLI surface (§9d's
 * "no new command" ruling).
 */
export async function runTierBBatch(
  deps: TierBBatchDeps,
): Promise<TierBBatchResult> {
  await logCallResolutionCertificationDecision(deps);
  const tierBResult = await runTierBBatchCore(deps);
  const tierC = await runTierCDrain({
    workspaceRoot: deps.workspaceRoot,
    logger: deps.logger,
    store: deps.store,
    git: deps.git,
    llmBaseUrl: deps.llmBaseUrl,
    llmApiKey: deps.llmApiKey,
    llmModel: deps.llmModel,
    dailyCallCap: deps.tierCDailyCallCap,
    dailyTokenCap: deps.tierCDailyTokenCap,
    wallClockMs: deps.tierCWallClockMs,
    itemCap: deps.tierCItemCap,
    loadThreshold: deps.tierCLoadThreshold,
    force: deps.force,
    drainAll: deps.tierCDrainAll,
  });
  return { ...tierBResult, ...tierC };
}

/** Records the trusted-artifact gate once at the batch boundary. A missing or rejected decision
 *  is visible in analyze.log and carries no skip authority, while a trusted decision lists exactly
 *  which signatures may use the deterministic canary path. */
async function logCallResolutionCertificationDecision(
  deps: TierBBatchDeps,
): Promise<void> {
  await appendAnalyzeLogLine(
    deps.workspaceRoot,
    createCallResolutionCertificationLogEvent(
      deps.callResolutionCanary?.certification,
    ),
  );
}

function createCallResolutionCertificationLogEvent(
  decision: CallResolutionCertificationDecision | undefined,
): Record<string, unknown> {
  const q1Evidence = decision
    ? getTrustedCallResolutionCertificationEvidence(
        decision,
        CALL_RESOLUTION_Q1_NAMED_IMPORT_RULE_SIGNATURE,
      )
    : undefined;
  return {
    event: ANALYZE_EVENTS.TIER_B_CALL_RESOLUTION_CERTIFICATION,
    certificationStatus: resolveCertificationStatus(decision),
    artifactSha256: decision?.artifactSha256 ?? null,
    q1RuleConfigurationSha256: q1Evidence?.ruleConfigurationSha256 ?? null,
    certifiedRuleSignatures: decision?.certifiedRuleSignatures ?? [],
    rejectionReasons: decision?.rejectionReasons ?? [
      "no certification decision was supplied",
    ],
  };
}

function resolveCertificationStatus(
  decision: CallResolutionCertificationDecision | undefined,
): "trusted" | "rejected" | "missing" {
  if (!decision) return "missing";
  if (decision.status === "missing") return "missing";
  if (decision.status === "rejected") return "rejected";
  return isCertificationDecisionTrusted(decision) ? "trusted" : "rejected";
}

const degradedLogLevel = ({ fallbackAst }: TierBBatchDeps) =>
  fallbackAst ? JSONL_LOG_LEVEL_WARN : JSONL_LOG_LEVEL_ERROR;

/**
 * Tier B's own batch logic (D1-D6), unchanged by Slice 4 apart from its name and the one-line
 * §9h queue-size addition in `finalizeBatch`. Drains the whole `tierBQueue` (D6): drops entries
 * whose file no longer exists at HEAD, skips entries whose language has no plugin yet (D4),
 * routes the rest through the D1 edge-resolution provider seam, applies any resolved cross-file
 * `calls` edges plus the incoming-edge repair prune (D3), and stages (never directly writes) the
 * queue drain + commit-cap seed for `SnapshotWorkflow`'s post-pack finalize step to commit (D5/D6:
 * both only take effect after a successful snapshot).
 */
async function runTierBBatchCore(
  deps: TierBBatchDeps,
): Promise<TierBOnlyResult> {
  const { workspaceRoot, logger, store, git, knowledgeGit } = deps;

  logger.info(ANALYZE_MESSAGES.TIER_B_STARTING);
  await appendAnalyzeLogLine(workspaceRoot, {
    event: ANALYZE_EVENTS.TIER_B_START,
  });

  const headSha = (await git.getHeadSha(workspaceRoot)) ?? null;
  const commitCapExceeded = isTierBCommitCapExceeded(store, deps.commitCap);

  if (deps.full) {
    const { filesQueued } = await queueFullTierBResync({
      workspaceRoot,
      store,
      git,
    });
    logger.info(ANALYZE_MESSAGES.TIER_B_FULL_RESYNC_QUEUED(filesQueued));
    await appendAnalyzeLogLine(workspaceRoot, {
      event: ANALYZE_EVENTS.TIER_B_FULL_RESYNC_QUEUED,
      filesQueued,
    });
  }

  const queue = readTierBQueue(store);
  if (queue.length === 0) {
    logger.info(ANALYZE_MESSAGES.TIER_B_EMPTY_QUEUE);
    await appendAnalyzeLogLine(workspaceRoot, {
      event: ANALYZE_EVENTS.TIER_B_EMPTY_QUEUE,
    });
    return emptyResult(headSha, commitCapExceeded);
  }

  const { buckets, toProcess, droppedDeleted, skippedLanguage } =
    await dispatchQueue(deps, queue);
  await logDroppedAndSkipped(workspaceRoot, droppedDeleted, skippedLanguage);

  if (toProcess.length === 0) {
    return await finalizeBatch(deps, {
      headSha,
      commitCapExceeded,
      queued: queue.length,
      droppedDeleted: droppedDeleted.length,
      skippedLanguage,
      outcome: {
        edges: [],
        filesProcessed: [],
        filesFailed: [],
        degradedLanguages: [],
        fullyDegraded: false,
        strayLanguageDegraded: false,
      },
      batchEntries: [],
      processedFiles: [],
      failedEntries: [],
      permanentFailed: [],
      skippedNotApplicable: [],
      edgesApplied: 0,
      edgesPruned: 0,
    });
  }

  const outcome = await resolveEdgesForQueue(deps, buckets);

  await logTierBFileOutcomes(workspaceRoot, outcome.filesFailed);

  if (outcome.unavailableReason) {
    await appendAnalyzeLogLine(workspaceRoot, {
      event: ANALYZE_EVENTS.TIER_B_DEGRADED,
      level: degradedLogLevel(deps),
      reason: outcome.unavailableReason,
      degradedLanguages: outcome.degradedLanguages,
    });
    logger.info(ANALYZE_MESSAGES.TIER_B_DEGRADED(outcome.unavailableReason));
  }

  // Apply whatever edges were genuinely resolved before the batch stopped -- whether it finished
  // cleanly or ended with `unavailableReason` set after real partial progress (e.g. a whole-batch
  // timeout that completed some files first, lsp-edge-provider-base.ts's `processAllFiles`). A
  // spawn/initialize failure has nothing to apply (`outcome.filesProcessed` is empty in that case,
  // same as before), but a partial timeout no longer discards edges that were already correctly
  // resolved just because the run also ended up `degraded` overall (2026-07 CLI benchmark
  // finding -- see run-tier-b-batch.unit.test.ts's timeout-preserves-partial-progress case).
  const {
    edgesApplied,
    edgesPruned,
    currentBatchEntries,
    processedFiles: currentProcessedFiles,
  } = await applyResolvedEdges(deps, outcome, headSha, toProcess);
  const processedFiles = new Set(currentProcessedFiles);
  const { failedEntries, permanentFailed, skippedNotApplicable } =
    classifyTierBFileOutcomes(
      currentBatchEntries,
      processedFiles,
      outcome.filesFailed,
    );

  const madeProgress =
    processedFiles.size > 0 ||
    edgesApplied > 0 ||
    skippedNotApplicable.length > 0;
  const zeroProgressWatchdogTripped = applyZeroProgressWatchdog(
    store,
    currentBatchEntries,
    outcome,
    madeProgress,
    failedEntries,
    permanentFailed,
    // Issue #33: files belonging to a degraded language's bucket carry an environmental signal
    // (their provider never ran), not a stuck-files signal -- so even when a *healthy* bucket's
    // zero progress trips the watchdog, the degraded bucket's files must neither advance the
    // streak nor be escalated onto permanentFailed by it.
    collectDegradedBucketFiles(buckets, outcome),
  );

  return await finalizeBatch(deps, {
    headSha,
    commitCapExceeded,
    queued: queue.length,
    droppedDeleted: droppedDeleted.length,
    skippedLanguage,
    outcome,
    batchEntries: toProcess,
    processedFiles: currentProcessedFiles,
    failedEntries,
    permanentFailed,
    skippedNotApplicable,
    edgesApplied,
    edgesPruned,
    zeroProgressWatchdogTripped,
    degradedReason: outcome.unavailableReason,
  });
}

/** Zero-progress watchdog (issue #22 split 2): counts *consecutive* batches that drained an
 *  attemptable set with zero progress, and on the Nth one declares the still-retryable remainder
 *  permanently-failed so it stops being re-attempted on every batch. This is the cross-batch
 *  complement of the per-file `retryable: false` classification: a file whose only failure signal
 *  is being cut short by the whole-batch deadline reports `retryable: true` (`lsp-edge-provider-base.ts`
 *  labels those via `deadlineExceeded`), so no per-file flag can ever retire it -- but if that
 *  file is the reason every batch trips the deadline with zero edges, the streak eventually
 *  catches it. Excludes batches that made progress (resets the streak), batches that fully
 *  degraded with every language bucket unable to run (an environment problem, not a zero-progress
 *  signal -- those keep the whole toProcess set queued as before; issue #33: a *partially*
 *  degraded batch where a healthy bucket made zero progress still counts, since the degraded
 *  bucket is unrelated to the zero-progress bucket), and batches with no non-degraded retryable
 *  remainder to escalate (nothing is being re-attempted, so there is nothing for the watchdog to
 *  retire). Absent streak in meta reads as 0.
 *
 *  Returns `true` when this batch fired the watchdog (and mutated `failedEntries`/`permanentFailed`
 *  to move the escalated entries), `false` otherwise.
 */
function applyZeroProgressWatchdog(
  store: IGraphStore,
  toProcess: TierBQueueEntry[],
  outcome: MergedEdgeResolutionOutcome,
  madeProgress: boolean,
  failedEntries: TierBQueueEntry[],
  permanentFailed: TierBQueueEntry[],
  degradedBucketFiles: ReadonlySet<string>,
): boolean {
  const streakKey = GitConstants.META_KEY_TIER_B_ZERO_PROGRESS_BATCHES;
  const currentRaw = store.meta.get(streakKey);
  const current = currentRaw ? parseInt(currentRaw, 10) || 0 : 0;

  // A batch with nothing attemptable carries no progress signal either way -- leave the streak
  // untouched rather than pretending it proves anything about the files.
  if (toProcess.length === 0) return false;

  if (madeProgress) {
    // Any real progress -- including a partial-timeout batch that completed some files before its
    // deadline tripped -- breaks the streak.
    store.meta.set(streakKey, "0");
    return false;
  }

  // Issue #33: only a *fully-degraded* batch leaves the streak untouched -- every language
  // bucket's provider couldn't run, an environment problem through no fault of the files, so it
  // can't "prove" the files are stuck. A partially-degraded batch (one bucket degraded, another
  // healthy but zero-progress) must still count: the degraded bucket is unrelated to the
  // zero-progress bucket, so it cannot blanket-suppress the escalation (ripgrep benchmark finding
  // -- the stray ruby-formula degradation was hiding the rust bucket's repeated zero progress).
  if (outcome.fullyDegraded) return false;

  // The zero-progress signal comes only from files attempted via a *healthy* provider. Files in
  // degraded-language buckets carry an environmental signal instead, so they neither count toward
  // the streak nor get escalated onto permanentFailed by it. With zero such files, the batch
  // produced no zero-progress signal (e.g. every attempted file belongs to a degraded bucket) --
  // leave the streak as-is.
  const zeroProgressRemainder = failedEntries.filter(
    (entry) => !degradedBucketFiles.has(entry.file),
  );
  if (zeroProgressRemainder.length === 0) return false;

  const next = current + 1;
  if (next < GitConstants.DEFAULT_TIER_B_ZERO_PROGRESS_MAX_BATCHES) {
    store.meta.set(streakKey, String(next));
    return false;
  }

  // Nth consecutive zero-progress batch -- the still-retryable remainder from healthy buckets is
  // declared permanently-failed: it drops out of the re-queued `failedEntries` and will be
  // stamped. Degraded-bucket files never reach here (filtered above).
  for (const entry of zeroProgressRemainder) {
    permanentFailed.push(entry);
    const index = failedEntries.indexOf(entry);
    if (index >= 0) failedEntries.splice(index, 1);
  }
  store.meta.set(streakKey, "0");
  return true;
}

/** Issue #33: the set of queued file paths that belong to a language bucket whose provider
 *  degraded (`outcome.degradedLanguages`) this batch -- the files the zero-progress watchdog must
 *  neither count nor escalate (an environmental signal, not a stuck-files signal). */
function collectDegradedBucketFiles(
  buckets: Partial<Record<TierBLanguageId, TierBQueueEntry[]>>,
  outcome: MergedEdgeResolutionOutcome,
): Set<string> {
  const files = new Set<string>();
  if (outcome.degradedLanguages.length === 0) return files;
  const degradedLanguageIds = new Set(
    outcome.degradedLanguages.map((d) => d.languageId),
  );
  for (const [languageId, entries] of Object.entries(buckets) as [
    TierBLanguageId,
    TierBQueueEntry[] | undefined,
  ][]) {
    if (
      !entries ||
      entries.length === 0 ||
      !degradedLanguageIds.has(languageId)
    ) {
      continue;
    }
    for (const entry of entries) files.add(entry.file);
  }
  return files;
}

function emptyResult(
  headSha: string | null,
  commitCapExceeded: boolean,
): TierBOnlyResult {
  return {
    kind: AnalyzeResultKind.TIER_B_BATCH,
    headSha,
    filesQueued: 0,
    filesDroppedDeleted: 0,
    filesSkippedLanguage: 0,
    filesSkippedNotApplicable: 0,
    filesProcessed: 0,
    complete: true,
    languages: [],
    filesFailed: 0,
    filesFailedPermanent: 0,
    edgesApplied: 0,
    edgesPruned: 0,
    degraded: false,
    commitCapExceeded,
  };
}

/** Splits the queue into: entries to attempt, bucketed per language (`buckets`/`toProcess` --
 *  the flattened form of the same buckets, kept for callers that only care about the total),
 *  entries whose file no longer exists at HEAD (`droppedDeleted`, checked against the working
 *  tree -- Tier B reads live files off disk for the LSP session, so "exists at HEAD" is
 *  approximated by "exists in the working tree", a documented assumption), and entries whose
 *  language has no Tier B plugin yet (`skippedLanguage`, D4). */
async function dispatchQueue(
  deps: TierBBatchDeps,
  queue: TierBQueueEntry[],
): Promise<{
  buckets: Partial<Record<TierBLanguageId, TierBQueueEntry[]>>;
  toProcess: TierBQueueEntry[];
  droppedDeleted: TierBQueueEntry[];
  skippedLanguage: TierBQueueEntry[];
}> {
  const { workspaceRoot, store } = deps;
  const existing: TierBQueueEntry[] = [];
  const droppedDeleted: TierBQueueEntry[] = [];

  for (const entry of queue) {
    if (fs.existsSync(path.join(workspaceRoot, entry.file)))
      existing.push(entry);
    else droppedDeleted.push(entry);
  }

  const { buckets, unsupported } = partitionQueueByLanguage(existing);
  // Preserve the language bucket insertion order from the original queue; prioritize only files
  // within each bucket so this policy cannot change which provider runs first.
  for (const languageId of Object.keys(buckets) as TierBLanguageId[]) {
    const entries = buckets[languageId];
    if (entries) {
      buckets[languageId] = prioritizeTierBQueueByCallResolution(
        store,
        entries,
      );
    }
  }
  return {
    buckets,
    toProcess: Object.values(buckets).flatMap((entries) => entries ?? []),
    droppedDeleted,
    skippedLanguage: unsupported,
  };
}

async function logTierBFileOutcomes(
  workspaceRoot: string,
  failures: MergedEdgeResolutionOutcome["filesFailed"],
): Promise<void> {
  for (const failure of failures) {
    await appendAnalyzeLogLine(workspaceRoot, {
      event: failure.notApplicable
        ? ANALYZE_EVENTS.TIER_B_FILE_SKIPPED_NOT_APPLICABLE
        : ANALYZE_EVENTS.TIER_B_FILE_FAILED,
      ...(failure.notApplicable ? {} : { level: JSONL_LOG_LEVEL_ERROR }),
      file: failure.file,
      reason: failure.reason,
      retryable: failure.retryable,
    });
  }
}

function classifyTierBFileOutcomes(
  toProcess: TierBQueueEntry[],
  processedFiles: ReadonlySet<string>,
  failures: MergedEdgeResolutionOutcome["filesFailed"],
): {
  failedEntries: TierBQueueEntry[];
  permanentFailed: TierBQueueEntry[];
  skippedNotApplicable: TierBQueueEntry[];
} {
  const failureByFile = new Map(
    failures.map((failure) => [failure.file, failure]),
  );
  const permanentFailed: TierBQueueEntry[] = [];
  const skippedNotApplicable: TierBQueueEntry[] = [];
  const failedEntries = toProcess.filter((entry) => {
    if (processedFiles.has(entry.file)) return false;
    const failure = failureByFile.get(entry.file);
    if (failure?.notApplicable) {
      skippedNotApplicable.push(entry);
      return false;
    }
    if (failure?.retryable === false) {
      permanentFailed.push(entry);
      return false;
    }
    return true;
  });
  return { failedEntries, permanentFailed, skippedNotApplicable };
}

async function logDroppedAndSkipped(
  workspaceRoot: string,
  droppedDeleted: TierBQueueEntry[],
  skippedLanguage: TierBQueueEntry[],
): Promise<void> {
  for (const entry of droppedDeleted) {
    await appendAnalyzeLogLine(workspaceRoot, {
      event: ANALYZE_EVENTS.TIER_B_FILE_DROPPED_DELETED,
      file: entry.file,
    });
  }
  for (const entry of skippedLanguage) {
    await appendAnalyzeLogLine(workspaceRoot, {
      event: ANALYZE_EVENTS.TIER_B_FILE_SKIPPED_LANGUAGE,
      file: entry.file,
    });
  }
}

/** Dispatches each language bucket to its registered provider and merges the outcomes (§8b/§8e;
 *  multi-language-lsp-support plan, Finding A/B/F) -- the per-language dispatch/merge itself lives
 *  in `tier-b-edge-resolution-orchestrator.ts`, this is just the Tier B batch's call site. */
async function resolveEdgesForQueue(
  deps: TierBBatchDeps,
  buckets: Partial<Record<TierBLanguageId, TierBQueueEntry[]>>,
): Promise<MergedEdgeResolutionOutcome> {
  const {
    workspaceRoot,
    logger,
    providerConfig,
    store,
    git,
    callResolutionCanary,
  } = deps;
  const project = store.projects.getFirst();
  const localQuarantines = project
    ? (store.callSiteResolutions?.getQuarantinedRuleSignatures?.(project.id) ??
      [])
    : [];
  const effectiveCanaryPolicy =
    localQuarantines.length === 0
      ? callResolutionCanary
      : {
          ...callResolutionCanary,
          quarantinedRuleSignatures: new Set([
            ...(callResolutionCanary?.quarantinedRuleSignatures ?? []),
            ...localQuarantines,
          ]),
        };
  return resolveEdgesForLanguageBuckets(buckets, {
    workspaceRoot,
    logger,
    providerConfig,
    store,
    git,
    callResolutionCanary: effectiveCanaryPolicy,
  });
}

/** Applies resolved edges (§8d): both sides resolved via `findNodeIdByNodeKey` at *current* ids
 *  (never invented, never recovered from a stale row) and deduped against the batch's own
 *  current `node_links` so a re-run after a crash never double-inserts. Also runs
 *  the incoming-edge repair prune. All under the knowledge-branch lock + store write lock, the
 *  same discipline Tier A's delta persist step uses. Also stamps `project_files`' Tier B tracking
 *  columns (typescript-cli-benchmark.md §5.3/§5.7 item 2) for every file this batch actually
 *  resolved edges for (`outcome.filesProcessed` -- never a failed/timed-out file) -- deliberately
 *  not staged behind `snapshot` (see this file's own D5/D6 doc comments), since the edges
 *  themselves already aren't staged either. */
async function applyResolvedEdges(
  deps: TierBBatchDeps,
  outcome: MergedEdgeResolutionOutcome,
  headSha: string | null,
  batchEntries: TierBQueueEntry[],
): Promise<{
  edgesApplied: number;
  edgesPruned: number;
  currentBatchEntries: TierBQueueEntry[];
  processedFiles: string[];
}> {
  const { store, knowledgeGit, workspaceRoot } = deps;
  let edgesApplied = 0;
  let edgesPruned = 0;
  let currentBatchEntries: TierBQueueEntry[] = [];
  let processedFiles: string[] = [];

  await knowledgeGit.runUnderKnowledgeLock(workspaceRoot, async () => {
    await store.withWriteLock(() => {
      const applied = store.withTransaction(() =>
        applyTierBBatchWrites(store, outcome, headSha, batchEntries),
      );
      edgesApplied = applied.edgesApplied;
      edgesPruned = applied.edgesPruned;
      currentBatchEntries = applied.currentBatchEntries;
      processedFiles = applied.processedFiles;
    });
  });

  return {
    edgesApplied,
    edgesPruned,
    currentBatchEntries,
    processedFiles,
  };
}

function applyTierBBatchWrites(
  store: IGraphStore,
  outcome: MergedEdgeResolutionOutcome,
  headSha: string | null,
  batchEntries: TierBQueueEntry[],
): {
  edgesApplied: number;
  edgesPruned: number;
  currentBatchEntries: TierBQueueEntry[];
  processedFiles: string[];
} {
  const currentBatchEntries = retainEntriesStillInTierBQueue(
    batchEntries,
    store,
  );
  const currentBatchFiles = new Set(
    currentBatchEntries.map((entry) => entry.file),
  );
  const processedFiles = outcome.filesProcessed.filter((file) =>
    currentBatchFiles.has(file),
  );
  const project = store.projects.getFirst();
  if (project && outcome.callSiteResults?.length) {
    store.callSiteResolutions?.applyTierBVerificationResults(
      project.id,
      outcome.callSiteResults,
      CALL_RESOLUTION_RULE_CONFIGURATION_SHA256,
    );
  }
  // Site-bound corrections rebuild the caller's projection. Add the other calls afterwards.
  const edgesApplied = applyAggregateCallEdges(
    store,
    outcome.edges,
    currentBatchFiles,
    project?.id,
  );
  const edgesPruned = store.graph.pruneOrphanedLinks();

  if (project) {
    for (const file of processedFiles) {
      store.files.markTierBProcessed({
        projectId: project.id,
        filePath: file,
        commitSha: headSha,
      });
    }
  }
  return { edgesApplied, edgesPruned, currentBatchEntries, processedFiles };
}

function insertCall(
  store: IGraphStore,
  sourceId: number,
  targetId: number,
  existingLinks: Set<string> | undefined,
  requireEvidence: boolean,
): boolean {
  if (store.graph.insertCallIfMissing)
    return store.graph.insertCallIfMissing(sourceId, targetId, requireEvidence);
  const key = `${sourceId}->${targetId}->${LinkTypes.CALLS}`;
  if (existingLinks?.has(key)) return false;
  existingLinks?.add(key);
  store.graph.insertLink({
    sourceNodeId: sourceId,
    targetNodeId: targetId,
    linkType: LinkTypes.CALLS,
  });
  return true;
}

function uniqueTargets(edges: MergedEdgeResolutionOutcome["edges"]) {
  const targets = new Map<string, string>();
  for (const { site, targetNodeKey } of edges) {
    if (!site) continue;
    const key = JSON.stringify([site.file, site.line, site.column]);
    const prior = targets.get(key);
    targets.set(
      key,
      prior === undefined || prior === targetNodeKey ? targetNodeKey : "",
    );
  }
  return targets;
}

function confirmedSite(
  edge: MergedEdgeResolutionOutcome["edges"][number],
  targets: Map<string, string>,
) {
  if (edge.source !== EdgeResolutionSources.LSP || !edge.site) return;
  const { file, line, column } = edge.site;
  return targets.get(JSON.stringify([file, line, column])) ===
    edge.targetNodeKey
    ? edge.site
    : undefined;
}

function applyAggregateCallEdges(
  store: IGraphStore,
  edges: MergedEdgeResolutionOutcome["edges"],
  currentBatchFiles: ReadonlySet<string>,
  projectId: number | undefined,
): number {
  let edgesApplied = 0;
  const existingLinks = store.graph.insertCallIfMissing
    ? undefined
    : new Set(
        store.graph
          .getAllLinks()
          .map(
            (link) =>
              `${link.source_node_id}->${link.target_node_id}->${link.link_type}`,
          ),
      );
  const targets = uniqueTargets(edges);
  for (const edge of edges) {
    if (!isNodeKeyInFiles(edge.sourceNodeKey, currentBatchFiles)) continue;
    const sourceId = store.graph.findNodeIdByNodeKey(edge.sourceNodeKey);
    const targetId = store.graph.findNodeIdByNodeKey(edge.targetNodeKey);
    if (sourceId === undefined || targetId === undefined) continue;
    if (
      insertCall(
        store,
        sourceId,
        targetId,
        existingLinks,
        edge.requiresCallEvidence === true,
      )
    )
      edgesApplied++;
    const site = confirmedSite(edge, targets);
    if (projectId !== undefined && site)
      store.graph.recordLspCall?.(projectId, sourceId, targetId, site);
  }
  return edgesApplied;
}

/** Symbol node keys use `<file>#<symbol>`; file-level keys are the file path alone. Git paths may
 *  themselves contain `#` (e.g. `src/C#/x.cs`), so try every separator position rather than
 *  splitting at the first one. */
function isNodeKeyInFiles(
  nodeKey: string,
  files: ReadonlySet<string>,
): boolean {
  if (files.has(nodeKey)) return true;
  for (
    let index = nodeKey.indexOf(NODE_KEY_SYMBOL_SEPARATOR);
    index !== -1;
    index = nodeKey.indexOf(NODE_KEY_SYMBOL_SEPARATOR, index + 1)
  ) {
    if (files.has(nodeKey.slice(0, index))) return true;
  }
  return false;
}

/** A batch may resolve outside the locks while delta analysis retires one of its files. Recheck
 *  both the path and queued commit before applying file-scoped state, so stale results cannot
 *  recreate project_files or re-stage obsolete work. Caller holds both queue locks. */
function retainEntriesStillInTierBQueue(
  batchEntries: TierBQueueEntry[],
  store: IGraphStore,
): TierBQueueEntry[] {
  const activeByFile = new Map(
    readTierBQueue(store).map((entry) => [entry.file, entry]),
  );
  return batchEntries.filter(
    (entry) => activeByFile.get(entry.file)?.commitSha === entry.commitSha,
  );
}

function summarizeLanguages(
  args: FinalizeArgs,
  processed: string[],
  isRetired: (file: string) => boolean,
) {
  const done = new Set(processed);
  const failures = new Map(
    args.outcome.filesFailed.map((failure) => [failure.file, failure]),
  );
  const reasons = new Map<string, string>(
    args.outcome.degradedLanguages.map(({ languageId, reason }) => [
      languageId,
      reason,
    ]),
  );
  const summaries = new Map<
    string,
    { languageId: string; filesProcessed: number; reason?: string }
  >();
  const reasonFor = (file: string, isSupported: boolean) => {
    const failure = failures.get(file);
    // Nothing is missing when the project itself leaves the file out, or when it is gone.
    if (done.has(file) || failure?.notApplicable || isRetired(file))
      return undefined;
    if (!isSupported) return ANALYZE_MESSAGES.TIER_B_UNSUPPORTED;
    return failure?.reason ?? ANALYZE_MESSAGES.TIER_B_UNPROCESSED;
  };
  for (const { file } of [...args.batchEntries, ...args.skippedLanguage]) {
    const language = dispatchTierBLanguage(file);
    const languageId = language ?? (path.extname(file) || path.basename(file));
    const summary = summaries.get(languageId) ?? {
      languageId,
      filesProcessed: 0,
      reason: reasons.get(languageId),
    };
    if (done.has(file)) summary.filesProcessed++;
    summary.reason ??= reasonFor(file, language !== undefined);
    summaries.set(languageId, summary);
  }
  return [...summaries.values()];
}

interface FinalizeArgs {
  headSha: string | null;
  commitCapExceeded: boolean;
  queued: number;
  droppedDeleted: number;
  skippedLanguage: TierBQueueEntry[];
  outcome: MergedEdgeResolutionOutcome;
  batchEntries: TierBQueueEntry[];
  processedFiles: string[];
  failedEntries: TierBQueueEntry[];
  permanentFailed: TierBQueueEntry[];
  skippedNotApplicable: TierBQueueEntry[];
  edgesApplied: number;
  edgesPruned: number;
  zeroProgressWatchdogTripped?: boolean;
  degradedReason?: string;
}

/** Stages the pending-finalize record (D5/D6: queue drain + commit-cap seed only take effect
 *  after `SnapshotWorkflow`'s next successful pack) and writes the summary JSONL line. */
async function finalizeBatch(
  deps: TierBBatchDeps,
  args: FinalizeArgs,
): Promise<TierBOnlyResult> {
  const { workspaceRoot, logger, store, knowledgeGit } = deps;
  const {
    headSha,
    outcome,
    batchEntries,
    processedFiles: resolvedFiles,
    failedEntries: initialFailedEntries,
    permanentFailed: initialPermanentFailed,
    skippedNotApplicable: initialSkippedNotApplicable,
  } = args;
  let failedEntries = initialFailedEntries;
  let permanentFailed = initialPermanentFailed;
  let skippedNotApplicable = initialSkippedNotApplicable;
  let processed = resolvedFiles;
  let isRetired = (_file: string) => false;

  if (headSha) {
    await knowledgeGit.runUnderKnowledgeLock(workspaceRoot, async () => {
      await store.withWriteLock(() => {
        const currentBatchEntries = retainEntriesStillInTierBQueue(
          batchEntries,
          store,
        );
        const currentBatchFiles = new Set(
          currentBatchEntries.map((entry) => entry.file),
        );
        const currentEntriesByFile = new Map(
          currentBatchEntries.map((entry) => [entry.file, entry]),
        );
        const isCurrentEntry = (entry: TierBQueueEntry): boolean =>
          currentEntriesByFile.get(entry.file)?.commitSha === entry.commitSha;
        failedEntries = initialFailedEntries.filter(isCurrentEntry);
        permanentFailed = initialPermanentFailed.filter(isCurrentEntry);
        skippedNotApplicable =
          initialSkippedNotApplicable.filter(isCurrentEntry);
        const currentTerminalEntries = [
          ...permanentFailed,
          ...skippedNotApplicable,
        ];
        const project = store.projects.getFirst();
        if (project) {
          for (const entry of currentTerminalEntries) {
            store.files.markTierBProcessed({
              projectId: project.id,
              filePath: entry.file,
              commitSha: headSha,
            });
          }
        }

        processed = resolvedFiles.filter((file) => currentBatchFiles.has(file));
        const batchFiles = new Set(args.batchEntries.map(({ file }) => file));
        isRetired = (file) =>
          batchFiles.has(file) && !currentBatchFiles.has(file);
        const pending: PendingTierBBatch = {
          headSha,
          remainingQueue: failedEntries,
        };
        store.meta.set(
          GitConstants.META_KEY_TIER_B_BATCH_PENDING,
          JSON.stringify(pending),
        );
      });
    });
  }

  const filesProcessed = processed.length;
  const languages = summarizeLanguages(args, processed, isRetired);
  const complete =
    !outcome.degradedLanguages.length &&
    languages.every((language) => !language.reason);
  // Not gated on `outcome.unavailableReason` -- a partial timeout can still have genuinely
  // processed files before it tripped (`processAllFiles`'s deadline handling), and those files'
  // edges were just applied above by `applyResolvedEdges`, so the reported count must match.
  await appendAnalyzeLogLine(workspaceRoot, {
    event: ANALYZE_EVENTS.TIER_B_SUMMARY,
    ...(outcome.unavailableReason ? { level: degradedLogLevel(deps) } : {}),
    headSha,
    filesQueued: args.queued,
    filesDroppedDeleted: args.droppedDeleted,
    filesSkippedLanguage: args.skippedLanguage.length,
    filesSkippedNotApplicable: skippedNotApplicable.length,
    filesProcessed,
    languages,
    complete,
    filesFailed: failedEntries.length,
    filesFailedPermanent: permanentFailed.length,
    edgesApplied: args.edgesApplied,
    edgesPruned: args.edgesPruned,
    degraded: Boolean(outcome.unavailableReason),
    degradedLanguages: outcome.degradedLanguages,
    strayLanguageDegraded: outcome.strayLanguageDegraded,
    fullyDegraded: outcome.fullyDegraded,
    zeroProgressWatchdogTripped: args.zeroProgressWatchdogTripped,
    commitCapExceeded: args.commitCapExceeded,
  });
  logger.info(
    ANALYZE_MESSAGES.TIER_B_SUMMARY(
      filesProcessed,
      args.edgesApplied,
      permanentFailed.length,
      skippedNotApplicable.length,
      complete,
    ),
  );

  return {
    kind: AnalyzeResultKind.TIER_B_BATCH,
    headSha,
    filesQueued: args.queued,
    filesDroppedDeleted: args.droppedDeleted,
    filesSkippedLanguage: args.skippedLanguage.length,
    filesSkippedNotApplicable: skippedNotApplicable.length,
    filesProcessed,
    languages,
    complete,
    filesFailed: failedEntries.length,
    filesFailedPermanent: permanentFailed.length,
    edgesApplied: args.edgesApplied,
    edgesPruned: args.edgesPruned,
    degraded: Boolean(outcome.unavailableReason),
    degradedReason: args.degradedReason,
    degradedLanguages:
      outcome.degradedLanguages.length > 0
        ? outcome.degradedLanguages
        : undefined,
    strayLanguageDegraded: outcome.strayLanguageDegraded,
    fullyDegraded: outcome.fullyDegraded,
    zeroProgressWatchdogTripped: args.zeroProgressWatchdogTripped,
    commitCapExceeded: args.commitCapExceeded,
  };
}

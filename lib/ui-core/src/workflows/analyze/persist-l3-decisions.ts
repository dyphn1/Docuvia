import {
  GitConstants,
  docuviaFactory,
  TOKENS,
  DocuviaError,
  ErrorCodes,
  NotAttachedReasons,
  type IGraphStore,
  type NotAttachedReason,
  type ILogger,
  type L3DecisionSource,
  type L3NodeRow,
} from "@workspace/contracts";
import { ANALYZE_EVENTS } from "./analyze-messages.js";
import { ANALYZE_MESSAGES } from "./analyze-messages.js";
import { appendAnalyzeLogLine } from "./analyze-log-writer.js";
import { findAnchorContradictions } from "./check-l3-contradictions.js";
import { captureAnchorRanges } from "./capture-anchor-ranges.js";
import { resolveDbPath } from "../../utils/resolve-db-path.js";
import { resolveAnchorL2NodeId, toNodeKey } from "./anchor-resolution.js";
import type { CollectedFile } from "./decision-extraction.js";
import type { ExtractedDecision } from "./analyze-result.js";

/**
 * Writes `decisions` through to `l3_nodes` (phase1-decision-integration.md §3, PLAT-007 Tier C
 * point 1) -- shared by both `AnalyzeWorkflow`'s LLM-extraction path and the `--agent-authored`
 * write path (`run-agent-authored-write.ts`, issue #42). Resolves the `NOT NULL` `l2_node_id`
 * anchor via `resolveAnchorL2NodeId`; when it can't be resolved (empty/not-yet-ingested graph),
 * persists nothing and warns rather than inventing a synthetic L2 node — decisions are still
 * returned to the caller either way, and this never throws (a missing local database is a
 * legitimate, expected precondition here, not a failure of the extraction itself). Standalone
 * (not an `AnalyzeWorkflow` method), mirroring how `resolveAnchorL2NodeId`/`collectSourceFiles`/
 * `toNodeKey` are already standalone functions this workflow calls into rather than private
 * methods.
 */
export async function persistDecisions(deps: {
  workspaceRoot: string;
  logger: ILogger;
  resolvedTargetPath: string;
  files: CollectedFile[];
  decisions: ExtractedDecision[];
  /** `l3_nodes.source` to stamp on every newly-inserted row this call produces. */
  source: L3DecisionSource;
  extractionModel: string | null;
  /** Explicit `commitSha` override -- when omitted (every caller before issue #42's flush step),
   *  `upsertDecisions` resolves it itself via `git.getHeadSha()` (workspace HEAD at persist time),
   *  unchanged from before. `run-flush-staged-l3.ts` is the one caller that must pass this
   *  explicitly: it stamps the *exact* commit that triggered the flush (structurally the same
   *  value as `HEAD` at that moment, but explicit here for clarity/testability rather than
   *  implicit "whatever HEAD happens to be when the DB write executes"). */
  commitSha?: string;
  /**
   * Issue #68's flush-path writer-side enhancements, grouped as one explicit opt-in object
   * rather than loose booleans: both need this function's internal state (the resolved anchor,
   * the opened store, the triggering commit sha), and both exist for exactly one caller today
   * (`run-flush-staged-l3.ts`). Omitted = plain persist, byte-identical inputs/behavior for
   * every other caller.
   */
  writerEnhancements?: {
    /** Deterministic contradiction warning against live same-anchor decisions before writing. Warn-only, never blocks. */
    warnOnAnchorContradictions: boolean;
    /** Capture the writing commit's diff hunks as region anchors, stamped on freshly-inserted rows. */
    captureAnchorRanges: boolean;
  };
}): Promise<{
  persisted: number;
  deduped: number;
  /** `true` when this call hit the §3b no-graph-to-attach path (db missing, no project row, or
   *  no L2 anchor resolvable) and persisted nothing -- the caller can distinguish "genuinely
   *  written" from "swallowed skip" without re-deriving the graph state itself. The flush path
   *  (`run-flush-staged-l3.ts`) surfaces this as a loud "run `docuvia init`" nudge (issue #57). */
  noGraphToAttach: boolean;
  /** Which no-graph-to-attach case was hit (#557); `null` when the decisions were attached. */
  notAttachedReason: NotAttachedReason | null;
  /** The decisions are in local.db, but could not be saved to the knowledge branch. */
  isOnlyLocal?: true;
}> {
  const {
    workspaceRoot,
    logger,
    resolvedTargetPath,
    files,
    decisions,
    source,
    extractionModel,
    commitSha,
  } = deps;
  if (decisions.length === 0)
    return {
      persisted: 0,
      deduped: 0,
      noGraphToAttach: false,
      notAttachedReason: null,
    };

  const store = await openStoreForPersist(workspaceRoot, logger);
  if (store === null) return notAttached(NotAttachedReasons.NO_GRAPH);

  try {
    const project = store.projects.getFirst();
    if (!project) {
      await warnNoGraphToAttach(workspaceRoot, logger);
      return notAttached(NotAttachedReasons.NO_GRAPH);
    }

    const anchorL2NodeId = resolveAnchorL2NodeId(
      store,
      workspaceRoot,
      resolvedTargetPath,
      files,
    );
    if (anchorL2NodeId === undefined) {
      await warnNoGraphToAttach(workspaceRoot, logger);
      return notAttached(NotAttachedReasons.ANCHOR_NOT_IN_GRAPH);
    }

    if (deps.writerEnhancements?.warnOnAnchorContradictions) {
      warnAnchorContradictions(
        store.l3.getByL2NodeId(anchorL2NodeId),
        decisions,
        logger,
      );
    }

    const counts = await upsertDecisions({
      workspaceRoot,
      store,
      projectId: project.id,
      anchorL2NodeId,
      files,
      decisions,
      source,
      extractionModel,
      commitSha,
      captureAnchorRanges:
        deps.writerEnhancements?.captureAnchorRanges === true,
    });

    await appendAnalyzeLogLine(workspaceRoot, {
      event: ANALYZE_EVENTS.FOCUSED_PERSISTED,
      persisted: counts.persisted,
      deduped: counts.deduped,
    });

    const isOnlyLocal = !(await saveOnKnowledgeBranch(
      workspaceRoot,
      store,
      logger,
    ));

    return {
      ...counts,
      noGraphToAttach: false,
      notAttachedReason: null,
      ...(isOnlyLocal ? { isOnlyLocal: true as const } : {}),
    };
  } finally {
    await store.close();
  }
}

/** Decisions exist nowhere else, so they must outlive `.docuvia/` from now on, not from the next
 *  snapshot (#730). They are safe in local.db: a failure here is no reason to fail the write. */
async function saveOnKnowledgeBranch(
  workspaceRoot: string,
  store: IGraphStore,
  logger: ILogger,
): Promise<boolean> {
  try {
    const knowledgeGit = docuviaFactory.resolve(TOKENS.KnowledgeGitService, {
      logger,
    });
    await knowledgeGit.saveDecisions?.(
      workspaceRoot,
      store.l3.getAllExportable().map((row) => ({
        row,
        nodeKey: store.graph.getNodeKeyById?.(row.l2_node_id),
      })),
    );
    return true;
  } catch (error) {
    logger.warn(ANALYZE_MESSAGES.DECISIONS_NOT_SAVED, {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

/** The issue #68 writer-side check: log a warning per deterministic contradiction between the
 *  incoming decisions and live rows on the same anchor. A separate function purely to keep
 *  `persistDecisions` under its complexity budget. */
function warnAnchorContradictions(
  existingRows: L3NodeRow[],
  decisions: ExtractedDecision[],
  logger: ILogger,
): void {
  for (const hit of findAnchorContradictions(existingRows, decisions)) {
    logger.warn(
      ANALYZE_MESSAGES.L3_ANCHOR_CONTRADICTION(
        hit.stagedTitle,
        hit.existingSource,
        hit.existingCommitHash,
      ),
      {
        stagedTitle: hit.stagedTitle,
        existingId: hit.existingId,
        existingTitle: hit.existingTitle,
        existingSource: hit.existingSource,
        existingCommitHash: hit.existingCommitHash,
      },
    );
  }
}

/** Opens the store for the persist step; a missing/unopenable local database is the §3b
 *  empty-graph precondition (warn + skip), not a failure of the extraction itself. */
async function openStoreForPersist(
  workspaceRoot: string,
  logger: ILogger,
): Promise<IGraphStore | null> {
  const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
  try {
    return await openStore({
      dbPath: resolveDbPath(workspaceRoot),
      readonly: false,
    });
  } catch (err) {
    if (err instanceof DocuviaError && err.code === ErrorCodes.DB_OPEN_FAILED) {
      await warnNoGraphToAttach(workspaceRoot, logger);
      return null;
    }
    throw err;
  }
}

/** The first pass over the decisions only notes where it starts. This one needs a pass that
 *  compares. */
function startJudging(store: IGraphStore, commitSha: string | null): void {
  const key = GitConstants.META_KEY_VALIDITY_JUDGED_SHA;
  if (commitSha && !store.meta.get(key)) store.meta.set(key, commitSha);
}

/** The §3c content-hash upsert loop — every decision lands as a new row or an occurrence bump. */
async function upsertDecisions(deps: {
  workspaceRoot: string;
  store: IGraphStore;
  projectId: number;
  anchorL2NodeId: number;
  files: CollectedFile[];
  decisions: ExtractedDecision[];
  source: L3DecisionSource;
  extractionModel: string | null;
  /** See `persistDecisions`'s doc comment on this field. */
  commitSha?: string;
  /** See `persistDecisions`'s doc comment on this field. */
  captureAnchorRanges: boolean;
}): Promise<{ persisted: number; deduped: number }> {
  const {
    workspaceRoot,
    store,
    projectId,
    anchorL2NodeId,
    files,
    decisions,
    source,
    extractionModel,
  } = deps;
  const resolvedCommitSha =
    deps.commitSha ??
    (await docuviaFactory
      .resolve(TOKENS.GitProvider)
      .getHeadSha(workspaceRoot)) ??
    null;
  const sourceFiles = files.map((f) => toNodeKey(f.relativePath));

  // Issue #68: capture the writing commit's diff hunks as region anchors, once per call (the
  // ranges describe the commit's change, identical for every decision in this group). Null on
  // a null sha or capture failure -- stored as "unknown region", never fabricated.
  const anchorRanges = deps.captureAnchorRanges
    ? await captureAnchorRanges({
        git: docuviaFactory.resolve(TOKENS.GitProvider),
        parser: docuviaFactory.resolve(TOKENS.AstProcessor),
        workspaceRoot,
        commitSha: resolvedCommitSha,
        sourceFiles,
      })
    : null;

  if (anchorRanges?.length) startJudging(store, resolvedCommitSha);

  let persisted = 0;
  let deduped = 0;
  for (const decision of decisions) {
    const result = store.l3.upsertDecision({
      projectId,
      l2NodeId: anchorL2NodeId,
      title: decision.title,
      content: decision.content,
      nodeType: decision.nodeType,
      confidence: decision.confidence,
      commitSha: resolvedCommitSha,
      extractionModel,
      sourceFiles,
      source,
      // Omitted entirely when capture is off, so callers not opting in keep byte-identical
      // upsert inputs (and the column stays NULL = "unknown region").
      ...(deps.captureAnchorRanges ? { anchorRanges } : {}),
    });
    if (result.deduped) deduped++;
    else persisted++;
  }

  return { persisted, deduped };
}

function notAttached(reason: NotAttachedReason): {
  persisted: number;
  deduped: number;
  noGraphToAttach: boolean;
  notAttachedReason: NotAttachedReason;
} {
  return {
    persisted: 0,
    deduped: 0,
    noGraphToAttach: true,
    notAttachedReason: reason,
  };
}

async function warnNoGraphToAttach(
  workspaceRoot: string,
  logger: ILogger,
): Promise<void> {
  logger.warn(ANALYZE_MESSAGES.NO_GRAPH_TO_ATTACH);
  await appendAnalyzeLogLine(workspaceRoot, {
    event: ANALYZE_EVENTS.FOCUSED_PERSIST_SKIPPED,
    message: ANALYZE_MESSAGES.NO_GRAPH_TO_ATTACH,
  });
}

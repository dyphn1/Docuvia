import {
  docuviaFactory,
  TOKENS,
  type IGitProvider,
  type IGraphStore,
  type IKnowledgeGitService,
  type ILogger,
  type EdgeResolutionProviderConfig,
  CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX,
  CallsProjectionCallerPolicies,
  DEFAULT_CALLS_PROJECTION_CALLER_POLICY,
} from "@workspace/contracts";
import { GitConstants, parseSourceTrailer } from "@workspace/contracts";
import { ANALYZE_EVENTS, ANALYZE_MESSAGES } from "./analyze-messages.js";
import { appendAnalyzeLogLine } from "./analyze-log-writer.js";
import {
  AnalyzeResultKind,
  type AnalyzeResult,
  type ExtractedDecision,
} from "./analyze-result.js";
import { isGraphComplete } from "../../utils/resolve-graph-freshness.js";
import { listDirtyFiles } from "../../utils/resolve-dirty-worktree.js";
import { resolveDbPath } from "../../utils/resolve-db-path.js";
import { seedProjectRow } from "../init/seed-project-row.js";
import { runFullIngestion } from "./run-full-ingestion.js";
import { runDeltaIngestion } from "./run-delta-ingestion.js";
import { runTierBBatch, type TierBBatchDeps } from "./run-tier-b-batch.js";
import { isTierBCommitCapExceeded } from "./tier-b-commit-cap.js";
import { runAgentAuthoredWrite } from "./run-agent-authored-write.js";
import { runFlushStagedL3 } from "./run-flush-staged-l3.js";
import { loadShippedQ1NamedImportCertificationArtifact } from "./call-resolution-certification.js";

function isAlreadyIngestedHead(
  headSha: string | undefined,
  lastIngestedSha: string | undefined,
  options: { force?: boolean } | undefined,
): headSha is string {
  if (options?.force) return false;
  return Boolean(headSha && lastIngestedSha && headSha === lastIngestedSha);
}

/** `analyze`: brings the graph up to date, confirms calls, or writes decisions it was given. */
export class AnalyzeWorkflow {
  constructor(
    private readonly workspaceRoot: string,
    private readonly logger: ILogger,
    private readonly options?: {
      targetPath?: string;
      /** `analyze <targetPath> --agent-authored` (issue #42, roadmap items 32-34) -- when set,
       *  they are written as they are, about `targetPath`. */
      agentAuthoredDecisions?: ExtractedDecision[];
      /** `analyze --escalate-to-lsp` (PLAT-007 Tier B; phase1-decision-integration.md §8) -- a
       *  sibling mode to auto mode / focused extraction, mutually exclusive with `targetPath`. */
      escalateToLsp?: boolean;
      lspProviderConfig?: EdgeResolutionProviderConfig;
      tierBCommitCap?: number;
      /** `analyze --escalate-to-lsp --full` (typescript-cli-benchmark.md §5.3/§5.7 item 1) --
       *  pre-populates `tierBQueue` with every currently-tracked file before the batch drains it.
       *  Ignored outside `escalateToLsp`. */
      full?: boolean;
      /** `--fallback-ast`. Ignored outside `escalateToLsp`. */
      fallbackAst?: boolean;
      force?: boolean;
      /** `analyze --flush-staged-l3` (issue #42, Decision 2's two-stage stage-and-flush design
       *  §8.2) -- the post-commit hook's drain of `.docuvia/pending-l3-decisions.json`. Sets none
       *  of `targetPath`/`agentAuthoredDecisions`/`escalateToLsp`, so it's checked first in
       *  `execute()`'s dispatch: the most specific/least ambiguous mode, no risk of colliding
       *  with any of the others' own dispatch conditions. */
      flushStagedL3?: boolean;
    },
  ) {}

  public async execute(): Promise<AnalyzeResult> {
    // Checked first -- sets none of targetPath/agentAuthoredDecisions/escalateToLsp, so there's
    // no ambiguity with the branches below (see the option's own doc comment above).
    if (this.options?.flushStagedL3) {
      return runFlushStagedL3({
        workspaceRoot: this.workspaceRoot,
        logger: this.logger,
      });
    }
    if (this.options?.agentAuthoredDecisions) {
      return runAgentAuthoredWrite({
        workspaceRoot: this.workspaceRoot,
        logger: this.logger,
        targetPath: this.options.targetPath!,
        decisions: this.options.agentAuthoredDecisions,
      });
    }
    if (this.options?.escalateToLsp) {
      return this.executeTierBBatch();
    }
    return this.executeAutoMode();
  }

  /** `analyze --escalate-to-lsp`'s envelope: open the store, run the Tier B batch (§8), log a
   *  run-level failure the same way `executeAutoMode` does, always close the store. Mirrors
   *  `executeAutoMode`'s open/error/close shape exactly -- see its doc comment for why the store
   *  open happens inside the try. */
  private async executeTierBBatch(): Promise<AnalyzeResult> {
    const { workspaceRoot, logger, options } = this;
    let store: IGraphStore | undefined;

    try {
      const git = docuviaFactory.resolve(TOKENS.GitProvider);
      const knowledgeGit = docuviaFactory.resolve(TOKENS.KnowledgeGitService, {
        logger,
      });
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
      store = await openStore({
        dbPath: resolveDbPath(workspaceRoot),
        readonly: false,
      });

      return await runTierBBatch(
        buildTierBBatchDeps(
          workspaceRoot,
          logger,
          store,
          git,
          knowledgeGit,
          options,
        ),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await appendAnalyzeLogLine(workspaceRoot, {
        event: ANALYZE_EVENTS.TIER_B_ERROR,
        message,
      });
      throw err;
    } finally {
      await store?.close();
    }
  }

  /**
   * No-arg `analyze` — auto mode (PLAT-007 Tier A; phase1-decision-integration.md §6). Order of
   * checks, all against one store open/close:
   *   1. Sha fast-path (§6a, "must be the first check"): `HEAD === lastIngestedSourceSha` -> noop
   *      (2026-07-24 benchmark follow-up: also checks `listDirtyFiles` purely to pick the
   *      noop message/log line -- a dirty working tree never changes this being a noop).
   *   2. Empty-graph check (no project row or no L2 nodes) -> full ingestion.
   *   3. Otherwise delta: resolve the baseline sha (`lastIngestedSourceSha`, falling back to the
   *      newest `Docuvia-Source` trailer on the knowledge branch for pre-Slice-2 workspaces, else
   *      a one-time full re-ingest) and diff it to `HEAD`.
   */
  private async executeAutoMode(): Promise<AnalyzeResult> {
    const { workspaceRoot, logger } = this;

    logger.info(ANALYZE_MESSAGES.AUTO_ANALYZING);
    await appendAnalyzeLogLine(workspaceRoot, {
      event: ANALYZE_EVENTS.AUTO_START,
    });

    // Declared outside the try so the finally can close it, but resolved/opened INSIDE the try:
    // a store-open/migration failure (DB_OPEN_FAILED — corrupted local.db, disk full) is exactly
    // the kind of realistic background-hook failure the `analyze.auto.error` line below must
    // capture, not silently rethrow past.
    let store: IGraphStore | undefined;

    try {
      const git = docuviaFactory.resolve(TOKENS.GitProvider);
      const knowledgeGit = docuviaFactory.resolve(TOKENS.KnowledgeGitService, {
        logger,
      });
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);

      // Known caveat (Slice 1 verification): opening the store with `readonly: false` on a
      // never-`init`'d workspace silently creates an empty migrated DB rather than throwing
      // `DB_OPEN_FAILED` — the empty-graph precondition below must be (and is) detected via the
      // missing-project-row/L2-count check, not a caught `DB_OPEN_FAILED`.
      store = await openStore({
        dbPath: resolveDbPath(workspaceRoot),
        readonly: false,
      });

      return await this.dispatchAutoMode(store, git, knowledgeGit);
    } catch (err) {
      // Run-level failure JSONL (phase1-decision-integration.md §6c dispatch-2b follow-up): a
      // crashing auto-mode run previously left only `process.exitCode` + stderr behind, which is
      // an invisible failure once the post-commit hook fires it in the background (no developer
      // watching stderr). Mirrors `executeDecisionExtraction`'s `analyze.focused.error` shape —
      // one event covering the whole auto-mode dispatch (store open/migration, fast-path check,
      // empty-graph check, and both `runFullIngestion`/`runDeltaIngestion`), since a failure can
      // occur before the mode is even determined.
      const message = err instanceof Error ? err.message : String(err);
      await appendAnalyzeLogLine(workspaceRoot, {
        event: ANALYZE_EVENTS.AUTO_ERROR,
        message,
      });
      throw err;
    } finally {
      await store?.close();
    }
  }

  /** The fast-path/full/delta decision tree behind `executeAutoMode`'s error/close envelope. */
  private async dispatchAutoMode(
    store: IGraphStore,
    git: IGitProvider,
    knowledgeGit: IKnowledgeGitService,
  ): Promise<AnalyzeResult> {
    const { workspaceRoot, logger } = this;

    const requiredRebuild = await this.rebuildWhenRequired(store, git);
    if (requiredRebuild) return requiredRebuild;

    const headSha = await git.getHeadSha(workspaceRoot);
    const lastIngestedSha = store.meta.get(
      GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
    );

    // §10c's commit-time nudge — checked once, uniformly across the fast-path/full/delta
    // branches below, before any of them run.
    await this.maybeLogTierBCommitCapNudge(store);

    const project = store.projects.getFirst();
    const isEmpty = !project || store.graph.count().l2Nodes === 0;

    // 1. Sha fast-path. Deliberately HEAD-sha-based
    // (§6a), not filesystem-watch-based, so it cannot see uncommitted edits by design (PLAT-007's
    // "Rejected alternatives"). The 2026-07-24 C# benchmark found the resulting silence was a UX
    // gap for a human running `analyze` interactively -- `listDirtyFiles` below only picks
    // the message/log line, it never changes the noop outcome itself.
    if (
      isAlreadyIngestedHead(headSha, lastIngestedSha, this.options) &&
      (await isGraphComplete(workspaceRoot, store, git))
    ) {
      const dirtyWorktree = (await listDirtyFiles(workspaceRoot)).length > 0;
      logger.info(
        dirtyWorktree
          ? ANALYZE_MESSAGES.AUTO_NOOP_DIRTY_WORKTREE
          : ANALYZE_MESSAGES.AUTO_NOOP,
      );
      await appendAnalyzeLogLine(workspaceRoot, {
        event: ANALYZE_EVENTS.DELTA_NOOP,
        headSha,
        dirtyWorktree,
      });
      return {
        kind: AnalyzeResultKind.AUTO_DELTA_NOOP,
        headSha,
        dirtyWorktree,
      };
    }

    // 2. Empty-graph check -> hydrate-then-delta (roadmap item #11) when the knowledge branch
    // already has a hydratable snapshot paired with a stamped source sha, else the original full
    // re-parse of HEAD.
    if (isEmpty) {
      return await this.dispatchEmptyGraph(store, git, knowledgeGit, headSha);
    }

    // Non-empty graph but nothing to diff against (unborn/headless HEAD, no commits yet) —
    // an extremely unlikely combination (the graph would ordinarily only be populated via a
    // full ingestion or git hydration, both of which need at least one commit), but treated as
    // a harmless no-op rather than crashing on a `git diff` against a ref that doesn't exist.
    if (!headSha) {
      await appendAnalyzeLogLine(workspaceRoot, {
        event: ANALYZE_EVENTS.DELTA_NO_HEAD,
      });
      return {
        kind: AnalyzeResultKind.AUTO_DELTA_NOOP,
        headSha: null,
        dirtyWorktree: false,
      };
    }

    // 3. Delta — resolve the baseline sha.
    let fromSha = lastIngestedSha;
    if (!fromSha) {
      fromSha = await knowledgeGit.resolveNewestSourceTrailerSha(workspaceRoot);
    }
    if (!fromSha) {
      // Neither the meta key nor a stamped knowledge-branch commit exists — a pre-Slice-2
      // workspace whose knowledge branch (if any) predates the `Docuvia-Source` trailer, or one
      // that never ran `init`'s ingestion at all despite having L2 nodes some other way. One-time
      // full re-ingest, per §6a's fallback order.
      return await runFullIngestion({ workspaceRoot, logger, store, git });
    }

    return await runDeltaIngestion({
      workspaceRoot,
      logger,
      store,
      git,
      knowledgeGit,
      projectId: project.id,
      fromSha,
      headSha,
    });
  }

  /**
   * Step 2 of `dispatchAutoMode`'s decision tree (the empty-graph branch) -- split out purely to
   * keep that method's cyclomatic complexity under the project's ESLint budget (roadmap item
   * #11's hydrate-then-delta branch pushed it over the limit; mirrors `buildTierBBatchDeps`'s
   * precedent for the same reason). `headSha` is required for both `tryHydrateThenDelta`'s
   * pairing lookup and the delta ingestion itself, so it's skipped outright on an unborn/headless
   * HEAD (falls straight through to `runFullIngestion`, matching that state's pre-existing
   * behavior exactly).
   */
  private async dispatchEmptyGraph(
    store: IGraphStore,
    git: IGitProvider,
    knowledgeGit: IKnowledgeGitService,
    headSha: string | undefined,
  ): Promise<AnalyzeResult> {
    const { workspaceRoot, logger } = this;

    const hydrateThenDeltaResult = headSha
      ? await this.tryHydrateThenDelta(store, git, knowledgeGit, headSha)
      : undefined;
    if (hydrateThenDeltaResult) return hydrateThenDeltaResult;
    return await runFullIngestion({ workspaceRoot, logger, store, git });
  }

  /**
   * Roadmap item #11's hydrate-then-delta optimization: an empty `local.db` next to a knowledge
   * branch that already has data would otherwise trigger a full re-parse of HEAD
   * (`runFullIngestion`) even though the knowledge branch's own snapshot can be bulk-loaded
   * instead (`HydrationService.hydrate()` -- cheap, no re-parse) and then delta-ingested up to
   * HEAD. Resolves both halves of the pairing (the hydration commit *and* its stamped
   * `Docuvia-Source` sha) before touching `store` at all, so a resolution failure falls straight
   * through to `runFullIngestion`'s untouched, pre-existing behavior -- returns `undefined` in
   * that case (nothing hydratable yet, or the resolved commit carries no trailer to pair it
   * with).
   */
  private async tryHydrateThenDelta(
    store: IGraphStore,
    git: IGitProvider,
    knowledgeGit: IKnowledgeGitService,
    headSha: string,
  ): Promise<AnalyzeResult | undefined> {
    const { workspaceRoot, logger } = this;

    const hydrationService = docuviaFactory.resolve(TOKENS.HydrationService, {
      logger,
    });
    const knowledgeSha =
      await hydrationService.resolveHydrationCommit(workspaceRoot);
    if (!knowledgeSha) return undefined;

    const pairedSha = await resolveSourceShaForKnowledgeCommit(
      git,
      workspaceRoot,
      knowledgeSha,
    );
    if (!pairedSha) return undefined;

    // `hydrate` looks the commit up again. When the branch moved in between, it loaded another
    // snapshot than `pairedSha`, so only the commit it reports is a safe start (#651).
    const { hydrated, sourceSha: fromSha } = await hydrationService.hydrate(
      workspaceRoot,
      store,
    );
    if (!hydrated || !fromSha) return undefined;

    const project = await seedProjectRow(store.projects, git, workspaceRoot);

    if (this.needsFullRebuild(store, project.id)) {
      return await runFullIngestion({ workspaceRoot, logger, store, git });
    }

    return await runDeltaIngestion({
      workspaceRoot,
      logger,
      store,
      git,
      knowledgeGit,
      projectId: project.id,
      fromSha,
      headSha,
    });
  }

  /** `--force` (#618), or a graph built with another calls caller policy. */
  private needsFullRebuild(store: IGraphStore, projectId: number): boolean {
    if (this.options?.force) return true;
    const storedPolicy = store.meta.get(
      `${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}${projectId}`,
    );
    const interpretedPolicy =
      storedPolicy ?? CallsProjectionCallerPolicies.SCOPE_RESOLVER_V1;
    return interpretedPolicy !== DEFAULT_CALLS_PROJECTION_CALLER_POLICY;
  }

  private async rebuildWhenRequired(
    store: IGraphStore,
    git: IGitProvider,
  ): Promise<AnalyzeResult | undefined> {
    const project = store.projects.getFirst();
    if (
      !project ||
      store.graph.count().l2Nodes === 0 ||
      !this.needsFullRebuild(store, project.id)
    ) {
      return undefined;
    }

    const { workspaceRoot, logger } = this;
    logger.info("Rebuilding the whole graph", {
      forced: this.options?.force ?? false,
      projectId: project.id,
      policy: DEFAULT_CALLS_PROJECTION_CALLER_POLICY,
    });
    return await runFullIngestion({ workspaceRoot, logger, store, git });
  }

  /**
   * §10c's commit-time half of the commit-cap trigger (`doctor`'s passive backup is T4, §10c's
   * other half): a non-blocking, one-line nudge once `isTierBCommitCapExceeded` computes true —
   * fires at the moment the user could act on it (mid-workflow, could push now). Never affects
   * `dispatchAutoMode`'s return value/control flow; best-effort (a meta-store read failure here
   * degrades to a skipped nudge, never a crashed `analyze` run). No git call needed since §9m item
   * 1 moved the cap's metric to a store-persisted cumulative-bytes counter.
   */
  private async maybeLogTierBCommitCapNudge(store: IGraphStore): Promise<void> {
    const { workspaceRoot, logger } = this;
    try {
      const exceeded = isTierBCommitCapExceeded(
        store,
        this.options?.tierBCommitCap,
      );
      if (!exceeded) return;

      logger.info(ANALYZE_MESSAGES.TIER_B_CAP_NUDGE);
      await appendAnalyzeLogLine(workspaceRoot, {
        event: ANALYZE_EVENTS.TIER_B_COMMIT_CAP_NUDGE,
      });
    } catch {
      // Best-effort — the nudge is advisory only; a meta-store read failure here must never crash
      // the run.
    }
  }
}

type AnalyzeWorkflowOptions = NonNullable<
  ConstructorParameters<typeof AnalyzeWorkflow>[2]
>;

/**
 * Reads the `Docuvia-Source` trailer off the specific knowledge-branch commit
 * `tryHydrateThenDelta` resolved via `IHydrationService.resolveHydrationCommit` -- that method
 * only returns the knowledge-branch sha, not its paired source sha, so this is a second, small
 * log scan (roadmap item #11) rather than a `IHydrationService` interface change.
 */
async function resolveSourceShaForKnowledgeCommit(
  git: IGitProvider,
  workspaceRoot: string,
  knowledgeSha: string,
): Promise<string | undefined> {
  const log = await git.getCommitLog(
    workspaceRoot,
    GitConstants.KNOWLEDGE_ROOT,
    GitConstants.KNOWLEDGE_LOG_SCAN_LIMIT,
  );
  const entry = log.find((e) => e.sha === knowledgeSha);
  return entry ? parseSourceTrailer(entry.message) : undefined;
}

function buildTierBBatchDeps(
  workspaceRoot: string,
  logger: ILogger,
  store: IGraphStore,
  git: IGitProvider,
  knowledgeGit: IKnowledgeGitService,
  options: AnalyzeWorkflowOptions | undefined,
): TierBBatchDeps {
  return {
    workspaceRoot,
    logger,
    store,
    git,
    knowledgeGit,
    providerConfig: options?.lspProviderConfig,
    commitCap: options?.tierBCommitCap,
    full: options?.full,
    fallbackAst: options?.fallbackAst,
    callResolutionCanary: {
      certification: loadShippedQ1NamedImportCertificationArtifact(),
    },
    force: options?.force,
  };
}

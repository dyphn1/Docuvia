import {
  docuviaFactory,
  TOKENS,
  DocuviaError,
  ErrorCodes,
  type IGraphStore,
  type ILogger,
} from "@workspace/contracts";
import { STATUS_EVENTS, STATUS_MESSAGES } from "./status-messages.js";
import { appendStatusLogLine } from "./status-log-writer.js";
import type { StatusResult } from "./status-result.js";
import { resolveDbPath } from "../../utils/resolve-db-path.js";
import { ensureHydrated } from "../../utils/ensure-hydrated.js";
import { resolveGraphFreshness } from "../../utils/resolve-graph-freshness.js";
import { listMissingSubmodules } from "../../utils/list-missing-submodules.js";
import { listDirtyFiles } from "../../utils/resolve-dirty-worktree.js";
import { readTierCQueue } from "../analyze/tier-c-queue.js";

/**
 * The `status` workflow — opens `.docuvia/local.db` readonly and reports row counts for
 * `projects`/`l2_nodes`/`l3_nodes` (see `IGraphStore.pruneMissingFiles`'s neighbor additions,
 * `IProjectsRepo.count()`/`IGraphNodesRepo.count()`, for the schema-layer half of this).
 */
export class StatusWorkflow {
  constructor(
    private readonly workspaceRoot: string,
    private readonly logger: ILogger,
  ) {}

  public async execute(options?: {
    ignoreUncommitted?: boolean;
  }): Promise<StatusResult> {
    const { workspaceRoot, logger } = this;

    logger.info(STATUS_MESSAGES.GETTING_STATUS);
    await appendStatusLogLine(workspaceRoot, { event: STATUS_EVENTS.START });

    await ensureHydrated(workspaceRoot, logger);

    const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);

    let store;
    try {
      store = await openStore({
        dbPath: resolveDbPath(workspaceRoot),
        readonly: true,
      });
    } catch (err) {
      // GraphStore.open() throws DB_NOT_FOUND for a genuinely-missing file — rethrow as-is, with
      // only the "run docuvia init" guidance swapped in (preserving the original cause). A
      // `DB_OPEN_FAILED` is a present-but-unopenable database and must NOT be masked as "not
      // found" — its message carries the real cause (native ABI mismatch, permissions, corruption).
      if (err instanceof DocuviaError && err.code === ErrorCodes.DB_NOT_FOUND) {
        const notFound = new DocuviaError(
          ErrorCodes.DB_NOT_FOUND,
          STATUS_MESSAGES.DB_NOT_FOUND,
          err,
        );
        await appendStatusLogLine(workspaceRoot, {
          event: STATUS_EVENTS.ERROR,
          message: STATUS_MESSAGES.DB_NOT_FOUND,
        });
        throw notFound;
      }
      throw err;
    }

    try {
      const { l2Nodes, l3Nodes } = store.graph.count();
      const { totalFiles, processedFiles } = store.files.getTierBCoverage();
      const changedFiles = options?.ignoreUncommitted
        ? 0
        : (await listDirtyFiles(workspaceRoot)).length;
      const missingSubmodules = await listMissingSubmodules(workspaceRoot);
      const result: StatusResult = {
        projects: store.projects.count(),
        l2Nodes,
        l3Nodes,
        tierBFilesProcessed: processedFiles,
        tierBFilesTotal: totalFiles,
        // Issue #58: a permanently-empty Tier C queue is the exact "Tier C never backfills"
        // symptom -- surface its size alongside the other graph metrics.
        tierCQueued: readTierCQueue(store, logger).length,
        // Issue #193: see `resolveGraphFreshness` (shared with `impact` since #508 D8).
        graphFreshness: (await resolveGraphFreshness(workspaceRoot, store))
          .state,
        ...(changedFiles > 0 ? { dirtyWorktree: { changedFiles } } : {}),
        ...(missingSubmodules.length > 0 ? { missingSubmodules } : {}),
      };
      await appendStatusLogLine(workspaceRoot, {
        event: STATUS_EVENTS.SUMMARY,
        ...result,
      });
      return result;
    } finally {
      await store.close();
    }
  }
}

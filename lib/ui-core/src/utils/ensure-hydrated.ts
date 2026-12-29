import { docuviaFactory, TOKENS, type ILogger } from "@workspace/contracts";
import { resolveDbPath } from "./resolve-db-path.js";

const ENSURE_HYDRATED_REFUSED_MESSAGE =
  "ensureHydrated: automatic hydration refused; local.db left untouched (see reason)";

const ENSURE_HYDRATED_BUSY_MESSAGE =
  "Another command is updating local.db, so a newer snapshot was not loaded yet; using the current graph";

const SQLITE_BUSY = "SQLITE_BUSY";

/** Whether another process held the write lock for longer than the busy timeout. */
function isDatabaseBusy(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    const { code } = cause as { code?: unknown };
    if (typeof code === "string" && code.startsWith(SQLITE_BUSY)) return true;
  }
  return false;
}

/**
 * Staleness-check auto-trigger (STOR-002) — called by every read-path workflow (`query`,
 * `impact`, `status`, `review`) before it opens its own readonly store, so a stale or missing
 * `local.db` self-heals without the user having to remember to run `docuvia hydrate` first.
 * Cheap when already up to date (one store open/close + a git log scan, no bulk load); runs a
 * full hydration only when `IHydrationService.isStale()` says the resolved knowledge commit has
 * moved since `local.db` was last hydrated, or `local.db` doesn't exist yet.
 *
 * Best-effort: if the store can't even be opened (e.g. a permissions issue), this silently
 * returns rather than throwing — the caller's own subsequent `openStore()` call surfaces the
 * same failure as a clearer `DocuviaError` (its usual "run docuvia init" guidance for a missing
 * database, or the real cause — e.g. a native ABI mismatch — for a present-but-unopenable one)
 * so there's no value in this helper throwing its own, less-specific error first.
 */
export async function ensureHydrated(
  workspaceRoot: string,
  logger: ILogger,
): Promise<void> {
  const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);

  let store;
  try {
    store = await openStore({
      dbPath: resolveDbPath(workspaceRoot),
      readonly: false,
    });
  } catch {
    return;
  }

  try {
    const hydrationService = docuviaFactory.resolve(TOKENS.HydrationService, {
      logger,
    });
    if (await hydrationService.isStale(workspaceRoot, store)) {
      const result = await hydrationService.hydrate(workspaceRoot, store);
      if (result.refused) {
        logger.warn(ENSURE_HYDRATED_REFUSED_MESSAGE, {
          refusalReason: result.refusalReason,
        });
      }
    }
    await hydrationService.loadNewDecisions?.(workspaceRoot, store);
  } catch (error: unknown) {
    if (!isDatabaseBusy(error)) throw error;
    // Usually the analysis that follows a commit. The next command tries again (#634).
    logger.warn(ENSURE_HYDRATED_BUSY_MESSAGE);
  } finally {
    await store.close();
  }
}

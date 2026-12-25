import {
  docuviaFactory,
  TOKENS,
  DocuviaError,
  ErrorCodes,
  type IGraphStore,
  type ILogger,
} from "@workspace/contracts";
import { QUERY_EVENTS, QUERY_MESSAGES } from "./query-messages.js";
import { appendQueryLogLine } from "./query-log-writer.js";
import type { QueryResult } from "./query-result.js";
import { resolveDbPath } from "../../utils/resolve-db-path.js";
import { openWorktreeGraph } from "../../utils/open-worktree-graph.js";
import { ensureHydrated } from "../../utils/ensure-hydrated.js";

/**
 * The `query` workflow — local-first (no-LLM) natural-language + structural query, delegated
 * entirely to the Domain Core's `IQueryService` (mirrors old Docuvia's `QueryService.query`,
 * minus the LLM-based intent-extraction hop, which is out of scope for this milestone — see
 * `IQueryService.extractKeywords`'s doc comment).
 */
export class QueryWorkflow {
  constructor(
    private readonly workspaceRoot: string,
    private readonly logger: ILogger,
  ) {}

  public async execute(
    target: string,
    limit?: number,
    options?: { explainResolution?: boolean },
  ): Promise<QueryResult> {
    const { workspaceRoot, logger } = this;

    logger.info(QUERY_MESSAGES.QUERYING);
    await appendQueryLogLine(workspaceRoot, {
      event: QUERY_EVENTS.START,
      target,
    });

    await ensureHydrated(workspaceRoot, logger);

    const worktreeStore = await openWorktreeGraph(workspaceRoot, logger);
    if (worktreeStore) {
      const { result, found } = await this.answer(
        worktreeStore,
        target,
        limit,
        options,
      );
      // What was deleted on disk is only in the committed graph.
      if (found) return result;
    }

    const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
    let store;
    try {
      store = await openStore({
        dbPath: resolveDbPath(workspaceRoot),
        readonly: true,
      });
    } catch (err) {
      if (err instanceof DocuviaError && err.code === ErrorCodes.DB_NOT_FOUND) {
        await appendQueryLogLine(workspaceRoot, {
          event: QUERY_EVENTS.ERROR,
          target,
          message: QUERY_MESSAGES.DB_NOT_FOUND,
        });
        throw new DocuviaError(
          ErrorCodes.DB_NOT_FOUND,
          QUERY_MESSAGES.DB_NOT_FOUND,
          err,
        );
      }
      throw err;
    }
    return (await this.answer(store, target, limit, options)).result;
  }

  /** Answers from one graph and closes it. */
  private async answer(
    store: IGraphStore,
    target: string,
    limit: number | undefined,
    options: { explainResolution?: boolean } | undefined,
  ): Promise<{ result: QueryResult; found: boolean }> {
    const { workspaceRoot, logger } = this;
    try {
      const queryService = docuviaFactory.resolve(TOKENS.QueryService, {
        logger,
      });
      const result = options?.explainResolution
        ? queryService.query(store, target, limit, options)
        : queryService.query(store, target, limit);

      const found =
        Boolean(result.l2) || result.l3.length > 0 || Boolean(result.context);
      await appendQueryLogLine(workspaceRoot, {
        event: QUERY_EVENTS.SUMMARY,
        target,
        found,
      });

      return { result, found };
    } finally {
      await store.close();
    }
  }
}

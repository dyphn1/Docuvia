import {
  docuviaFactory,
  TOKENS,
  DocuviaError,
  ErrorCodes,
  type IGraphStore,
  type ILogger,
  type QueryOptions,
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
    options?: QueryOptions,
  ): Promise<QueryResult> {
    const { workspaceRoot, logger } = this;

    logger.info(QUERY_MESSAGES.QUERYING);
    await appendQueryLogLine(workspaceRoot, {
      event: QUERY_EVENTS.START,
      target,
    });

    await ensureHydrated(workspaceRoot, logger);

    const { store: worktreeStore, missing } = await openWorktreeGraph(
      workspaceRoot,
      target,
      logger,
      options?.isQuick,
    );
    if (worktreeStore) {
      const { result, found } = await this.answer(
        worktreeStore,
        target,
        limit,
        options,
      );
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
    const { result } = await this.answer(store, target, limit, options);
    return missing ? { ...result, uncommittedNotIncluded: missing } : result;
  }

  /** Answers from one graph and closes it. */
  private async answer(
    store: IGraphStore,
    target: string,
    limit: number | undefined,
    options: QueryOptions | undefined,
  ): Promise<{ result: QueryResult; found: boolean }> {
    const { workspaceRoot, logger } = this;
    try {
      const queryService = docuviaFactory.resolve(TOKENS.QueryService, {
        logger,
      });
      const result =
        options?.explainResolution || options?.path !== undefined
          ? queryService.query(store, target, limit, options)
          : queryService.query(store, target, limit);

      const found =
        Boolean(result.l2) || result.l3.length > 0 || Boolean(result.context);
      await appendQueryLogLine(workspaceRoot, {
        event: QUERY_EVENTS.SUMMARY,
        target,
        found,
      });

      return { result: withLimit(result, limit), found };
    } finally {
      await store.close();
    }
  }
}

/** `--limit` is about callers and callees too; what it leaves out is counted. */
function withLimit(result: QueryResult, limit: number | undefined) {
  const { context } = result;
  if (!context || limit === undefined || limit < 1) return result;
  const { incoming, outgoing } = context;
  if (incoming.length <= limit && outgoing.length <= limit) return result;
  return {
    ...result,
    context: {
      ...context,
      incoming: incoming.slice(0, limit),
      outgoing: outgoing.slice(0, limit),
      omitted: {
        incoming: Math.max(0, incoming.length - limit),
        outgoing: Math.max(0, outgoing.length - limit),
      },
    },
  };
}

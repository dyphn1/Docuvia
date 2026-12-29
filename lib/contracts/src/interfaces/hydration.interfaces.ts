import type { IGraphStore } from "./graph-store.interfaces.js";

/** Result of `IHydrationService.hydrate()` — see `docs/gitbook/adr/storage/STOR-002-sqlite-ephemeral-query-engine.md`'s Hydration Flow. */
export interface HydrationResult {
  /** `false` when there is nothing to hydrate from yet (e.g. `init` hasn't run / knowledge branch doesn't exist). */
  hydrated: boolean;
  /** The knowledge-branch commit hydrated from — the nearest-ancestor match for the current source HEAD, or the branch tip. Undefined when `hydrated` is `false`. */
  knowledgeSha?: string;
  /** The source commit of the loaded snapshot. Undefined when `hydrated` is `false`, or the snapshot does not name one. */
  sourceSha?: string;
  nodesLoaded: number;
  edgesLoaded: number;
  edgesDropped: number;
  /** Set only when hydrate() deliberately declined to run its normal destructive rebuild-not-upsert
   *  bulk load — see HydrationService.hydrate()'s guard doc comment. Absent (not `false`) in the
   *  normal case. */
  refused?: boolean;
  refusalReason?:
    | "pending-local-write"
    | "catastrophic-shrink"
    | "local-graph-newer"
    | "local-graph-changed";
}

/**
 * Docuvia-specific hydration semantics (STOR-002) built on `IGitProvider`'s raw primitives —
 * parses `graph/*.jsonl` off the resolved knowledge-branch commit and bulk-loads it into
 * `IGraphStore` via `bulkLoadGraph`.
 */
export interface IHydrationService {
  /**
   * Resolves which knowledge-branch commit corresponds to the current source `HEAD` (STOR-002's
   * "Source-Commit Lookup"): the nearest ancestor of `HEAD` among commits whose `Docuvia-Source`
   * trailer was stamped on the knowledge branch, falling back to the branch tip when no stamped
   * commit matches (e.g. all-legacy/unstamped history, or a source HEAD unrelated to any stamp).
   * `undefined` when the knowledge branch doesn't exist yet.
   */
  resolveHydrationCommit(
    cwd: string,
    branchName?: string,
  ): Promise<string | undefined>;
  /** Hydrates `store` from the resolved knowledge-branch commit and records its sha in `store.meta` for future staleness checks. A no-op (`hydrated: false`) when there's nothing to hydrate from yet. */
  hydrate(
    cwd: string,
    store: IGraphStore,
    branchName?: string,
    options?: { force?: boolean },
  ): Promise<HydrationResult>;
  /**
   * `true` when `store`'s recorded tip sha (`store.meta`) no longer matches what
   * `resolveHydrationCommit` resolves to right now — i.e. `store` needs (re-)hydrating. Note this
   * re-resolves fresh rather than comparing against the branch tip, because the correct commit to
   * hydrate from can change even when the branch tip hasn't moved (e.g. the source repo checked
   * out a different branch). `false` when there's nothing to hydrate from yet (an empty
   * `local.db` in that state isn't "stale", just uninitialized).
   */
  isStale(
    cwd: string,
    store: IGraphStore,
    branchName?: string,
  ): Promise<boolean>;
  /**
   * Records the current knowledge-branch commit in `store.meta` *without* touching `store.graph`
   * — for callers (e.g. `init`) whose local graph was just populated directly (not hydrated from
   * git) and would otherwise look "stale" to the very next `isStale()` check, since `store.meta`
   * was never set. A no-op when the knowledge branch doesn't exist yet.
   */
  markSynced(
    cwd: string,
    store: IGraphStore,
    branchName?: string,
  ): Promise<void>;
  /**
   * L3DIST-007: reads `knowledge/_l3/` off `knowledgeSha` and upserts newly-discovered cards
   * into local `l3_nodes` — the git → local.db half of the union. Shared by
   * `HydrationService.hydrate()` and `sync-knowledge` (phase2-l3-distribution.md §3 wiring).
   * The caller is responsible for the knowledge-branch lock (`runUnderKnowledgeLock`); this
   * method only acquires the store's own write lock internally.
   */
  importL3Cards(
    cwd: string,
    knowledgeSha: string,
    store: IGraphStore,
  ): Promise<{ cardsFound: number; imported: number }>;
  /** Loads the decisions that were saved on the knowledge branch since the last time, for example
   *  in another worktree, and that belong to the version that is checked out (#790). */
  loadNewDecisions?(cwd: string, store: IGraphStore): Promise<void>;
}

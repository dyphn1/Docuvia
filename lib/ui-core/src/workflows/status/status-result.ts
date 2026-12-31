import type { DirtyWorktree } from "../../utils/resolve-dirty-worktree.js";

export interface StatusResult {
  projects: number;
  l2Nodes: number;
  l3Nodes: number;
  tierBFilesProcessed: number;
  tierBFilesTotal: number;
  /** Issue #193: HEAD-vs-last-ingested freshness for agent/hook quick checks (`status` is the
   *  cheap counterpart to doctor's `post_commit_ingestion` diagnostic). `unknown` whenever the
   *  comparison cannot be made (no git provider, unborn HEAD, missing meta) -- fail-open, never
   *  a status crash. */
  graphFreshness: GraphFreshness;
  /** Issue #523: omitted when the working tree is clean or the check is turned off. */
  dirtyWorktree?: DirtyWorktree;
  /** Files whose calls may be incomplete after a change that was too large to prove them (#815). */
  unprovenFiles?: number;
  /** Issue #626: submodules that are not checked out; omitted when there are none. */
  missingSubmodules?: string[];
}

/** Freshness of the local graph relative to source HEAD (issue #193). */
export type GraphFreshness = "fresh" | "stale" | "unknown";

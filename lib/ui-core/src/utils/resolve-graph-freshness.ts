import {
  docuviaFactory,
  GitConstants,
  isDiscoverableSourceFile,
  TOKENS,
  type IGitProvider,
  type IGraphStore,
} from "@workspace/contracts";
import type { GraphFreshness } from "../workflows/status/status-result.js";

/** The three `GraphFreshness` values (issue #193), named once for every consumer. */
export const GraphFreshnessStates = {
  FRESH: "fresh",
  STALE: "stale",
  UNKNOWN: "unknown",
} as const satisfies Record<string, GraphFreshness>;

export interface ResolvedGraphFreshness {
  state: GraphFreshness;
  /** `lastIngestedSourceSha`; present whenever `state` is `fresh` or `stale`. */
  graphSourceSha?: string;
  /** Source `HEAD`; present whenever `state` is `fresh` or `stale`. */
  headSha?: string;
}

/** An empty graph can carry the sha of `HEAD`: it was shared before anything was analyzed. It is
 *  complete only when there is no source file. */
export async function isGraphComplete(
  workspaceRoot: string,
  store: IGraphStore,
  git: IGitProvider,
): Promise<boolean> {
  if (store.projects.getFirst() && store.graph.count().l2Nodes > 0) return true;
  const files = await git.listTrackedFilesWithBlobHash(workspaceRoot);
  return ![...files.keys()].some(isDiscoverableSourceFile);
}

const UNKNOWN: ResolvedGraphFreshness = { state: GraphFreshnessStates.UNKNOWN };

/**
 * Issue #193 (shared by `status` and, since #508 Phase 3 D8, `impact`): the cheap
 * HEAD-vs-last-ingested comparison. Freshness is HEAD-sha based by design (PLAT-007's rejected
 * alternatives): an uncommitted working-tree edit is not staleness, it is reported separately
 * (`resolve-dirty-worktree.ts`, #523). Fail-open to `unknown` on any
 * missing input or error -- freshness must never crash the command that asks for it.
 */
export async function resolveGraphFreshness(
  workspaceRoot: string,
  store: IGraphStore,
): Promise<ResolvedGraphFreshness> {
  try {
    if (!docuviaFactory.has(TOKENS.GitProvider)) return UNKNOWN;
    const git = docuviaFactory.resolve(TOKENS.GitProvider);
    const headSha = await git.getHeadSha(workspaceRoot);
    if (!headSha) return UNKNOWN;
    const graphSourceSha = store.meta.get(
      GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
    );
    if (!graphSourceSha) return UNKNOWN;
    return {
      state:
        graphSourceSha === headSha &&
        (await isGraphComplete(workspaceRoot, store, git))
          ? GraphFreshnessStates.FRESH
          : GraphFreshnessStates.STALE,
      graphSourceSha,
      headSha,
    };
  } catch {
    return UNKNOWN;
  }
}

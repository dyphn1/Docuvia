import type { DirtyWorktree } from "../../utils/resolve-dirty-worktree.js";
import type { LowerBoundReason } from "./resolve-impact-epistemic.js";
import type {
  BlastRadiusEntry,
  DynamicDependencyEvidence,
  DynamicEvidenceUnavailableReason,
  EpistemicLevel,
  RiskLevel,
  TierBCoverageHint,
  CallResolutionImpactBreakdown,
} from "@workspace/contracts";

/** Issue #508 Phase 3 (D8): the graph describes `graphSourceSha`, not source `HEAD`. */
export interface ImpactGraphFreshness {
  state: "stale";
  /** `lastIngestedSourceSha` -- the commit the graph was built from. */
  graphSourceSha: string;
  headSha: string;
}

/** Issue #523: uncommitted changes, which the graph does not reflect. */
export interface ImpactDirtyWorktree extends DirtyWorktree {
  /** Changed files that are the target's own or a direct dependent's; these make the result a
   *  lower bound. Empty when the answer includes them. */
  relevantFiles: string[];
  /** The answer was computed from the files on disk, uncommitted changes included. */
  included?: true;
}

export interface ImpactResult {
  blastRadius: BlastRadiusEntry[];
  /** Nothing in the graph defines the target, but `blastRadius` still calls it: it was renamed or
   *  removed, or comes from a library. */
  targetUndefined?: true;
  /** No name equals the target; the answer is for this one, which contains it. */
  matchedName?: string;
  /** Call-edge contributions are separated by certainty; existing risk totals remain compatible. */
  callResolutionBreakdown?: CallResolutionImpactBreakdown;
  /** Issue #192: an empty confirmed blast radius is UNKNOWN, never LOW (see `RiskLevels.UNKNOWN`). */
  riskLevel: RiskLevel;
  /** Issue #192/#393: omitted entirely when `exact`; present with `lower-bound` whenever static
   *  coverage is incomplete or target-relevant runtime dependency evidence exists. */
  epistemic?: EpistemicLevel;
  /** Human-readable reason attached whenever `epistemic` is lower-bound. */
  riskNote?: string;
  /** Issue #547: every reason behind a `lower-bound` result; `riskNote` is the first one. */
  lowerBoundReasons?: LowerBoundReason[];
  /** Issue #508 Phase 3 (D8): additive, omit-when-fresh. Present only when the graph is stale
   *  (`lastIngestedSourceSha` differs from `HEAD`), in which case the result is always
   *  `lower-bound` with a `riskNote` naming both shas. `unknown` freshness (no git provider, unborn
   *  HEAD, missing meta) is omitted, as `status` fails open (#193). */
  graphFreshness?: ImpactGraphFreshness;
  /** Issue #393: target-relevant runtime dependency boundaries, including bounded candidate sets
   *  and unresolved expressions. Omitted when none were observed. */
  dynamicEvidence?: DynamicDependencyEvidence[];
  /** Issue #508 Phase 2 (D1/D5): additive, omit-when-available. Present when the persisted #393
   *  evidence set is corrupt, wrong-shaped, or missing -- runtime `import()` boundaries could not
   *  be checked at all, so the result is always `lower-bound` and `dynamicEvidence` is omitted. */
  dynamicEvidenceUnavailable?: { reason: DynamicEvidenceUnavailableReason };
  /** Additive, omit-when-confident "not yet Tier B-processed" signal (see `TierBCoverageHint`'s
   *  own doc comment) -- attached only when an empty `blastRadius` might mean "never looked at"
   *  rather than "confirmed zero", computed one layer up from `ImpactService` (`ImpactWorkflow`). */
  tierBCoverage?: TierBCoverageHint;
  /** Issue #136: additive, omit-when-confident "the edge graph can't fully answer this" note --
   *  attached only when `blastRadius` is empty AND the resolved node's own file uses the
   *  docuviaFactory/TOKENS registry pattern, which the static edge graph does not model. Without
   *  it, "No dependents found / Risk level: LOW" reads as confident when registry-mediated
   *  cross-package dependents may simply be invisible to the edge model. */
  coverageNote?: string;
  /** Issue #192: partial coverage flag -- true when the edge graph is known to have incomplete
   *  Tier B coverage for this symbol's blast radius. Omitted when coverage is complete or unknown. */
  partialCoverage?: boolean;
  /** Issue #523: omitted when the working tree is clean or the check is turned off. */
  dirtyWorktree?: ImpactDirtyWorktree;
  /** Issue #626: submodules that are not checked out, so dependents in them are not listed. */
  missingSubmodules?: string[];
}

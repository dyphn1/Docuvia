import {
  EpistemicLevels,
  GitConstants,
  RiskLevels,
  type DynamicDependencyEvidence,
  type EpistemicLevel,
  type RiskLevel,
} from "@workspace/contracts";
import { IMPACT_MESSAGES } from "./impact-messages.js";
import type { ImpactDirtyWorktree } from "./impact-result.js";

/** Issue #221 P2': the target's own file's Tier A call-site resolution counters (applicable =
 *  total minus self-discarded), `undefined` when the file has no stamped stats -- which must
 *  never silently sharpen confidence, mirroring the coverage-counts convention below. */
export interface TargetFileResolution {
  resolved: number;
  applicable: number;
}

export interface ImpactEpistemicInput {
  /** Number of confirmed incoming-edge dependents. Issue #393 dynamic candidates are deliberately
   *  excluded: a possible runtime target is not evidence that the dependency definitely occurs. */
  blastRadiusCount: number;
  /** Issue #592: listed dependents that are only guesses. */
  unconfirmedCount?: number;
  /** Risk band already derived from confirmed `blastRadiusCount` -- passed through unchanged
   *  unless the confirmed result is empty (then overridden to UNKNOWN). */
  computedRiskLevel: RiskLevel;
  /** `files.getTierBCoverage()` counts; `undefined` on either side means coverage could not be
   *  read, which must never silently upgrade confidence (treated as incomplete). */
  workspaceFilesProcessed: number | undefined;
  workspaceFilesTotal: number | undefined;
  /** Issue #136 signal: the target's own file uses the docuviaFactory/TOKENS registry pattern,
   *  whose cross-package edges the static graph does not model. */
  registryMediated: boolean;
  /** Issue #221 P2' signal: see `TargetFileResolution`. Optional so existing callers keep
   *  compiling; absence degrades to the pre-existing note ladder unchanged. */
  targetFileResolution?: TargetFileResolution;
  /** Issue #393 target-relevant bounded/unresolved runtime dependency evidence. */
  dynamicEvidence?: DynamicDependencyEvidence[];
  /** Issue #508 Phase 2 (D1/D5): set when the persisted evidence could not be trusted at all;
   *  a lower-bound cause at the same rung as `dynamicEvidence`. */
  dynamicEvidenceUnavailableReason?: string;
  /** Issue #516: set only when the #217 fallback applies but the snapshot lacked call-site rows. */
  callSiteFallbackUnavailableReason?: string;
  /** Issue #508 Phase 3 (D8): set when the graph was last ingested at a commit other than HEAD --
   *  the first rung of the ladder, for empty and non-empty results alike. */
  graphStale?: { graphSourceSha: string; headSha: string };
  /** Issue #523: uncommitted changes; only `relevantFiles` make the result a lower bound. */
  dirtyWorktree?: ImpactDirtyWorktree;
  /** Issue #626: submodules that are not checked out. */
  missingSubmodules?: readonly string[];
  /** Files whose calls may be incomplete after a large change (#815). */
  unprovenFiles?: number;
}

export interface ImpactEpistemicResult {
  /** Final risk band: UNKNOWN whenever the confirmed blast radius is empty (never false-safe LOW),
   *  otherwise `computedRiskLevel` verbatim. */
  riskLevel: RiskLevel;
  /** Omitted entirely when `EXACT` (omit-when-confident convention). */
  epistemic?: EpistemicLevel;
  /** The first of `lowerBoundReasons` as text; omitted with `epistemic`. */
  riskNote?: string;
  /** Every reason the result is a lower bound, most important first (#547); omitted when exact. */
  lowerBoundReasons?: LowerBoundReason[];
}

/** Stable identifiers for the causes of a lower-bound result. */
export const LowerBoundReasonCodes = {
  GRAPH_STALE: "graph-stale",
  DIRTY_WORKTREE: "dirty-worktree",
  MISSING_SUBMODULES: "missing-submodules",
  LARGE_UPDATE: "large-update",
  PARTIAL_COVERAGE: "partial-coverage",
  REGISTRY_MEDIATED: "registry-mediated",
  CALL_SITES_UNAVAILABLE: "call-sites-unavailable",
  DYNAMIC_DEPENDENCY: "dynamic-dependency",
  UNCONFIRMED_ONLY: "unconfirmed-only",
  LOW_CALL_RESOLUTION: "low-call-resolution",
  STATIC_EDGES_ONLY: "static-edges-only",
} as const;

export interface LowerBoundReason {
  code: (typeof LowerBoundReasonCodes)[keyof typeof LowerBoundReasonCodes];
  message: string;
}

function isCoverageIncomplete(
  processed: number | undefined,
  total: number | undefined,
): boolean {
  if (processed === undefined || total === undefined) return true;
  return processed < total;
}

function dynamicRiskNote(
  dynamicEvidence: DynamicDependencyEvidence[] | undefined,
  unavailableReason: string | undefined,
): string | undefined {
  if (unavailableReason !== undefined) {
    return IMPACT_MESSAGES.RISK_NOTE_DYNAMIC_EVIDENCE_UNAVAILABLE(
      unavailableReason,
    );
  }
  if (!dynamicEvidence || dynamicEvidence.length === 0) return undefined;
  const sample = dynamicEvidence[0];
  return IMPACT_MESSAGES.RISK_NOTE_DYNAMIC_DEPENDENCY(
    dynamicEvidence.length,
    sample.sourceFile,
    sample.startLine + 1,
    sample.expression,
    sample.reason,
  );
}

function callSiteFallbackRiskNote(
  reason: string | undefined,
): string | undefined {
  return reason === undefined
    ? undefined
    : IMPACT_MESSAGES.RISK_NOTE_CALL_SITE_FALLBACK_UNAVAILABLE(reason);
}

function lowResolutionRiskNote(
  targetFileResolution: TargetFileResolution | undefined,
): string | undefined {
  if (!targetFileResolution) return undefined;
  if (
    targetFileResolution.applicable <
    GitConstants.DEFAULT_CALL_RESOLUTION_MIN_SAMPLE
  ) {
    return undefined;
  }
  const ratio = targetFileResolution.resolved / targetFileResolution.applicable;
  if (ratio >= GitConstants.DEFAULT_CALL_RESOLUTION_NOTE_THRESHOLD) {
    return undefined;
  }
  return IMPACT_MESSAGES.RISK_NOTE_EMPTY_LOW_RESOLUTION(
    targetFileResolution.resolved,
    targetFileResolution.applicable,
  );
}

function dirtyWorktreeNote(
  dirtyWorktree: ImpactDirtyWorktree | undefined,
): string | undefined {
  return dirtyWorktree?.relevantFiles.length
    ? IMPACT_MESSAGES.RISK_NOTE_DIRTY_WORKTREE(dirtyWorktree.relevantFiles)
    : undefined;
}

function missingSubmodulesNote(
  submodules: readonly string[] | undefined,
): string | undefined {
  return submodules?.length
    ? IMPACT_MESSAGES.RISK_NOTE_MISSING_SUBMODULES(submodules)
    : undefined;
}

type Candidate = [LowerBoundReason["code"], string | undefined];

function coverageNote(input: ImpactEpistemicInput): string | undefined {
  const { workspaceFilesProcessed: processed, workspaceFilesTotal: total } =
    input;
  if (!isCoverageIncomplete(processed, total)) return undefined;
  const note =
    input.blastRadiusCount === 0
      ? IMPACT_MESSAGES.RISK_NOTE_EMPTY_WITH_PARTIAL_COVERAGE
      : IMPACT_MESSAGES.RISK_NOTE_PARTIAL_COVERAGE_NON_EMPTY;
  return note(processed ?? 0, total ?? 0);
}

/** Causes that only matter when nothing confirmed was found, around the dynamic-evidence one. */
function emptyResultCandidates(
  input: ImpactEpistemicInput,
  dynamic: Candidate,
): Candidate[] {
  const unconfirmed = input.unconfirmedCount ?? 0;
  return [
    [
      LowerBoundReasonCodes.REGISTRY_MEDIATED,
      input.registryMediated
        ? IMPACT_MESSAGES.REGISTRY_MEDIATED_COVERAGE_NOTE
        : undefined,
    ],
    [
      LowerBoundReasonCodes.CALL_SITES_UNAVAILABLE,
      callSiteFallbackRiskNote(input.callSiteFallbackUnavailableReason),
    ],
    dynamic,
    [
      LowerBoundReasonCodes.UNCONFIRMED_ONLY,
      unconfirmed > 0
        ? IMPACT_MESSAGES.RISK_NOTE_UNCONFIRMED_ONLY(unconfirmed)
        : undefined,
    ],
    [
      LowerBoundReasonCodes.LOW_CALL_RESOLUTION,
      lowResolutionRiskNote(input.targetFileResolution),
    ],
    [
      LowerBoundReasonCodes.STATIC_EDGES_ONLY,
      IMPACT_MESSAGES.RISK_NOTE_EMPTY_STATIC_EDGES_ONLY,
    ],
  ];
}

/**
 * Issue #192/#393/#547: translates confirmed impact output + coverage/evidence signals into an
 * honest epistemic verdict, naming every cause that applies.
 *
 * - No confirmed dependents -> risk UNKNOWN, always lower-bound.
 * - Otherwise the earned risk band stays, and the result is a lower bound when the graph is stale
 *   (#508 D8), a relevant file has uncommitted changes (#523), Tier B coverage is partial, or runtime evidence is relevant or unavailable (#393).
 * - No cause -> exact: all epistemic fields omitted.
 */
export function resolveImpactEpistemic(
  input: ImpactEpistemicInput,
): ImpactEpistemicResult {
  const isEmpty = input.blastRadiusCount === 0;
  const dynamic: Candidate = [
    LowerBoundReasonCodes.DYNAMIC_DEPENDENCY,
    dynamicRiskNote(
      input.dynamicEvidence,
      input.dynamicEvidenceUnavailableReason,
    ),
  ];
  const candidates: Candidate[] = [
    [
      LowerBoundReasonCodes.GRAPH_STALE,
      input.graphStale &&
        IMPACT_MESSAGES.RISK_NOTE_GRAPH_STALE(
          input.graphStale.graphSourceSha,
          input.graphStale.headSha,
        ),
    ],
    [
      LowerBoundReasonCodes.DIRTY_WORKTREE,
      dirtyWorktreeNote(input.dirtyWorktree),
    ],
    [
      LowerBoundReasonCodes.MISSING_SUBMODULES,
      missingSubmodulesNote(input.missingSubmodules),
    ],
    [
      LowerBoundReasonCodes.LARGE_UPDATE,
      input.unprovenFiles
        ? IMPACT_MESSAGES.RISK_NOTE_LARGE_UPDATE(input.unprovenFiles)
        : undefined,
    ],
    [LowerBoundReasonCodes.PARTIAL_COVERAGE, coverageNote(input)],
    ...(isEmpty ? emptyResultCandidates(input, dynamic) : [dynamic]),
  ];
  const lowerBoundReasons = candidates.flatMap(([code, message]) =>
    message === undefined ? [] : [{ code, message }],
  );

  const riskLevel = isEmpty ? RiskLevels.UNKNOWN : input.computedRiskLevel;
  if (lowerBoundReasons.length === 0) return { riskLevel };
  return {
    riskLevel,
    epistemic: EpistemicLevels.LOWER_BOUND,
    riskNote: lowerBoundReasons[0].message,
    lowerBoundReasons,
  };
}

/** Issue #136's standalone `coverageNote` is kept for `--format=json` back-compat, but
 *  suppressed when the epistemic ladder already picked the registry wording as `riskNote` --
 *  emitting the same sentence twice adds nothing. */
export function pickBackCompatCoverageNote(
  registryMediated: boolean,
  riskNote: string | undefined,
): string | undefined {
  if (!registryMediated) return undefined;
  return riskNote === IMPACT_MESSAGES.REGISTRY_MEDIATED_COVERAGE_NOTE
    ? undefined
    : IMPACT_MESSAGES.REGISTRY_MEDIATED_COVERAGE_NOTE;
}

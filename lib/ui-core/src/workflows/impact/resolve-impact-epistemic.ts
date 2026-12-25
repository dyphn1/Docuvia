import {
  EpistemicLevels,
  GitConstants,
  RiskLevels,
  type DynamicDependencyEvidence,
  type EpistemicLevel,
  type RiskLevel,
} from "@workspace/contracts";
import { IMPACT_MESSAGES } from "./impact-messages.js";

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
}

export interface ImpactEpistemicResult {
  /** Final risk band: UNKNOWN whenever the confirmed blast radius is empty (never false-safe LOW),
   *  otherwise `computedRiskLevel` verbatim. */
  riskLevel: RiskLevel;
  /** Omitted entirely when `EXACT` (omit-when-confident convention). */
  epistemic?: EpistemicLevel;
  /** Human-readable reason attached whenever `epistemic` is lower-bound; omitted with it. */
  riskNote?: string;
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

/** Note selection for an empty confirmed blast radius (first match wins): partial Tier B coverage
 *  > registry-mediated dependents > explicit dynamic evidence > issue #221 P2''s low own-file
 *  resolution > the structural static-edges-only caveat. The new #393 rung is inserted only
 *  before the generic/low-confidence fallbacks, preserving the old higher-priority wording. */
function pickEmptyRiskNote(
  workspaceFilesProcessed: number | undefined,
  workspaceFilesTotal: number | undefined,
  registryMediated: boolean,
  targetFileResolution: TargetFileResolution | undefined,
  dynamicEvidence: DynamicDependencyEvidence[] | undefined,
  unavailableReason: string | undefined,
  callSiteFallbackUnavailableReason: string | undefined,
  unconfirmedCount: number,
): string {
  if (isCoverageIncomplete(workspaceFilesProcessed, workspaceFilesTotal)) {
    return IMPACT_MESSAGES.RISK_NOTE_EMPTY_WITH_PARTIAL_COVERAGE(
      workspaceFilesProcessed ?? 0,
      workspaceFilesTotal ?? 0,
    );
  }
  if (registryMediated) {
    return IMPACT_MESSAGES.REGISTRY_MEDIATED_COVERAGE_NOTE;
  }
  const callSiteNote = callSiteFallbackRiskNote(
    callSiteFallbackUnavailableReason,
  );
  if (callSiteNote) return callSiteNote;
  const dynamicNote = dynamicRiskNote(dynamicEvidence, unavailableReason);
  if (dynamicNote) return dynamicNote;
  if (unconfirmedCount > 0) {
    return IMPACT_MESSAGES.RISK_NOTE_UNCONFIRMED_ONLY(unconfirmedCount);
  }
  const resolutionNote = lowResolutionRiskNote(targetFileResolution);
  if (resolutionNote) return resolutionNote;
  return IMPACT_MESSAGES.RISK_NOTE_EMPTY_STATIC_EDGES_ONLY;
}

/**
 * Issue #192/#393: translates confirmed impact output + coverage/evidence signals into an honest
 * epistemic verdict. Dynamic candidates never turn UNKNOWN into MEDIUM by themselves: they are
 * displayed as possible dependents but the risk band is based only on confirmed dependencies.
 *
 * Decision ladder (first match wins):
 * - Stale graph (#508 D8: last ingested at a commit other than HEAD) -> lower-bound with the stale
 *   note; empty results stay UNKNOWN, non-empty ones keep the earned risk band.
 * - Zero confirmed dependents -> risk UNKNOWN, always lower-bound.
 * - Non-empty but partial workspace Tier B coverage -> keep earned risk band, lower-bound.
 * - Empty with unavailable call-site fallback data -> UNKNOWN, lower-bound with the snapshot gap.
 * - Non-empty with target-relevant dynamic evidence, or with evidence that is unavailable
 *   (#508 D1/D5: corrupt/wrong-shaped/missing) -> keep earned risk band, lower-bound.
 * - Otherwise exact: all epistemic fields omitted.
 */
export function resolveImpactEpistemic(
  input: ImpactEpistemicInput,
): ImpactEpistemicResult {
  const {
    blastRadiusCount,
    computedRiskLevel,
    workspaceFilesProcessed,
    workspaceFilesTotal,
    registryMediated,
  } = input;

  if (input.graphStale) {
    return {
      riskLevel:
        blastRadiusCount === 0 ? RiskLevels.UNKNOWN : computedRiskLevel,
      epistemic: EpistemicLevels.LOWER_BOUND,
      riskNote: IMPACT_MESSAGES.RISK_NOTE_GRAPH_STALE(
        input.graphStale.graphSourceSha,
        input.graphStale.headSha,
      ),
    };
  }

  if (blastRadiusCount === 0) {
    return {
      riskLevel: RiskLevels.UNKNOWN,
      epistemic: EpistemicLevels.LOWER_BOUND,
      riskNote: pickEmptyRiskNote(
        workspaceFilesProcessed,
        workspaceFilesTotal,
        registryMediated,
        input.targetFileResolution,
        input.dynamicEvidence,
        input.dynamicEvidenceUnavailableReason,
        input.callSiteFallbackUnavailableReason,
        input.unconfirmedCount ?? 0,
      ),
    };
  }

  if (isCoverageIncomplete(workspaceFilesProcessed, workspaceFilesTotal)) {
    return {
      riskLevel: computedRiskLevel,
      epistemic: EpistemicLevels.LOWER_BOUND,
      riskNote: IMPACT_MESSAGES.RISK_NOTE_PARTIAL_COVERAGE_NON_EMPTY(
        workspaceFilesProcessed ?? 0,
        workspaceFilesTotal ?? 0,
      ),
    };
  }

  const dynamicNote = dynamicRiskNote(
    input.dynamicEvidence,
    input.dynamicEvidenceUnavailableReason,
  );
  if (dynamicNote) {
    return {
      riskLevel: computedRiskLevel,
      epistemic: EpistemicLevels.LOWER_BOUND,
      riskNote: dynamicNote,
    };
  }

  return { riskLevel: computedRiskLevel };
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

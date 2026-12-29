import {
  CallCertainties,
  CallSiteResolutionClasses,
  CallSiteVerificationStatuses,
  SNAPSHOT_CALL_RESOLUTIONS_AVAILABILITY_META_KEY_PREFIX,
  SnapshotCallResolutionAvailabilityStates,
  type CallCertainty,
  type CallResolutionSummary,
  type IGraphStore,
  type SnapshotCallResolutionRow,
} from "@workspace/contracts";

export function isTrustedCallResolution(
  summary: CallResolutionSummary,
): boolean {
  return summary.evidenceLabel !== undefined;
}

function getConfidence(row: SnapshotCallResolutionRow): number | undefined {
  if (
    row.isStale ||
    row.resolutionClass !== CallSiteResolutionClasses.LIKELY ||
    row.confidence === null
  ) {
    return undefined;
  }
  return row.confidence;
}

function getEvidenceLabel(
  row: SnapshotCallResolutionRow,
): CallResolutionSummary["evidenceLabel"] {
  if (row.isStale) return undefined;
  if (
    row.verificationStatus === CallSiteVerificationStatuses.VERIFIED ||
    row.verificationStatus === CallSiteVerificationStatuses.CORRECTED
  ) {
    if (
      row.selectedTargetNodeKey !== null &&
      row.selectedTargetNodeKey === row.verifiedTargetNodeKey
    )
      return "tier-b-verified";
    if (row.verificationStatus === CallSiteVerificationStatuses.CORRECTED)
      return undefined;
  }
  return row.verificationStatus !== CallSiteVerificationStatuses.CONTRADICTED &&
    row.resolutionClass === CallSiteResolutionClasses.PROVEN
    ? "static-proof"
    : undefined;
}

function getCertainty(
  evidenceLabel: CallResolutionSummary["evidenceLabel"],
): CallCertainty {
  if (evidenceLabel === "tier-b-verified") return CallCertainties.VERIFIED;
  return evidenceLabel ? CallCertainties.FOUND : CallCertainties.POSSIBLE;
}

function getAlternatives(row: SnapshotCallResolutionRow): string[] {
  if (row.isStale || row.resolutionClass !== CallSiteResolutionClasses.LIKELY) {
    return [];
  }
  return [...row.candidates]
    .sort((left, right) => left.ordinal - right.ordinal)
    .filter(({ targetNodeKey }) => targetNodeKey !== row.selectedTargetNodeKey)
    .slice(0, 2)
    .map(({ targetNodeKey }) => targetNodeKey);
}

function getAmbiguousCandidates(row: SnapshotCallResolutionRow): string[] {
  if (
    row.isStale ||
    row.resolutionClass !== CallSiteResolutionClasses.AMBIGUOUS
  ) {
    return [];
  }
  return [...row.candidates]
    .sort((left, right) => left.ordinal - right.ordinal)
    .slice(0, 3)
    .map(({ targetNodeKey }) => targetNodeKey);
}

export function toCallResolutionSummary(
  row: SnapshotCallResolutionRow,
  explainResolution: boolean,
): CallResolutionSummary {
  const confidence = getConfidence(row);
  const evidenceLabel = getEvidenceLabel(row);
  const summary: CallResolutionSummary = {
    callSiteKey: row.callSiteKey,
    certainty: getCertainty(evidenceLabel),
    ...(row.isStale
      ? {}
      : {
          resolutionClass: row.resolutionClass,
          verificationStatus: row.verificationStatus,
        }),
    selectedTargetNodeKey: row.isStale ? null : row.selectedTargetNodeKey,
    ...(confidence !== undefined ? { confidence } : {}),
    ...(evidenceLabel ? { evidenceLabel } : {}),
    isStale: row.isStale,
    alternatives: getAlternatives(row),
    candidates: getAmbiguousCandidates(row),
  };
  if (explainResolution) {
    summary.evidence = row;
  }
  return summary;
}

/** The rows behind one edge. The rows of a whole project take hundreds of MB in a large one. */
function getRowsForEdge(
  store: IGraphStore,
  callerNodeKey: string,
  targetNodeKey: string,
): SnapshotCallResolutionRow[] {
  const project = store.projects.getFirst();
  if (!project) return [];
  const availability = store.meta.get(
    `${SNAPSHOT_CALL_RESOLUTIONS_AVAILABILITY_META_KEY_PREFIX}${project.id}`,
  );
  if (availability === SnapshotCallResolutionAvailabilityStates.UNAVAILABLE) {
    return [];
  }
  return (
    store.callSiteResolutions?.getForEdge?.(
      project.id,
      callerNodeKey,
      targetNodeKey,
    ) ?? []
  );
}

/** Match each local server answer to its portable call site before summarizing the edge. */
export function getCallResolutionSummariesForEdge(
  store: IGraphStore,
  callerNodeKey: string | undefined,
  targetNodeKey: string | undefined,
  explainResolution = false,
): CallResolutionSummary[] {
  if (!callerNodeKey || !targetNodeKey) return [unknownCallResolution()];
  const rows = getRowsForEdge(store, callerNodeKey, targetNodeKey);
  const keys = store.graph?.getLspCallKeys?.(callerNodeKey, targetNodeKey);
  const local = new Set(keys);
  const summaries = rows.map((row) => {
    const summary = toCallResolutionSummary(row, explainResolution);
    if (
      local.delete(row.callSiteKey) &&
      !row.isStale &&
      row.verificationStatus === CallSiteVerificationStatuses.UNVERIFIED
    ) {
      return {
        ...summary,
        certainty: CallCertainties.VERIFIED,
        evidenceLabel: "tier-b-verified" as const,
        verificationStatus: CallSiteVerificationStatuses.VERIFIED,
      };
    }
    return summary;
  });
  for (const callSiteKey of local) {
    summaries.push({
      ...unknownCallResolution(),
      callSiteKey,
      certainty: CallCertainties.VERIFIED,
      evidenceLabel: "tier-b-verified",
      verificationStatus: CallSiteVerificationStatuses.VERIFIED,
      selectedTargetNodeKey: targetNodeKey,
    });
  }
  if (summaries.length) return summaries;
  return [
    {
      ...unknownCallResolution(),
      ...(keys ? { certainty: CallCertainties.POSSIBLE } : {}),
    },
  ];
}

export function unknownCallResolution(): CallResolutionSummary {
  return {
    callSiteKey: null,
    certainty: CallCertainties.FOUND,
    selectedTargetNodeKey: null,
    isStale: false,
    alternatives: [],
    candidates: [],
  };
}

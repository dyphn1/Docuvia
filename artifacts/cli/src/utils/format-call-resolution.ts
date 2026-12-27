import type { CallResolutionSummary } from "@workspace/contracts";

/** The "Call certainty" column of `query` and `impact`. */
export function formatCallResolution(
  resolution: CallResolutionSummary,
): string {
  const { certainty, selectedTargetNodeKey: selected } = resolution;
  const target = selected ? ` → ${selected}` : "";
  const confidence =
    resolution.confidence === undefined ? "" : ` (${resolution.confidence})`;
  const candidates =
    resolution.alternatives.length > 0
      ? `; alternatives: ${resolution.alternatives.join(", ")}`
      : resolution.candidates.length > 0
        ? `; candidates: ${resolution.candidates.join(", ")}`
        : "";
  return `${certainty}${target}${confidence}${candidates}`;
}

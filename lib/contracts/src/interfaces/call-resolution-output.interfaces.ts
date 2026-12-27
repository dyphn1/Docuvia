import type {
  CallSiteResolutionClass,
  SnapshotCallResolutionRow,
  CallSiteVerificationStatus,
} from "./graph-store.interfaces.js";

/** How sure a call is, in the words that every output uses (GRPH-008). */
export const CallCertainties = {
  FOUND: "found in the code",
  VERIFIED: "verified by a language server",
  POSSIBLE: "possible",
} as const;
export type CallCertainty =
  (typeof CallCertainties)[keyof typeof CallCertainties];

/** Bounded user-facing view of one exact call site. Full stored evidence is opt-in. */
export interface CallResolutionSummary {
  callSiteKey: string | null;
  certainty: CallCertainty;
  /** Both only for a call site with a current resolution of its own. */
  resolutionClass?: CallSiteResolutionClass;
  verificationStatus?: CallSiteVerificationStatus;
  selectedTargetNodeKey: string | null;
  confidence?: number;
  evidenceLabel?: "tier-b-verified" | "static-proof";
  isStale: boolean;
  /** Likely resolutions expose at most two alternatives to their selected top result. */
  alternatives: string[];
  /** Ambiguous resolutions expose at most three candidates in resolver order. */
  candidates: string[];
  /** Complete resolver, dependency, candidate and verification record; only with explain mode. */
  evidence?: SnapshotCallResolutionRow;
}

export interface CallResolutionImpactBreakdown {
  verified: number;
  foundInCode: number;
  possible: number;
}

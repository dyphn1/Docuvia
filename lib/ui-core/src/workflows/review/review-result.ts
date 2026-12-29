import type {
  ChangeDetectionResult,
  DecisionBrief,
} from "@workspace/contracts";

/** The change-detection result, plus what the reviewer has to decide about it. */
export type ReviewResult = ChangeDetectionResult & {
  brief: DecisionBrief;
  /** Source files changed, and nobody recorded a decision about any of them since the base. */
  isWithoutDecision?: true;
};

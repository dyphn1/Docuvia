import type { IGraphStore } from "./graph-store.interfaces.js";
import type { BlastRadiusEntry, RiskLevel } from "./impact.interfaces.js";

export interface ReviewedFile {
  file: string;
  status: string;
  /** The path before a rename; the graph of the last commit knows the file by it. */
  oldFile?: string;
  unreadable?: true;
}

/**
 * File-level change-detection aggregation (Domain Core logic) — mirrors old Docuvia's
 * `ChangeDetectionService.detectChanges`: resolves each changed file to its blast radius via
 * `IImpactService`, then aggregates into an overall risk level plus a human-readable summary.
 */
export interface ChangeDetectionResult {
  baseRef: string | null;
  filesChanged: ReviewedFile[];
  affectedNodes: Array<{ file: string; impactedBy: BlastRadiusEntry[] }>;
  /** Derived from confirmed dependents only. */
  riskLevel: RiskLevel;
  /** Listed dependents that are guesses (`edgeSource` set); they never raise `riskLevel`. */
  unconfirmedCount: number;
  /** Human-readable summary — the `review` command prints this as-is. */
  analysis: string;
}

export interface IChangeDetectionService {
  detectChanges(input: {
    store: IGraphStore;
    baseRef: string | null;
    filesChanged: ReviewedFile[];
  }): ChangeDetectionResult;
}

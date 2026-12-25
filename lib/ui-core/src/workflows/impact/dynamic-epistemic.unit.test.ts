import { describe, expect, it } from "vitest";
import {
  DynamicDependencyKinds,
  DynamicDependencyStatuses,
  DynamicEvidenceUnavailableReasons,
  EpistemicLevels,
  RiskLevels,
  type DynamicDependencyEvidence,
} from "@workspace/contracts";
import { resolveImpactEpistemic } from "./resolve-impact-epistemic.js";

// TDD-SOURCE: https://github.com/dyphn1/Docuvia/issues/393
// TDD-SOURCE: issue #508 Phase 2 D1/D5 (evidence-unavailable rung)
// TDD-SOURCE: docs/gitbook/analysis/impact-benchmark-honesty-phase2.md

const evidence: DynamicDependencyEvidence = {
  sourceFile: "src/plugin-loader.ts",
  kind: DynamicDependencyKinds.DYNAMIC_IMPORT,
  expression: "`./plugins/${pluginName}`",
  startLine: 7,
  startColumn: 20,
  literalPrefix: "./plugins/",
  literalSuffix: "",
  status: DynamicDependencyStatuses.BOUNDED,
  candidatePaths: ["src/plugins/cleanup-plugin.ts"],
  reason: "bounded-local-pattern",
};

function completeCoverage() {
  return {
    workspaceFilesProcessed: 10,
    workspaceFilesTotal: 10,
    registryMediated: false,
  } as const;
}

describe("issue #393 dynamic impact epistemics", () => {
  it("keeps zero confirmed dependents UNKNOWN even when a bounded candidate is displayed", () => {
    const result = resolveImpactEpistemic({
      blastRadiusCount: 0,
      computedRiskLevel: RiskLevels.LOW,
      ...completeCoverage(),
      dynamicEvidence: [evidence],
    });

    expect(result.riskLevel).toBe(RiskLevels.UNKNOWN);
    expect(result.epistemic).toBe(EpistemicLevels.LOWER_BOUND);
    expect(result.riskNote).toContain("src/plugin-loader.ts:8");
    expect(result.riskNote).toContain("bounded-local-pattern");
    expect(result.riskNote).toContain(
      "possible targets, not confirmed runtime edges",
    );
  });

  it("marks a non-empty confirmed result lower-bound when dynamic evidence can add dependents", () => {
    const result = resolveImpactEpistemic({
      blastRadiusCount: 1,
      computedRiskLevel: RiskLevels.MEDIUM,
      ...completeCoverage(),
      dynamicEvidence: [evidence],
    });

    expect(result).toEqual({
      riskLevel: RiskLevels.MEDIUM,
      epistemic: EpistemicLevels.LOWER_BOUND,
      lowerBoundReasons: expect.any(Array),
      riskNote: expect.stringContaining("runtime dependency evidence"),
    });
  });

  it("preserves the exact result when coverage is complete and no runtime evidence exists", () => {
    expect(
      resolveImpactEpistemic({
        blastRadiusCount: 1,
        computedRiskLevel: RiskLevels.MEDIUM,
        ...completeCoverage(),
        dynamicEvidence: [],
      }),
    ).toEqual({ riskLevel: RiskLevels.MEDIUM });
  });

  it("keeps partial workspace coverage higher-priority than the dynamic-evidence note", () => {
    const result = resolveImpactEpistemic({
      blastRadiusCount: 1,
      computedRiskLevel: RiskLevels.MEDIUM,
      workspaceFilesProcessed: 5,
      workspaceFilesTotal: 10,
      registryMediated: false,
      dynamicEvidence: [evidence],
    });

    expect(result.epistemic).toBe(EpistemicLevels.LOWER_BOUND);
    expect(result.riskNote).toContain("5 of 10 workspace files");
  });

  it("[error-handling] unavailable runtime evidence keeps a non-empty confirmed result lower-bound with the reason (#508 D1)", () => {
    const result = resolveImpactEpistemic({
      blastRadiusCount: 1,
      computedRiskLevel: RiskLevels.MEDIUM,
      ...completeCoverage(),
      dynamicEvidence: [],
      dynamicEvidenceUnavailableReason:
        DynamicEvidenceUnavailableReasons.CORRUPT_JSON,
    });

    expect(result).toEqual({
      riskLevel: RiskLevels.MEDIUM,
      epistemic: EpistemicLevels.LOWER_BOUND,
      lowerBoundReasons: expect.any(Array),
      riskNote: expect.stringContaining("(corrupt-json)"),
    });
  });

  it("[error-handling] unavailable runtime evidence is named on an empty confirmed result at full coverage (#508 D5)", () => {
    const result = resolveImpactEpistemic({
      blastRadiusCount: 0,
      computedRiskLevel: RiskLevels.LOW,
      ...completeCoverage(),
      dynamicEvidenceUnavailableReason:
        DynamicEvidenceUnavailableReasons.MISSING,
    });

    expect(result.riskLevel).toBe(RiskLevels.UNKNOWN);
    expect(result.epistemic).toBe(EpistemicLevels.LOWER_BOUND);
    expect(result.riskNote).toContain("(missing)");
    expect(result.riskNote).toContain("docuvia analyze --force");
  });

  it("[error-handling] an incomplete scan keeps a full-coverage result lower-bound with its reason (#508 D5)", () => {
    const result = resolveImpactEpistemic({
      blastRadiusCount: 1,
      computedRiskLevel: RiskLevels.MEDIUM,
      ...completeCoverage(),
      dynamicEvidenceUnavailableReason:
        DynamicEvidenceUnavailableReasons.INCOMPLETE_SCAN,
    });

    expect(result.epistemic).toBe(EpistemicLevels.LOWER_BOUND);
    expect(result.riskNote).toContain(
      `(${DynamicEvidenceUnavailableReasons.INCOMPLETE_SCAN})`,
    );
  });

  it("[state-diff] partial coverage still pre-empts the evidence-unavailable note", () => {
    const result = resolveImpactEpistemic({
      blastRadiusCount: 1,
      computedRiskLevel: RiskLevels.MEDIUM,
      workspaceFilesProcessed: 5,
      workspaceFilesTotal: 10,
      registryMediated: false,
      dynamicEvidenceUnavailableReason:
        DynamicEvidenceUnavailableReasons.NOT_ARRAY,
    });

    expect(result.riskNote).toContain("5 of 10 workspace files");
  });

  it("[invalid-input] an absent unavailable reason leaves the exact ladder untouched", () => {
    expect(
      resolveImpactEpistemic({
        blastRadiusCount: 1,
        computedRiskLevel: RiskLevels.MEDIUM,
        ...completeCoverage(),
        dynamicEvidenceUnavailableReason: undefined,
      }),
    ).toEqual({ riskLevel: RiskLevels.MEDIUM });
  });
});

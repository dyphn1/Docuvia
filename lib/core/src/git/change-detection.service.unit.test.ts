import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { GraphStore } from "@workspace/schema";
import { BlastRadiusEdgeSources, RiskLevels } from "@workspace/contracts";
import { ChangeDetectionService } from "./change-detection.service.js";
import {
  IMPACT_RISK_THRESHOLDS,
  ImpactService,
} from "../impact/impact.service.js";

describe("ChangeDetectionService.detectChanges()", () => {
  let tmpDir: string;
  let store: GraphStore;
  let projectId: number;
  const changeDetection = new ChangeDetectionService();

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "docuvia-change-detection-"),
    );
    const dbPath = path.join(tmpDir, ".docuvia", "local.db");
    store = await GraphStore.open({ dbPath });
    projectId = store.projects.insert({
      name: "demo",
      repoUrl: "file:///demo",
    }).id;
  });

  afterEach(async () => {
    await store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns LOW risk with no affected nodes for an empty change set", () => {
    const result = changeDetection.detectChanges({
      store,
      baseRef: null,
      filesChanged: [],
    });

    expect(result).toMatchObject({
      baseRef: null,
      filesChanged: [],
      riskLevel: RiskLevels.LOW,
    });
    expect(result.affectedNodes).toEqual([]);
    expect(result.analysis).toContain("No local graph impact detected");
  });

  it("aggregates blast radii across changed files into a total impacted count and risk level", () => {
    const targetId = store.graph.insertNode({
      projectId,
      name: "src/a.ts",
      pathPatterns: ["src/a.ts"],
    });
    const callerId = store.graph.insertNode({
      projectId,
      name: "caller",
      pathPatterns: ["src/b.ts"],
    });
    store.graph.insertLink({
      sourceNodeId: callerId,
      targetNodeId: targetId,
      linkType: "calls",
    });

    const result = changeDetection.detectChanges({
      store,
      baseRef: "main",
      filesChanged: [{ file: "src/a.ts", status: "modified" }],
    });

    expect(result.riskLevel).toBe(RiskLevels.MEDIUM);
    expect(result.affectedNodes).toEqual([
      { file: "src/a.ts", impactedBy: [{ name: "caller", type: "module" }] },
    ]);
    expect(result.analysis).toContain(
      "Impacted nodes: 1 across 1 changed file(s).",
    );
  });

  it("surfaces L3 'why' data on an impacted node via ImpactService.getBlastRadius", () => {
    const targetId = store.graph.insertNode({
      projectId,
      name: "src/a.ts",
      pathPatterns: ["src/a.ts"],
    });
    const callerId = store.graph.insertNode({
      projectId,
      name: "caller",
      pathPatterns: ["src/b.ts"],
    });
    store.graph.insertLink({
      sourceNodeId: callerId,
      targetNodeId: targetId,
      linkType: "calls",
    });
    store.l3.upsertDecision({
      projectId,
      l2NodeId: callerId,
      title: "why caller exists",
      content: "because reasons",
      nodeType: "decision",
      confidence: 0.9,
      commitSha: null,
      extractionModel: null,
      sourceFiles: [],
    });

    const result = changeDetection.detectChanges({
      store,
      baseRef: "main",
      filesChanged: [{ file: "src/a.ts", status: "modified" }],
    });

    expect(result.affectedNodes).toEqual([
      {
        file: "src/a.ts",
        impactedBy: [
          {
            name: "caller",
            type: "module",
            why: [{ title: "why caller exists", content: "because reasons" }],
          },
        ],
      },
    ]);
  });

  it("bumps LOW risk to MEDIUM for a large diff even with zero impacted nodes", () => {
    const filesChanged = Array.from({ length: 11 }, (_, i) => ({
      file: "src/file" + i + ".ts",
      status: "modified",
    }));

    const result = changeDetection.detectChanges({
      store,
      baseRef: null,
      filesChanged,
    });

    expect(result.riskLevel).toBe(RiskLevels.MEDIUM);
  });

  it("reaches CRITICAL once the total impacted count crosses the CRITICAL threshold", () => {
    const targetId = store.graph.insertNode({
      projectId,
      name: "src/a.ts",
      pathPatterns: ["src/a.ts"],
    });
    for (let i = 0; i < IMPACT_RISK_THRESHOLDS.CRITICAL_MIN; i++) {
      const callerId = store.graph.insertNode({
        projectId,
        name: "caller" + i,
        pathPatterns: ["src/caller" + i + ".ts"],
      });
      store.graph.insertLink({
        sourceNodeId: callerId,
        targetNodeId: targetId,
        linkType: "calls",
      });
    }

    const result = changeDetection.detectChanges({
      store,
      baseRef: null,
      filesChanged: [{ file: "src/a.ts", status: "modified" }],
    });

    expect(result.riskLevel).toBe(RiskLevels.CRITICAL);
  });

  it("reports guessed dependents as unconfirmed and leaves them out of the risk level", () => {
    const guessed = Array.from(
      { length: IMPACT_RISK_THRESHOLDS.CRITICAL_MIN },
      (_, i) => ({
        name: `src/guess${i}.ts`,
        type: "module",
        edgeSource: BlastRadiusEdgeSources.LSP_FALLBACK,
      }),
    );
    const impact = new ImpactService();
    vi.spyOn(impact, "getBlastRadius").mockReturnValue([
      { name: "src/real.ts", type: "module" },
      ...guessed,
    ]);

    const result = new ChangeDetectionService(impact).detectChanges({
      store,
      baseRef: null,
      filesChanged: [{ file: "src/a.ts", status: "modified" }],
    });

    expect(result.riskLevel).toBe(RiskLevels.MEDIUM);
    expect(result.unconfirmedCount).toBe(guessed.length);
    expect(result.affectedNodes[0].impactedBy).toHaveLength(1 + guessed.length);
    expect(result.analysis).toContain(
      "Impacted nodes: 1 across 1 changed file(s).",
    );
    expect(result.analysis).toContain(`Unconfirmed: ${guessed.length}`);
  });

  it("does not raise the risk level when every dependent is a guess", () => {
    const impact = new ImpactService();
    vi.spyOn(impact, "getBlastRadius").mockReturnValue([
      {
        name: "src/guess.ts",
        type: "module",
        edgeSource: BlastRadiusEdgeSources.DYNAMIC_CANDIDATE,
      },
    ]);

    const result = new ChangeDetectionService(impact).detectChanges({
      store,
      baseRef: null,
      filesChanged: [{ file: "src/a.ts", status: "modified" }],
    });

    expect(result.riskLevel).toBe(RiskLevels.LOW);
    expect(result.unconfirmedCount).toBe(1);
  });
});

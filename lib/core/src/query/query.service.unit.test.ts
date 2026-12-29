import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { GraphStore } from "@workspace/schema";
import {
  createMockLogger,
  createPortableCallSiteKey,
  LinkTypes,
  type CallSiteResolutionRecord,
} from "@workspace/contracts";
import { QueryService } from "./query.service.js";

describe("QueryService", () => {
  let tmpDir: string;
  let store: GraphStore;
  let projectId: number;
  const queryService = new QueryService();

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-query-service-"));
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

  describe("extractKeywords()", () => {
    it("strips stop words and dedups tokens", () => {
      expect(
        queryService.extractKeywords("what is the authService for"),
      ).toEqual(["authService"]);
    });

    it("keeps identifier-ish tokens (dots/slashes/dashes) intact", () => {
      expect(queryService.extractKeywords("show src/auth-service.ts")).toEqual([
        "src/auth-service.ts",
      ]);
    });

    it("keeps a meaningful single-character token instead of dropping it as noise (roadmap-and-open-items.md item 25 — 'tier c queue' must not collapse to the same keywords as 'tier b queue')", () => {
      expect(queryService.extractKeywords("tier c queue")).toEqual([
        "tier",
        "c",
        "queue",
      ]);
    });

    it("still drops the single-letter stop words 'a' and 'i'", () => {
      expect(queryService.extractKeywords("a i test")).toEqual(["test"]);
    });
  });

  describe("getContext()", () => {
    it("returns null when the target does not resolve", () => {
      expect(queryService.getContext(store, "nope")).toBeNull();
    });

    it("returns incoming/outgoing structural edges for a resolved node, labeled by their actual relationship", () => {
      const targetId = store.graph.insertNode({
        projectId,
        name: "authService",
        pathPatterns: ["src/auth.ts"],
      });
      const callerId = store.graph.insertNode({
        projectId,
        name: "caller",
        pathPatterns: ["src/a.ts"],
      });
      const calleeId = store.graph.insertNode({
        projectId,
        name: "callee",
        pathPatterns: ["src/b.ts"],
      });
      store.graph.insertLink({
        sourceNodeId: callerId,
        targetNodeId: targetId,
        linkType: "implements",
      });
      store.graph.insertLink({
        sourceNodeId: targetId,
        targetNodeId: calleeId,
        linkType: "extends",
      });

      expect(queryService.getContext(store, "authService")).toEqual({
        incoming: [{ name: "caller", linkType: "implements" }],
        outgoing: [{ name: "callee", linkType: "extends" }],
      });
    });

    it("[regression][exact-v2] omits lexical parent and owner links from dependency context", () => {
      const ownerId = store.graph.insertNode({
        projectId,
        name: "Owner",
        pathPatterns: ["src/owner.ts"],
        nodeKey: "src/owner.ts#Owner",
      });
      const targetId = store.graph.insertNode({
        projectId,
        name: "target",
        pathPatterns: ["src/owner.ts"],
        nodeKey: "src/owner.ts#target",
      });
      const nestedId = store.graph.insertNode({
        projectId,
        name: "nested",
        pathPatterns: ["src/owner.ts"],
        nodeKey: "src/owner.ts#nested",
      });
      store.graph.insertLink({
        sourceNodeId: ownerId,
        targetNodeId: targetId,
        linkType: LinkTypes.LEXICAL_OWNER,
      });
      store.graph.insertLink({
        sourceNodeId: targetId,
        targetNodeId: nestedId,
        linkType: LinkTypes.LEXICAL_PARENT,
      });

      expect(queryService.getContext(store, "target")).toMatchObject({
        incoming: [],
        outgoing: [],
      });
    });

    it("[positive] attaches bounded per-site certainty and expands evidence only on request", () => {
      const callerNodeKey = "src/caller.ts#caller";
      const targetNodeKey = "src/target.ts#run";
      const callerId = store.graph.insertNode({
        projectId,
        name: "caller",
        pathPatterns: ["src/caller.ts"],
        nodeKey: callerNodeKey,
      });
      store.graph.insertNode({
        projectId,
        name: "run",
        pathPatterns: ["src/target.ts"],
        nodeKey: targetNodeKey,
      });
      const row: CallSiteResolutionRecord = {
        callSiteKey: createPortableCallSiteKey({
          filePath: "src/caller.ts",
          sourceContentHash: "d".repeat(64),
          startLine: 2,
          startColumn: 7,
          calleeKind: "bare",
          calleeName: "run",
        }),
        identityVersion: 1,
        filePath: "src/caller.ts",
        sourceContentHash: "d".repeat(64),
        startLine: 2,
        startColumn: 7,
        calleeKind: "bare",
        calleeName: "run",
        callerNodeKey,
        resolutionClass: "likely",
        selectedTargetNodeKey: targetNodeKey,
        confidence: 0.82,
        resolver: "typed-hypothesis",
        ruleSignature: "rule-v1",
        dependencyFingerprint: "e".repeat(64),
        dependencies: [
          { filePath: "src/caller.ts", contentHash: "d".repeat(64) },
        ],
        verificationStatus: "unverified",
        verifiedTargetNodeKey: null,
        isStale: false,
        candidates: [
          { targetNodeKey, ordinal: 0, evidenceJson: '{"rank":0}' },
          {
            targetNodeKey: "src/other.ts#run",
            ordinal: 1,
            evidenceJson: '{"rank":1}',
          },
          {
            targetNodeKey: "src/third.ts#run",
            ordinal: 2,
            evidenceJson: '{"rank":2}',
          },
          {
            targetNodeKey: "src/fourth.ts#run",
            ordinal: 3,
            evidenceJson: '{"rank":3}',
          },
        ],
      };
      store.callSiteResolutions.replaceForFile(
        projectId,
        row.filePath,
        [row],
        [{ callSiteKey: row.callSiteKey, callerNodeKey }],
      );

      expect(queryService.getContext(store, "run")).toStrictEqual({
        incoming: [
          {
            name: "caller",
            linkType: "calls",
            callResolutions: [
              {
                callSiteKey: row.callSiteKey,
                certainty: "possible" as const,
                resolutionClass: "likely",
                verificationStatus: "unverified",
                selectedTargetNodeKey: targetNodeKey,
                confidence: 0.82,
                isStale: false,
                alternatives: ["src/other.ts#run", "src/third.ts#run"],
                candidates: [],
              },
            ],
          },
        ],
        outgoing: [],
        tierBCoverage: {
          ownFileLastProcessedAt: null,
          workspaceFilesProcessed: 0,
          workspaceFilesTotal: 0,
        },
      });

      expect(
        queryService.getContext(store, "run", { explainResolution: true })
          ?.incoming[0]?.callResolutions?.[0]?.evidence,
      ).toStrictEqual({
        ...row,
        projectionCallerNodeKey: callerNodeKey,
      });
      store.callSiteResolutions.replaceForFile(
        projectId,
        row.filePath,
        [
          {
            ...row,
            resolutionClass: "proven",
            confidence: null,
            verificationStatus: "corrected",
            verifiedTargetNodeKey: targetNodeKey,
          },
        ],
        [{ callSiteKey: row.callSiteKey, callerNodeKey }],
      );
      expect(
        queryService.getContext(store, "run")?.incoming[0]
          ?.callResolutions?.[0],
      ).toMatchObject({
        certainty: "verified by a language server",
        verificationStatus: "corrected",
      });
      expect(store.graph.findNodeByName("caller")?.id).toBe(callerId);
    });

    it("[negative] never treats an aggregate calls edge as proven certainty", () => {
      const callerId = store.graph.insertNode({
        projectId,
        name: "aggregate caller",
        pathPatterns: ["src/aggregate.ts"],
      });
      const targetId = store.graph.insertNode({
        projectId,
        name: "aggregate target",
        pathPatterns: ["src/target.ts"],
      });
      store.graph.insertLink({
        sourceNodeId: callerId,
        targetNodeId: targetId,
        linkType: "calls",
      });

      expect(
        queryService.getContext(store, "aggregate target")?.incoming,
      ).toStrictEqual([
        {
          name: "aggregate caller",
          linkType: "calls",
          callResolutions: [
            {
              callSiteKey: null,
              certainty: "found in the code" as const,
              selectedTargetNodeKey: null,
              isStale: false,
              alternatives: [],
              candidates: [],
            },
          ],
        },
      ]);
    });

    it("excludes contains edges — a symbol's own containing file is not a caller/callee", () => {
      const fileId = store.graph.insertNode({
        projectId,
        name: "src/auth.ts",
        pathPatterns: ["src/auth.ts"],
      });
      const targetId = store.graph.insertNode({
        projectId,
        name: "authService",
        pathPatterns: ["src/auth.ts"],
      });
      store.graph.insertLink({
        sourceNodeId: fileId,
        targetNodeId: targetId,
        linkType: "contains",
      });
      // Registers + marks "src/auth.ts" as Tier B-processed so both directions read as
      // "confirmed zero" rather than "not yet processed" -- this test is about `contains`-edge
      // filtering, not Tier B coverage (see tier-b-coverage.unit.test.ts for that).
      store.files.upsertFile({
        projectId,
        filePath: "src/auth.ts",
        contentHash: null,
      });
      store.files.markTierBProcessed({
        projectId,
        filePath: "src/auth.ts",
        commitSha: "test-sha",
      });

      expect(queryService.getContext(store, "authService")).toEqual({
        incoming: [],
        outgoing: [],
      });
    });

    it("attaches tierBCoverage when the resolved node's own file was never Tier B-processed and workspace coverage is incomplete (typescript-cli-benchmark.md §5.3/§5.7 item 2)", () => {
      store.graph.insertNode({
        projectId,
        name: "authService",
        pathPatterns: ["src/auth.ts"],
      });
      // "src/auth.ts" itself has no project_files row at all (never Tier B-processed), and a
      // second tracked file ("src/other.ts") is registered but also never processed -- so
      // workspace-wide coverage is incomplete too.
      store.files.upsertFile({
        projectId,
        filePath: "src/other.ts",
        contentHash: null,
      });

      expect(queryService.getContext(store, "authService")).toEqual({
        incoming: [],
        outgoing: [],
        tierBCoverage: {
          ownFileLastProcessedAt: null,
          workspaceFilesProcessed: 0,
          workspaceFilesTotal: 1,
        },
      });
    });
  });

  describe("query()", () => {
    it("returns null l2/empty l3/null context when nothing matches", () => {
      expect(queryService.query(store, "nothing-here")).toEqual({
        l2: null,
        l3: [],
        context: null,
      });
    });

    it("resolves an exact node-ref match as the l2 result, plus its structural context", () => {
      const targetId = store.graph.insertNode({
        projectId,
        name: "authService",
        description: "handles authentication",
        pathPatterns: ["src/auth.ts"],
      });
      const callerId = store.graph.insertNode({
        projectId,
        name: "caller",
        pathPatterns: ["src/a.ts"],
      });
      store.graph.insertLink({
        sourceNodeId: callerId,
        targetNodeId: targetId,
        linkType: "calls",
      });
      // "src/auth.ts" (the target's own file) must be registered + marked Tier B-processed so
      // the empty `outgoing` list below reads as "confirmed zero" rather than "not yet
      // processed" -- this test is about node-ref resolution, not Tier B coverage.
      store.files.upsertFile({
        projectId,
        filePath: "src/auth.ts",
        contentHash: null,
      });
      store.files.markTierBProcessed({
        projectId,
        filePath: "src/auth.ts",
        commitSha: "test-sha",
      });

      const result = queryService.query(store, "authService");

      expect(result.l2).toEqual({
        name: "authService",
        type: "module",
        filePath: "src/auth.ts",
        matchType: "exact",
      });
      // #559 requires every calls edge to carry per-site certainty; this legacy aggregate edge
      // remains in the same structural result and is explicitly labeled unknown without a row.
      expect(result.context).toStrictEqual({
        incoming: [
          {
            name: "caller",
            linkType: "calls",
            callResolutions: [
              {
                callSiteKey: null,
                certainty: "found in the code" as const,
                selectedTargetNodeKey: null,
                isStale: false,
                alternatives: [],
                candidates: [],
              },
            ],
          },
        ],
        outgoing: [],
      });
    });

    it("attaches l3 write-path provenance from the underlying l3_nodes row (issue #68)", () => {
      const anchorId = store.graph.insertNode({
        projectId,
        name: "src/auth.ts",
        pathPatterns: ["src/auth.ts"],
      });
      store.l3.upsertDecision({
        projectId,
        l2NodeId: anchorId,
        title: "switched to JWT",
        content: "stateless auth across services",
        nodeType: "decision",
        confidence: 0.9,
        commitSha: "abc1234",
        extractionModel: null,
        sourceFiles: ["src/auth.ts"],
        source: "agent-authored",
      });

      const result = queryService.query(store, "JWT");

      expect(result.l3).toHaveLength(1);
      expect(result.l3[0]).toMatchObject({
        title: "switched to JWT",
        content: "stateless auth across services",
        id: expect.any(Number),
        nodeType: "decision",
        source: "agent-authored",
        confidence: 0.9,
        commitHash: "abc1234",
        validityStatus: "pending",
        createdAt: expect.any(String),
      });
    });

    it("falls back to context: null instead of throwing when getContext() fails", () => {
      const targetId = store.graph.insertNode({
        projectId,
        name: "authService",
        description: "handles authentication",
        pathPatterns: ["src/auth.ts"],
      });
      const callerId = store.graph.insertNode({
        projectId,
        name: "caller",
        pathPatterns: ["src/a.ts"],
      });
      store.graph.insertLink({
        sourceNodeId: callerId,
        targetNodeId: targetId,
        linkType: "calls",
      });

      vi.spyOn(queryService, "getContext").mockImplementation(() => {
        throw new Error("boom");
      });

      const result = queryService.query(store, "authService");

      expect(result.l2).toEqual({
        name: "authService",
        type: "module",
        filePath: "src/auth.ts",
        matchType: "exact",
      });
      expect(result.context).toBeNull();
    });
  });

  describe("search() matchType provenance", () => {
    it('tags an exact findNodeByName hit as matchType: "exact"', () => {
      store.graph.insertNode({
        projectId,
        name: "authService",
        pathPatterns: ["src/auth.ts"],
      });

      const results = queryService.search(store, "authService");

      expect(results).toContainEqual(
        expect.objectContaining({ title: "authService", matchType: "exact" }),
      );
    });

    it('tags an FTS-only keyword hit as matchType: "keyword"', () => {
      store.graph.insertNode({
        projectId,
        name: "authService",
        description: "handles authentication",
        pathPatterns: ["src/auth.ts"],
      });

      const results = queryService.search(store, "authentication");

      expect(results).toEqual([
        expect.objectContaining({
          title: "authService",
          matchType: "keyword",
        }),
      ]);
    });

    it('tags a resolved node\'s neighbor as matchType: "neighbor"', () => {
      const hubId = store.graph.insertNode({
        projectId,
        name: "hub",
        pathPatterns: ["src/hub.ts"],
      });
      const spokeId = store.graph.insertNode({
        projectId,
        name: "spoke",
        pathPatterns: ["src/spoke.ts"],
      });
      store.graph.insertLink({
        sourceNodeId: hubId,
        targetNodeId: spokeId,
        linkType: "calls",
      });

      const results = queryService.search(store, "hub");

      expect(results).toContainEqual(
        expect.objectContaining({ title: "spoke", matchType: "neighbor" }),
      );
    });
  });

  describe("search() keyword-coverage re-rank (roadmap-and-open-items.md item 25)", () => {
    it("prefers a partial match covering more of the query's keywords over a single-keyword match that BM25 alone would rank first on rarity", () => {
      // Mirrors the real production bug live-verified against this repo: "query command" used to
      // resolve to init-command-lock.ts (matches only the rare token "command") instead of
      // query.ts (matches both "query" and "command"). Reproduced here at small scale: a 3-keyword
      // query with no single row matching all three (so AND-first can't isolate a winner and the
      // OR-fallback + coverage re-rank path is what's under test), a "widget"-only distractor that
      // BM25's rarity weighting favors, diluted-common-term noise rows, and the actual 2-of-3
      // target. Path segments (not names) carry the matchable words — FTS tokenizes on the "-"
      // path separator, so each word must be its own path segment to be a distinct token.
      for (let i = 0; i < 20; i++) {
        store.graph.insertNode({
          projectId,
          name: `alphaNoise${i}`,
          pathPatterns: [`src/noise/alpha-${i}.ts`],
        });
      }
      for (let i = 0; i < 20; i++) {
        store.graph.insertNode({
          projectId,
          name: `betaNoise${i}`,
          pathPatterns: [`src/noise/beta-${i}.ts`],
        });
      }
      const distractorId = store.graph.insertNode({
        projectId,
        name: "widgetOnly",
        pathPatterns: ["src/widget-only.ts"],
      });
      const targetId = store.graph.insertNode({
        projectId,
        name: "alphaBetaTarget",
        pathPatterns: ["src/alpha-beta-target.ts"],
      });

      const results = queryService.search(store, "alpha beta widget", 5);
      const targetRank = results.findIndex((r) => r.id === targetId);
      const distractorRank = results.findIndex((r) => r.id === distractorId);

      expect(targetRank).toBeGreaterThanOrEqual(0);
      expect(distractorRank).toBeGreaterThanOrEqual(0);
      expect(targetRank).toBeLessThan(distractorRank);
    });
  });

  describe("search() limit validation", () => {
    // Regression test for a real bug: an invalid `limit` used to produce two different, silently
    // wrong behaviors in the same call — the FTS path binds it straight into SQL `LIMIT ?`, where
    // SQLite treats a negative value as "unlimited", while the neighbor path used
    // `Array.prototype.slice(0, limit)`, where a negative value truncates from the end instead.
    function seedHubWithNeighbors(count: number): void {
      const targetId = store.graph.insertNode({
        projectId,
        name: "hub",
        pathPatterns: ["src/hub.ts"],
      });
      for (let i = 0; i < count; i++) {
        const neighborId = store.graph.insertNode({
          projectId,
          name: `neighbor-${i}`,
          pathPatterns: [`src/n${i}.ts`],
        });
        store.graph.insertLink({
          sourceNodeId: targetId,
          targetNodeId: neighborId,
          linkType: "calls",
        });
      }
    }

    it.each([-5, NaN, 2.5, 0])(
      "treats an invalid limit (%p) the same as the default (10) instead of silently misbehaving",
      (invalidLimit) => {
        seedHubWithNeighbors(15);

        const defaultResult = queryService.search(store, "hub", 10);
        const invalidResult = queryService.search(store, "hub", invalidLimit);

        expect(invalidResult).toEqual(defaultResult);
      },
    );

    it("logs a warning when falling back from an invalid limit", () => {
      seedHubWithNeighbors(3);
      const logger = createMockLogger();
      const loggedService = new QueryService(logger);

      loggedService.search(store, "hub", -1);

      expect(logger.events).toContainEqual(
        expect.objectContaining({
          level: "warn",
          message: expect.stringContaining("Ignoring invalid query limit"),
          context: expect.objectContaining({ invalidLimit: -1, fallback: 10 }),
        }),
      );
    });
  });
});

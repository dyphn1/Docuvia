import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import {
  createMockLogger,
  DynamicEvidenceUnavailableReasons,
  SNAPSHOT_CALL_SITES_AVAILABILITY_META_KEY_PREFIX,
  SNAPSHOT_CALL_RESOLUTIONS_AVAILABILITY_META_KEY_PREFIX,
  CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX,
  CallsProjectionCallerPolicies,
  LinkTypes,
  SNAPSHOT_CALLS_PROJECTION_CALLER_POLICY_VERSION,
  type IGitProvider,
  type IGraphStore,
} from "@workspace/contracts";
import { HydrationService } from "./hydration.service.js";
import { GitConstants } from "@workspace/contracts";
import { SnapshotRendererService } from "./snapshot-renderer.service.js";
import { readDynamicDependencyEvidenceState } from "../impact/dynamic-dependency-evidence.js";

function makeMemoryMeta(initial: Map<string, string> = new Map()) {
  return {
    values: initial,
    repo: {
      get: vi.fn((key: string) => initial.get(key)),
      set: vi.fn((key: string, value: string) => {
        initial.set(key, value);
      }),
      delete: vi.fn((key: string) => {
        initial.delete(key);
      }),
    },
  };
}

function makeMockGitProvider(
  overrides: Partial<IGitProvider> = {},
): IGitProvider {
  return {
    isGitRepository: vi.fn().mockResolvedValue(true),
    branchExists: vi.fn().mockResolvedValue(true),
    deleteBranch: vi.fn().mockResolvedValue(undefined),
    commitEmptyTree: vi.fn().mockResolvedValue("sha"),
    updateBranchRef: vi.fn().mockResolvedValue(undefined),
    hooksDirExists: vi.fn().mockResolvedValue(true),
    untrackedHookFiles: vi.fn().mockResolvedValue([]),
    resolveHooksDir: vi.fn().mockResolvedValue("/workspace/.git/hooks"),
    readHookFile: vi.fn().mockResolvedValue(undefined),
    appendHookFile: vi.fn().mockResolvedValue(undefined),
    writeHookFile: vi.fn().mockResolvedValue(undefined),
    deleteHookFile: vi.fn().mockResolvedValue(undefined),
    makeHookExecutable: vi.fn().mockResolvedValue(undefined),
    listTrackedFilesWithBlobHash: vi.fn().mockResolvedValue(new Map()),
    listUntrackedFiles: vi.fn().mockResolvedValue([]),
    listModifiedFiles: vi.fn().mockResolvedValue([]),
    readBlobContent: vi.fn().mockResolvedValue(""),
    getRemoteUrl: vi.fn().mockResolvedValue(undefined),
    getRecentChangedFilePaths: vi.fn().mockResolvedValue([]),
    hasUncommittedChanges: vi.fn().mockResolvedValue(false),
    listWorktrees: vi.fn().mockResolvedValue([]),
    getChangedFilesSince: vi.fn().mockResolvedValue([]),
    getChangedLineRanges: vi.fn().mockResolvedValue([]),
    getFilesChangedByCommit: vi.fn().mockResolvedValue([]),
    getHeadSha: vi.fn().mockResolvedValue(undefined),
    getBranchTipSha: vi.fn().mockResolvedValue("tip-sha"),
    readFileAtRef: vi.fn().mockResolvedValue(undefined),
    listFilesAtRef: vi.fn().mockResolvedValue([]),
    getCommitLog: vi.fn().mockResolvedValue([]),
    getCommitAncestry: vi.fn().mockResolvedValue([]),
    packDirectoryToBranch: vi.fn().mockResolvedValue(undefined),
    fetchRef: vi.fn().mockResolvedValue(undefined),
    pushRef: vi.fn().mockResolvedValue(undefined),
    getRefSha: vi.fn().mockResolvedValue(undefined),
    getMergeBase: vi.fn().mockResolvedValue("merge-base-sha"),
    isAncestor: vi.fn().mockResolvedValue(false),
    getTreeSha: vi.fn().mockResolvedValue("tree-sha"),
    getCommitTimestamp: vi.fn().mockResolvedValue(0),
    createMergeCommit: vi.fn().mockResolvedValue("merge-sha"),
    acquireKnowledgeLock: vi.fn().mockResolvedValue(undefined),
    releaseKnowledgeLock: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeMockGraphStore(overrides: Partial<IGraphStore> = {}): IGraphStore {
  return {
    projects: {
      getFirst: vi.fn(),
      insert: vi.fn(),
      getOrInsert: vi.fn(),
      count: vi.fn(),
    },
    files: {
      getAllHashes: vi.fn(),
      getAllSnapshotMetadata: vi.fn().mockReturnValue([]),
      upsertFile: vi.fn(),
      deleteFile: vi.fn(),
      markTierBProcessed: vi.fn(),
      getTierBFileStatus: vi.fn(),
      getTierBCoverage: vi.fn(),
    },
    tags: {
      upsertTag: vi.fn(),
      getIdByName: vi.fn(),
      linkNodeToTag: vi.fn(),
      getAllTagLinks: vi.fn(),
    },
    graph: {
      deleteNodesForPath: vi.fn(),
      getSemanticCoverage: vi.fn(),
      getCanarySample: vi.fn().mockReturnValue([]),
      insertNode: vi.fn(),
      insertLink: vi.fn(),
      findNodeIdByName: vi.fn(),
      findNodeIdByNodeKey: vi.fn(),
      count: vi.fn().mockReturnValue({ l2Nodes: 0, l3Nodes: 0 }),
      findNodesForChangedFiles: vi.fn(),
      findNodeByName: vi.fn(),
      getIncomingEdges: vi.fn(),
      getOutgoingEdges: vi.fn(),
      getIncomingRelations: vi.fn(),
      getOutgoingRelations: vi.fn(),
      getAllNodes: vi.fn(),
      getNamesInFiles: vi.fn(() => []),
      getAllLinks: vi.fn(),
      bulkLoadGraph: vi
        .fn()
        .mockReturnValue({ nodesLoaded: 0, edgesLoaded: 0, edgesDropped: 0 }),
      pruneOrphanedLinks: vi.fn().mockReturnValue(0),
      getExternalIncomingLinks: vi.fn().mockReturnValue([]),
      withFtsSyncSuspended: (fn: any) => fn(),
    },
    l3: {
      getById: vi.fn(),
      getAllAnchored: vi.fn().mockReturnValue([]),
      getAllExportable: vi.fn(),
      getByL2NodeId: vi.fn(),
      upsertDecision: vi.fn(),
      importCard: vi.fn(),
      updateValidityStatus: vi.fn(),
    },
    fts: { searchL2Nodes: vi.fn(), searchL3Nodes: vi.fn() },
    meta: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
    callSites: {
      deleteForFile: vi.fn(),
      insertMany: vi.fn(),
      getForFiles: vi.fn().mockReturnValue(new Map()),
      getByTargetFunctions: vi.fn().mockReturnValue(new Map()),
    },
    withWriteLock: async (fn) => fn(),
    withTransaction: (fn) => fn(),
    withReadLock: async (fn) => fn(),
    close: vi.fn().mockResolvedValue(undefined),
    pruneMissingFiles: vi.fn(),
    ...overrides,
  };
}

describe("HydrationService.resolveHydrationCommit()", () => {
  it("returns undefined when the knowledge branch doesn't exist yet", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue(undefined),
    });
    const service = new HydrationService(git);

    expect(await service.resolveHydrationCommit("/workspace")).toBeUndefined();
    expect(git.getCommitLog).not.toHaveBeenCalled();
  });

  it("falls back to the branch tip when no commit carries a Docuvia-Source trailer", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("tip-sha"),
      getCommitLog: vi
        .fn()
        .mockResolvedValue([
          { sha: "tip-sha", message: "chore: legacy commit" },
        ]),
    });
    const service = new HydrationService(git);

    expect(await service.resolveHydrationCommit("/workspace")).toBe("tip-sha");
    expect(git.getCommitAncestry).not.toHaveBeenCalled();
  });

  it("resolves the knowledge commit whose stamped source sha is the nearest ancestor of source HEAD", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-3"),
      getCommitLog: vi.fn().mockResolvedValue([
        {
          sha: "know-3",
          message: `Snapshot [ccc]\n\n${GitConstants.SOURCE_COMMIT_TRAILER_KEY}: source-c`,
        },
        {
          sha: "know-2",
          message: `Snapshot [bbb]\n\n${GitConstants.SOURCE_COMMIT_TRAILER_KEY}: source-b`,
        },
        {
          sha: "know-1",
          message: `Snapshot [aaa]\n\n${GitConstants.SOURCE_COMMIT_TRAILER_KEY}: source-a`,
        },
      ]),
      // Source HEAD has since moved past source-c to source-d; source-b is the nearest analyzed ancestor.
      getCommitAncestry: vi
        .fn()
        .mockResolvedValue(["source-d", "source-b", "source-a"]),
    });
    const service = new HydrationService(git);

    expect(await service.resolveHydrationCommit("/workspace")).toBe("know-2");
  });

  it("prefers the newest knowledge commit for a source sha that was analyzed more than once (rollback re-analysis)", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-2"),
      getCommitLog: vi.fn().mockResolvedValue([
        // Newest first — this entry for source-a must win over the older one below.
        {
          sha: "know-2",
          message: `Snapshot [aaa]\n\n${GitConstants.SOURCE_COMMIT_TRAILER_KEY}: source-a`,
        },
        {
          sha: "know-1",
          message: `Snapshot [aaa]\n\n${GitConstants.SOURCE_COMMIT_TRAILER_KEY}: source-a`,
        },
      ]),
      getCommitAncestry: vi.fn().mockResolvedValue(["source-a"]),
    });
    const service = new HydrationService(git);

    expect(await service.resolveHydrationCommit("/workspace")).toBe("know-2");
  });
});

/** That many commits with decisions, each on the one before. */
const many = (count: number) =>
  Array.from({ length: count }, (_, i) => count - i)
    .map((n) => `D${n}<${n === 1 ? "K" : `D${n - 1}`}`)
    .join(" ");

describe("HydrationService.hydrate()", () => {
  it("is a no-op when there's nothing to hydrate from yet", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue(undefined),
    });
    const store = makeMockGraphStore();
    const service = new HydrationService(git);

    const result = await service.hydrate("/workspace", store);

    expect(result).toEqual({
      hydrated: false,
      nodesLoaded: 0,
      edgesLoaded: 0,
      edgesDropped: 0,
    });
    expect(store.graph.bulkLoadGraph).not.toHaveBeenCalled();
    expect(store.meta.set).not.toHaveBeenCalled();
  });

  it("reads graph/*.jsonl off the resolved knowledge commit, bulk-loads it, and records the tip sha in meta", async () => {
    const nodesJsonl =
      '{"id":"src/a.ts","type":"file","name":"src/a.ts","filePath":"src/a.ts"}\n' +
      '{"id":"src/a.ts#fn","type":"symbol","name":"fn","filePath":"src/a.ts"}\n';
    const edgesJsonl =
      '{"source":"src/a.ts","target":"src/a.ts#fn","type":"contains"}\n';

    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi
        .fn()
        .mockImplementation((_cwd: string, _ref: string, filePath: string) =>
          Promise.resolve(
            filePath === "graph/nodes.jsonl" ? nodesJsonl : edgesJsonl,
          ),
        ),
    });
    const store = makeMockGraphStore({
      graph: {
        deleteNodesForPath: vi.fn(),
        getSemanticCoverage: vi.fn(),
        getCanarySample: vi.fn().mockReturnValue([]),
        insertNode: vi.fn(),
        insertLink: vi.fn(),
        findNodeIdByName: vi.fn(),
        findNodeIdByNodeKey: vi.fn(),
        count: vi.fn().mockReturnValue({ l2Nodes: 0, l3Nodes: 0 }),
        findNodesForChangedFiles: vi.fn(),
        findNodeByName: vi.fn(),
        getIncomingEdges: vi.fn(),
        getOutgoingEdges: vi.fn(),
        getIncomingRelations: vi.fn(),
        getOutgoingRelations: vi.fn(),
        getAllNodes: vi.fn(),
        getNamesInFiles: vi.fn(() => []),
        getAllLinks: vi.fn(),
        bulkLoadGraph: vi
          .fn()
          .mockReturnValue({ nodesLoaded: 2, edgesLoaded: 1, edgesDropped: 0 }),
        pruneOrphanedLinks: vi.fn().mockReturnValue(0),
        getExternalIncomingLinks: vi.fn().mockReturnValue([]),
        withFtsSyncSuspended: (fn: any) => fn(),
      },
    });
    const invalidation = vi.fn(() => ({
      invalidatedCount: 2,
      affectedFilePaths: ["src/caller.ts"],
    }));
    Object.defineProperty(store, "callSiteResolutions", {
      configurable: true,
      value: { invalidateAll: invalidation },
    });
    const service = new HydrationService(git);

    const result = await service.hydrate("/workspace", store);

    expect(store.graph.bulkLoadGraph).toHaveBeenCalledWith({
      projectId: GitConstants.DEFAULT_LOCAL_PROJECT_ID,
      nodes: [
        { nodeKey: "src/a.ts", name: "src/a.ts", filePath: "src/a.ts" },
        { nodeKey: "src/a.ts#fn", name: "fn", filePath: "src/a.ts" },
      ],
      edges: [{ source: "src/a.ts", target: "src/a.ts#fn", type: "contains" }],
    });
    expect(store.meta.set).toHaveBeenCalledWith(
      GitConstants.META_KEY_KNOWLEDGE_TIP_SHA,
      "know-1",
    );
    // What the replaced graph knew about C files does not describe the new one (#766).
    expect(store.meta.delete).toHaveBeenCalledWith(
      GitConstants.META_KEY_C_BINDINGS_PREFIX +
        GitConstants.DEFAULT_LOCAL_PROJECT_ID,
    );
    expect(invalidation).toHaveBeenCalledWith(
      GitConstants.DEFAULT_LOCAL_PROJECT_ID,
    );
    expect(result).toEqual({
      hydrated: true,
      knowledgeSha: "know-1",
      nodesLoaded: 2,
      edgesLoaded: 1,
      edgesDropped: 0,
    });
  });

  it("[happy] snapshot -> clean -> hydrate restores evidence and project-portable call sites", async () => {
    const outDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "docuvia-hydration-roundtrip-"),
    );
    try {
      const evidenceJson = JSON.stringify([
        {
          sourceFile: "src/loader.ts",
          kind: "dynamic-import",
          expression: "`./plugins/${name}.js`",
          startLine: 4,
          startColumn: 7,
          literalPrefix: "./plugins/",
          literalSuffix: ".js",
          status: "bounded",
          candidatePaths: ["src/plugins/alpha.ts"],
          reason: "template-literal",
        },
      ]);
      const portableCallSites = [
        {
          filePath: "src/host.ts",
          targetFunction: "loadPlugin",
          startLine: 10,
          startColumn: 2,
          calleeName: "loadPlugin",
          receiverText: null,
          calleeKind: "bare",
        },
      ];
      await new SnapshotRendererService().render({
        outDir,
        l2Rows: [],
        linkRows: [],
        callSites: portableCallSites,
        metadata: {
          project: { name: "demo", repoUrl: "file:///demo" },
          files: [
            {
              filePath: "src/loader.ts",
              contentHash: "loader-hash",
              lastTierBProcessedAt: null,
              lastTierBCommitSha: null,
            },
          ],
          snapshotVersion: 1,
          capabilities: {
            dynamicDependencyEvidence: { version: 1, payload: evidenceJson },
            callSites: { version: 1 },
          },
        },
      });

      const git = makeMockGitProvider({
        getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
        getCommitLog: vi.fn().mockResolvedValue([]),
        readFileAtRef: vi
          .fn()
          .mockImplementation(
            (_cwd: string, _ref: string, filePath: string) => {
              const localPath = path.join(outDir, filePath);
              return Promise.resolve(
                fs.existsSync(localPath)
                  ? fs.readFileSync(localPath, "utf8")
                  : undefined,
              );
            },
          ),
      });
      const meta = makeMemoryMeta(
        new Map([["impact.dynamic-dependencies.v1:7", "stale-source-value"]]),
      );
      const replaceForProject = vi.fn();
      const getOrInsert = vi.fn().mockReturnValue({ id: 42 });
      const store = makeMockGraphStore({
        projects: {
          getFirst: vi.fn().mockReturnValue({ id: 42 }),
          insert: vi.fn(),
          getOrInsert,
          count: vi.fn(),
        },
        meta: meta.repo,
        callSites: {
          deleteForFile: vi.fn(),
          insertMany: vi.fn(),
          getForFiles: vi.fn().mockReturnValue(new Map()),
          getByTargetFunctions: vi.fn().mockReturnValue(new Map()),
          replaceForProject,
        },
      });

      await new HydrationService(git).hydrate("/workspace", store);

      expect(getOrInsert).toHaveBeenCalledWith({
        name: "demo",
        repoUrl: "file:///demo",
      });
      expect(meta.values.get("impact.dynamic-dependencies.v1:42")).toBe(
        evidenceJson,
      );
      expect(readDynamicDependencyEvidenceState(store, 42)).toEqual({
        state: "available",
        items: JSON.parse(evidenceJson),
      });
      expect(replaceForProject).toHaveBeenCalledWith(42, portableCallSites);
      expect(meta.values.get("snapshot.call-sites.availability.v1:42")).toBe(
        "available",
      );
      expect(meta.values.has("impact.dynamic-dependencies.v1:7")).toBe(true);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("[error-handling] old snapshots keep dynamic evidence missing and call-site fallback unavailable", async () => {
    const metadataJson = JSON.stringify({
      project: { name: "demo", repoUrl: "file:///demo" },
      files: [
        {
          filePath: "src/loader.ts",
          contentHash: "loader-hash",
          lastTierBProcessedAt: null,
          lastTierBCommitSha: null,
        },
      ],
    });
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi
        .fn()
        .mockImplementation((_cwd: string, _ref: string, filePath: string) =>
          Promise.resolve(
            filePath === "graph/metadata.json" ? metadataJson : undefined,
          ),
        ),
    });
    const meta = makeMemoryMeta(
      new Map([["impact.dynamic-dependencies.v1:42", "[]"]]),
    );
    const replaceForProject = vi.fn();
    const store = makeMockGraphStore({
      projects: {
        getFirst: vi.fn().mockReturnValue({ id: 42 }),
        insert: vi.fn(),
        getOrInsert: vi.fn().mockReturnValue({ id: 42 }),
        count: vi.fn(),
      },
      files: {
        getAllHashes: vi
          .fn()
          .mockReturnValue([
            { filePath: "src/loader.ts", contentHash: "loader-hash" },
          ]),
        getAllSnapshotMetadata: vi.fn().mockReturnValue([]),
        upsertFile: vi.fn(),
        deleteFile: vi.fn(),
        markTierBProcessed: vi.fn(),
        getTierBFileStatus: vi.fn(),
        getTierBCoverage: vi.fn(),
      },
      meta: meta.repo,
      callSites: {
        deleteForFile: vi.fn(),
        insertMany: vi.fn(),
        getForFiles: vi.fn().mockReturnValue(new Map()),
        getByTargetFunctions: vi.fn().mockReturnValue(new Map()),
        replaceForProject,
      },
    });

    await new HydrationService(git).hydrate("/workspace", store);

    expect(readDynamicDependencyEvidenceState(store, 42)).toEqual({
      state: "unavailable",
      reason: DynamicEvidenceUnavailableReasons.MISSING,
    });
    expect(replaceForProject).toHaveBeenCalledWith(42, []);
    expect(meta.values.get("snapshot.call-sites.availability.v1:42")).toBe(
      "unavailable",
    );
    expect(meta.repo.delete).toHaveBeenCalledWith(
      "impact.dynamic-dependencies.v1:42",
    );
  });

  async function checkResolutionVersion(version: number) {
    const hash = "a".repeat(64);
    const resolution = {
      callSiteKey: `call-site:v1:${"b".repeat(64)}`,
      identityVersion: 1,
      filePath: "src/caller.ts",
      sourceContentHash: hash,
      startLine: 3,
      startColumn: 4,
      calleeKind: "member",
      calleeName: "open",
      callerNodeKey: "src/caller.ts#run",
      projectionCallerNodeKey: "src/caller.ts#run",
      resolutionClass: "proven",
      selectedTargetNodeKey: "src/target.ts#open",
      confidence: null,
      resolver: "q1-named-import",
      ruleSignature: "q1:named-import:v1",
      dependencyFingerprint: hash,
      dependencies: [{ filePath: "src/target.ts", contentHash: hash }],
      verificationStatus: version === 1 ? "contradicted" : "corrected",
      verifiedTargetNodeKey: "src/target.ts#open",
      isStale: false,
      candidates: [
        {
          targetNodeKey: "src/target.ts#open",
          ordinal: 0,
          evidenceJson: '{"kind":"unique-named-import"}',
        },
      ],
    };
    const metadataJson = JSON.stringify({
      project: { name: "demo", repoUrl: "file:///demo" },
      files: [],
      snapshotVersion: 1,
      capabilities: {
        callSites: { version: 1 },
        callResolutions: { version },
        callsProjectionCallerPolicy: {
          version: SNAPSHOT_CALLS_PROJECTION_CALLER_POLICY_VERSION,
          policy: CallsProjectionCallerPolicies.EXACT_ENCLOSING_V1,
        },
      },
    });
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi
        .fn()
        .mockImplementation((_cwd: string, _ref: string, filePath: string) => {
          if (filePath === "graph/metadata.json")
            return Promise.resolve(metadataJson);
          if (filePath === "graph/call-sites.jsonl") return Promise.resolve("");
          if (filePath === "graph/call-resolutions.jsonl") {
            return Promise.resolve(
              [
                resolution,
                {
                  ...resolution,
                  callSiteKey: `call-site:v1:${"c".repeat(64)}`,
                  verificationStatus: "contradicted",
                  verifiedTargetNodeKey: "other",
                },
                {
                  ...resolution,
                  callSiteKey: `call-site:v1:${"d".repeat(64)}`,
                  verificationStatus: "verified",
                },
              ]
                .map((item) => JSON.stringify(item))
                .join("\n"),
            );
          }
          return Promise.resolve(undefined);
        }),
    });
    const meta = makeMemoryMeta();
    const invalidateAll = vi.fn();
    const replaceForProject = vi.fn();
    const store = makeMockGraphStore({
      projects: {
        getFirst: vi.fn().mockReturnValue({ id: 42 }),
        insert: vi.fn(),
        getOrInsert: vi.fn().mockReturnValue({ id: 42 }),
        count: vi.fn(),
      },
      meta: meta.repo,
      callSites: {
        deleteForFile: vi.fn(),
        insertMany: vi.fn(),
        getForFiles: vi.fn().mockReturnValue(new Map()),
        getByTargetFunctions: vi.fn().mockReturnValue(new Map()),
        replaceForProject: vi.fn(),
      },
      callSiteResolutions: {
        invalidateAll,
        replaceForProject,
      } as unknown as NonNullable<IGraphStore["callSiteResolutions"]>,
    });

    const logger = createMockLogger();
    await new HydrationService(git, logger).hydrate("/workspace", store);
    expect(
      logger.events.filter((event) => event.level === "warn"),
    ).toHaveLength(version === 3 ? 1 : 0);

    expect(invalidateAll).toHaveBeenCalledWith(42);
    if (version === 3) {
      expect(replaceForProject).toHaveBeenCalledWith(42, []);
      expect(
        meta.values.get(
          `${SNAPSHOT_CALL_SITES_AVAILABILITY_META_KEY_PREFIX}42`,
        ),
      ).toBe("available");
      return;
    }
    expect(replaceForProject).toHaveBeenCalledWith(42, [
      { ...resolution, verificationStatus: "corrected" },
      {
        ...resolution,
        callSiteKey: `call-site:v1:${"c".repeat(64)}`,
        verificationStatus: "contradicted",
        verifiedTargetNodeKey: "other",
      },
      {
        ...resolution,
        callSiteKey: `call-site:v1:${"d".repeat(64)}`,
        verificationStatus: "verified",
      },
    ]);
    expect(
      meta.values.get(
        `${SNAPSHOT_CALL_RESOLUTIONS_AVAILABILITY_META_KEY_PREFIX}42`,
      ),
    ).toBe("available");
    expect(
      meta.values.get(`${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}42`),
    ).toBe(CallsProjectionCallerPolicies.EXACT_ENCLOSING_V1);
  }

  it.each([1, 2, 3])(
    "[boundary] restores supported call resolutions for version %i",
    checkResolutionVersion,
  );

  it("[negative] never derives proven certainty from legacy aggregate calls edges", async () => {
    const legacyCallEdge = {
      source: "src/caller.ts#run",
      target: "src/target.ts#open",
      type: "calls",
    };
    const metadataJson = JSON.stringify({
      project: { name: "demo", repoUrl: "file:///demo" },
      files: [],
      snapshotVersion: 1,
      capabilities: { callSites: { version: 1 } },
    });
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-legacy"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi
        .fn()
        .mockImplementation((_cwd: string, _ref: string, filePath: string) =>
          Promise.resolve(
            filePath === "graph/metadata.json"
              ? metadataJson
              : filePath === "graph/call-sites.jsonl"
                ? ""
                : filePath === "graph/edges.jsonl"
                  ? `${JSON.stringify(legacyCallEdge)}\n`
                  : undefined,
          ),
        ),
    });
    const meta = makeMemoryMeta();
    const replaceForProject = vi.fn();
    const store = makeMockGraphStore({
      projects: {
        getFirst: vi.fn().mockReturnValue({ id: 42 }),
        insert: vi.fn(),
        getOrInsert: vi.fn().mockReturnValue({ id: 42 }),
        count: vi.fn(),
      },
      meta: meta.repo,
      callSites: {
        deleteForFile: vi.fn(),
        insertMany: vi.fn(),
        getForFiles: vi.fn().mockReturnValue(new Map()),
        getByTargetFunctions: vi.fn().mockReturnValue(new Map()),
        replaceForProject: vi.fn(),
      },
      callSiteResolutions: {
        invalidateAll: vi.fn(),
        replaceForProject,
      } as unknown as NonNullable<IGraphStore["callSiteResolutions"]>,
    });

    await new HydrationService(git).hydrate("/workspace", store);

    expect(
      vi.mocked(store.graph.bulkLoadGraph).mock.calls[0]?.[0]?.edges,
    ).toStrictEqual([legacyCallEdge]);
    expect(replaceForProject).toHaveBeenCalledWith(42, []);
    expect(
      meta.values.get(
        `${SNAPSHOT_CALL_RESOLUTIONS_AVAILABILITY_META_KEY_PREFIX}42`,
      ),
    ).toBe("unavailable");
    expect(
      meta.values.get(`${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}42`),
    ).toBe(CallsProjectionCallerPolicies.SCOPE_RESOLVER_V1);
  });

  it("[regression][exact-v2] preserves lexical parent and owner edges during hydration", async () => {
    const lexicalEdges = [
      {
        source: "src/owner.ts#Owner.method",
        target: "src/owner.ts#Owner.method@L5",
        type: LinkTypes.LEXICAL_PARENT,
      },
      {
        source: "src/owner.ts#Owner",
        target: "src/owner.ts#Owner.field@L2",
        type: LinkTypes.LEXICAL_OWNER,
      },
    ];
    const metadataJson = JSON.stringify({
      project: { name: "demo", repoUrl: "file:///demo" },
      files: [],
      snapshotVersion: 1,
    });
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-v2"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi
        .fn()
        .mockImplementation((_cwd: string, _ref: string, filePath: string) =>
          Promise.resolve(
            filePath === "graph/metadata.json"
              ? metadataJson
              : filePath === "graph/edges.jsonl"
                ? lexicalEdges.map((edge) => JSON.stringify(edge)).join("\n") +
                  "\n"
                : filePath === "graph/call-sites.jsonl" ||
                    filePath === "graph/call-resolutions.jsonl"
                  ? ""
                  : undefined,
          ),
        ),
    });
    const store = makeMockGraphStore({
      projects: {
        getFirst: vi.fn().mockReturnValue({ id: 42 }),
        insert: vi.fn(),
        getOrInsert: vi.fn().mockReturnValue({ id: 42 }),
        count: vi.fn(),
      },
    });

    await new HydrationService(git).hydrate("/workspace", store);

    expect(
      vi.mocked(store.graph.bulkLoadGraph).mock.calls[0]?.[0]?.edges,
    ).toStrictEqual(lexicalEdges);
  });

  it.each([
    {
      version: 1,
      payload: JSON.stringify([{ sourceFile: "src/loader.ts" }]),
      reason: DynamicEvidenceUnavailableReasons.INVALID_RECORD,
      label: "malformed records",
      callSitesVersion: 1,
      callSitesJsonl: "{}\n",
      dynamicState: "unavailable",
    },
    {
      version: 2,
      payload: JSON.stringify([]),
      reason: DynamicEvidenceUnavailableReasons.NOT_ARRAY,
      label: "unsupported versions",
      callSitesVersion: 1,
      callSitesJsonl: "{}\n",
      dynamicState: "unavailable",
    },
    {
      version: 1,
      payload: JSON.stringify([]),
      reason: undefined,
      label: "unsupported call-site versions",
      callSitesVersion: 2,
      callSitesJsonl: "",
      dynamicState: "available",
    },
  ])(
    "[invalid-input] quarantines $label independently",
    async ({
      version,
      payload,
      reason,
      callSitesVersion,
      callSitesJsonl,
      dynamicState,
    }) => {
      const metadataJson = JSON.stringify({
        project: { name: "demo", repoUrl: "file:///demo" },
        files: [
          {
            filePath: "src/loader.ts",
            contentHash: "loader-hash",
            lastTierBProcessedAt: null,
            lastTierBCommitSha: null,
          },
        ],
        snapshotVersion: 1,
        capabilities: {
          dynamicDependencyEvidence: {
            version,
            payload,
          },
          callSites: { version: callSitesVersion },
        },
      });
      const git = makeMockGitProvider({
        getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
        getCommitLog: vi.fn().mockResolvedValue([]),
        readFileAtRef: vi
          .fn()
          .mockImplementation((_cwd: string, _ref: string, filePath: string) =>
            Promise.resolve(
              filePath === "graph/metadata.json"
                ? metadataJson
                : filePath === "graph/call-sites.jsonl"
                  ? callSitesJsonl
                  : undefined,
            ),
          ),
      });
      const meta = makeMemoryMeta();
      const replaceForProject = vi.fn();
      const store = makeMockGraphStore({
        projects: {
          getFirst: vi.fn().mockReturnValue({ id: 42 }),
          insert: vi.fn(),
          getOrInsert: vi.fn().mockReturnValue({ id: 42 }),
          count: vi.fn(),
        },
        files: {
          getAllHashes: vi
            .fn()
            .mockReturnValue([
              { filePath: "src/loader.ts", contentHash: "loader-hash" },
            ]),
          getAllSnapshotMetadata: vi.fn().mockReturnValue([]),
          upsertFile: vi.fn(),
          deleteFile: vi.fn(),
          markTierBProcessed: vi.fn(),
          getTierBFileStatus: vi.fn(),
          getTierBCoverage: vi.fn(),
        },
        meta: meta.repo,
        callSites: {
          deleteForFile: vi.fn(),
          insertMany: vi.fn(),
          getForFiles: vi.fn().mockReturnValue(new Map()),
          getByTargetFunctions: vi.fn().mockReturnValue(new Map()),
          replaceForProject,
        },
      });

      await new HydrationService(git).hydrate("/workspace", store);

      const dynamicEvidence = readDynamicDependencyEvidenceState(store, 42);
      expect(dynamicEvidence.state).toBe(dynamicState);
      if (dynamicState === "unavailable") {
        expect(dynamicEvidence).toEqual({ state: "unavailable", reason });
      } else {
        expect(dynamicEvidence).toEqual({ state: "available", items: [] });
      }
      expect(replaceForProject).toHaveBeenCalledWith(42, []);
      expect(meta.values.get("snapshot.call-sites.availability.v1:42")).toBe(
        "unavailable",
      );
    },
  );

  it("restores project and Tier-B file metadata from graph/metadata.json before graph load", async () => {
    const metadataJson = JSON.stringify({
      project: { name: "demo", repoUrl: "file:///demo" },
      lastIngestedSourceSha: "source-head",
      files: [
        {
          filePath: "src/a.ts",
          contentHash: "hash-a",
          lastTierBProcessedAt: "2026-09-23 12:00:00",
          lastTierBCommitSha: "source-a",
        },
        {
          filePath: "src/b.ts",
          contentHash: "hash-b",
          lastTierBProcessedAt: null,
          lastTierBCommitSha: null,
        },
      ],
    });
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi
        .fn()
        .mockImplementation((_cwd: string, _ref: string, filePath: string) => {
          if (filePath === "graph/metadata.json")
            return Promise.resolve(metadataJson);
          return Promise.resolve("");
        }),
    });
    const getOrInsert = vi.fn().mockReturnValue({ id: 1 });
    const upsertFile = vi.fn();
    const markTierBProcessed = vi.fn();
    const store = makeMockGraphStore({
      projects: {
        getFirst: vi.fn(),
        insert: vi.fn(),
        getOrInsert,
        count: vi.fn(),
      },
      files: {
        getAllHashes: vi.fn(),
        getAllSnapshotMetadata: vi.fn(),
        upsertFile,
        deleteFile: vi.fn(),
        markTierBProcessed,
        getTierBFileStatus: vi.fn(),
        getTierBCoverage: vi.fn(),
      },
    });
    const service = new HydrationService(git);

    await service.hydrate("/workspace", store);

    expect(getOrInsert).toHaveBeenCalledWith({
      name: "demo",
      repoUrl: "file:///demo",
    });
    expect(upsertFile).toHaveBeenCalledTimes(2);
    expect(upsertFile).toHaveBeenNthCalledWith(1, {
      projectId: GitConstants.DEFAULT_LOCAL_PROJECT_ID,
      filePath: "src/a.ts",
      contentHash: "hash-a",
    });
    expect(upsertFile).toHaveBeenNthCalledWith(2, {
      projectId: GitConstants.DEFAULT_LOCAL_PROJECT_ID,
      filePath: "src/b.ts",
      contentHash: "hash-b",
    });
    expect(markTierBProcessed).toHaveBeenCalledTimes(1);
    expect(markTierBProcessed).toHaveBeenCalledWith({
      projectId: GitConstants.DEFAULT_LOCAL_PROJECT_ID,
      filePath: "src/a.ts",
      commitSha: "source-a",
      processedAt: "2026-09-23 12:00:00",
    });
    expect(store.meta.set).toHaveBeenCalledWith(
      GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
      "source-head",
    );
    expect(store.graph.bulkLoadGraph).toHaveBeenCalled();
  });

  it("normalizes incomplete snapshot metadata without fabricating project or Tier-B processed state", async () => {
    const metadataJson = JSON.stringify({
      project: { name: "demo" },
      lastIngestedSourceSha: 123,
      files: [
        null,
        { filePath: 42, contentHash: "ignored" },
        { filePath: "src/a.ts", contentHash: "hash-a" },
        {
          filePath: "src/b.ts",
          contentHash: 99,
          lastTierBProcessedAt: 17,
          lastTierBCommitSha: {},
        },
      ],
    });
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi
        .fn()
        .mockImplementation((_cwd: string, _ref: string, filePath: string) =>
          Promise.resolve(
            filePath === "graph/metadata.json" ? metadataJson : "",
          ),
        ),
    });
    const getOrInsert = vi.fn();
    const upsertFile = vi.fn();
    const markTierBProcessed = vi.fn();
    const store = makeMockGraphStore({
      projects: {
        getFirst: vi.fn(),
        insert: vi.fn(),
        getOrInsert,
        count: vi.fn(),
      },
      files: {
        getAllHashes: vi.fn(),
        getAllSnapshotMetadata: vi.fn(),
        upsertFile,
        deleteFile: vi.fn(),
        markTierBProcessed,
        getTierBFileStatus: vi.fn(),
        getTierBCoverage: vi.fn(),
      },
    });
    const service = new HydrationService(git);

    await service.hydrate("/workspace", store);

    expect(getOrInsert).not.toHaveBeenCalled();
    expect(upsertFile).toHaveBeenCalledTimes(2);
    expect(upsertFile).toHaveBeenNthCalledWith(1, {
      projectId: GitConstants.DEFAULT_LOCAL_PROJECT_ID,
      filePath: "src/a.ts",
      contentHash: "hash-a",
    });
    expect(upsertFile).toHaveBeenNthCalledWith(2, {
      projectId: GitConstants.DEFAULT_LOCAL_PROJECT_ID,
      filePath: "src/b.ts",
      contentHash: null,
    });
    expect(markTierBProcessed).not.toHaveBeenCalled();
    expect(store.meta.set).not.toHaveBeenCalledWith(
      GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
      expect.anything(),
    );
  });

  it.each([
    [
      "the metadata",
      '{"lastIngestedSourceSha":"from-metadata"}',
      "from-metadata",
    ],
    ["the trailer of an old snapshot", "{}", "from-trailer"],
  ])(
    "[happy] reports the source commit it loaded, from %s (#651)",
    async (_from, metadata, expected) => {
      const git = makeMockGitProvider({
        getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
        getCommitLog: vi.fn().mockResolvedValue([
          {
            sha: "know-1",
            message: "Snapshot\n\nDocuvia-Source: from-trailer",
          },
        ]),
        readFileAtRef: vi
          .fn()
          .mockImplementation((_cwd: string, _ref: string, filePath: string) =>
            Promise.resolve(filePath === "graph/metadata.json" ? metadata : ""),
          ),
      });

      await expect(
        new HydrationService(git).hydrate("/workspace", makeMockGraphStore()),
      ).resolves.toMatchObject({ hydrated: true, sourceSha: expected });
    },
  );

  it("[boundary] forgets the old source commit when the loaded snapshot does not name one", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi.fn().mockResolvedValue(""),
    });
    const store = makeMockGraphStore();
    store.meta.delete = vi.fn();

    await new HydrationService(git).hydrate("/workspace", store);

    expect(store.meta.delete).toHaveBeenCalledWith(
      GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
    );
  });

  it("treats malformed snapshot metadata as absent instead of aborting hydration", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi
        .fn()
        .mockImplementation((_cwd: string, _ref: string, filePath: string) =>
          Promise.resolve(
            filePath === "graph/metadata.json" ? "{not-json" : "",
          ),
        ),
    });
    const store = makeMockGraphStore();
    const service = new HydrationService(git);

    await expect(service.hydrate("/workspace", store)).resolves.toMatchObject({
      hydrated: true,
    });
    expect(store.projects.getOrInsert).not.toHaveBeenCalled();
    expect(store.files.upsertFile).not.toHaveBeenCalled();
    expect(store.graph.bulkLoadGraph).toHaveBeenCalled();
  });

  it("also imports L3 cards from knowledge/_l3 at the resolved knowledge commit (L3DIST-007), inside the same write-locked bulk-load", async () => {
    const nodesJsonl =
      '{"id":"src/a.ts","type":"file","name":"src/a.ts","filePath":"src/a.ts"}\n';
    const edgesJsonl = "";
    const cardRaw =
      "---\n" +
      JSON.stringify(
        {
          content_hash: "card-hash",
          node_type: "decision",
          title: "A teammate's decision",
          l2_path: "knowledge/src/a.ts.md",
          source_commits: ["commit-1"],
          extraction_model: null,
          source_files: ["src/a.ts"],
          created_at: "2024-01-01T00:00:00.000Z",
        },
        null,
        2,
      ) +
      "\n---\n\nDecision content.\n";

    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi
        .fn()
        .mockImplementation((_cwd: string, _ref: string, filePath: string) => {
          if (filePath === "graph/nodes.jsonl")
            return Promise.resolve(nodesJsonl);
          if (filePath === "graph/edges.jsonl")
            return Promise.resolve(edgesJsonl);
          if (filePath === "knowledge/_l3/card-hash.md")
            return Promise.resolve(cardRaw);
          return Promise.resolve(undefined);
        }),
      listFilesAtRef: vi.fn().mockResolvedValue(["knowledge/_l3/card-hash.md"]),
    });
    const findNodeIdByNodeKey = vi.fn().mockReturnValue(99);
    const importCard = vi.fn().mockReturnValue({ id: 1, imported: true });
    const store = makeMockGraphStore({
      graph: {
        deleteNodesForPath: vi.fn(),
        getSemanticCoverage: vi.fn(),
        getCanarySample: vi.fn().mockReturnValue([]),
        insertNode: vi.fn(),
        insertLink: vi.fn(),
        findNodeIdByName: vi.fn(),
        findNodeIdByNodeKey,
        count: vi.fn().mockReturnValue({ l2Nodes: 0, l3Nodes: 0 }),
        findNodesForChangedFiles: vi.fn(),
        findNodeByName: vi.fn(),
        getIncomingEdges: vi.fn(),
        getOutgoingEdges: vi.fn(),
        getIncomingRelations: vi.fn(),
        getOutgoingRelations: vi.fn(),
        getAllNodes: vi.fn(),
        getNamesInFiles: vi.fn(() => []),
        getAllLinks: vi.fn(),
        bulkLoadGraph: vi
          .fn()
          .mockReturnValue({ nodesLoaded: 1, edgesLoaded: 0, edgesDropped: 0 }),
        pruneOrphanedLinks: vi.fn().mockReturnValue(0),
        getExternalIncomingLinks: vi.fn().mockReturnValue([]),
        withFtsSyncSuspended: (fn: any) => fn(),
      },
      l3: {
        getById: vi.fn(),
        getAllAnchored: vi.fn().mockReturnValue([]),
        getAllExportable: vi.fn(),
        getByL2NodeId: vi.fn(),
        upsertDecision: vi.fn(),
        importCard,
        updateValidityStatus: vi.fn(),
      },
    });
    const service = new HydrationService(git);

    await service.hydrate("/workspace", store);

    expect(git.listFilesAtRef).toHaveBeenCalledWith(
      "/workspace",
      "know-1",
      "knowledge/_l3",
    );
    expect(findNodeIdByNodeKey).toHaveBeenCalledWith("src/a.ts");
    expect(importCard).toHaveBeenCalledWith(
      expect.objectContaining({
        l2NodeId: 99,
        contentHash: "card-hash",
        title: "A teammate's decision",
      }),
    );
  });

  // Newest first, `commit<parents`. K is the snapshot for the source commit "old", N one for "new"
  // and O another for "old". D are decisions, L and R merges in which the first or second side won.
  it.each([
    ["its own below those of the other clone", "D2<N D1<K N", "D1"],
    ["only those of the other clone", "D2<N N", "K"],
    ["several, one on the other", "D3<D2 D2<D1 D1<K", "D3"],
    ["more than anybody counts", many(60), "D60"],
    ["a merge that its side won", "L<D1,N D1<K N", "L"],
    ["a merge that the other side won", "R<D1,N D1<K N", "D1"],
    ["decisions on a merge", "D2<R R<N,D1 D1<K N", "D2"],
    ["those on another snapshot of its source", "D1<O", "D1"],
    ["decisions whose snapshot is not here", "D1<gone", "K"],
    ["nothing", "", "K"],
  ])(
    "[boundary] reads the newest decisions for the source commit that was asked for: %s",
    async (_name, above, read) => {
      const messages: Record<string, string> = {
        K: "Snapshot\n\nDocuvia-Source: old",
        O: "Snapshot\n\nDocuvia-Source: old",
        N: "Snapshot\n\nDocuvia-Source: new",
        L: "Merge knowledge branch (local wins)",
        R: "Merge knowledge branch (remote wins)",
      };
      const git = makeMockGitProvider({
        getCommitLog: vi.fn().mockResolvedValue(
          `${above} K O`
            .trim()
            .split(" ")
            .map((commit) => {
              const [sha = "", parents = ""] = commit.split("<");
              return {
                sha,
                message: messages[sha] ?? "Decisions [+1]",
                parents: parents.split(","),
              };
            }),
        ),
        getCommitAncestry: vi.fn().mockResolvedValue(["old"]),
      });
      await new HydrationService(git).hydrate(
        "/workspace",
        makeMockGraphStore(),
        undefined,
        { force: true },
      );
      expect(vi.mocked(git.listFilesAtRef).mock.calls.map((c) => c[1])).toEqual(
        [read],
      );
    },
  );

  it("treats a missing graph/*.jsonl (nothing analyzed yet) as an empty graph rather than throwing", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi.fn().mockResolvedValue(undefined),
    });
    const store = makeMockGraphStore();
    const service = new HydrationService(git);

    await service.hydrate("/workspace", store);

    expect(store.graph.bulkLoadGraph).toHaveBeenCalledWith({
      projectId: GitConstants.DEFAULT_LOCAL_PROJECT_ID,
      nodes: [],
      edges: [],
    });
  });
});

describe("HydrationService.hydrate() — destructive-rebuild guard (2026-08 vscode data-loss finding)", () => {
  it("refuses and does not call bulkLoadGraph when a knowledge-branch pack from this workspace is pending (the exact sequence left behind by a thrown pack error), even when git resolves to an empty-tree commit", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi.fn().mockResolvedValue(undefined),
    });
    const store = makeMockGraphStore({
      meta: {
        get: vi.fn((key: string) =>
          key === GitConstants.META_KEY_KNOWLEDGE_PACK_PENDING
            ? "true"
            : undefined,
        ),
        set: vi.fn(),
      },
    });
    const service = new HydrationService(git);

    const result = await service.hydrate("/workspace", store);

    expect(result).toEqual({
      hydrated: false,
      refused: true,
      refusalReason: "pending-local-write",
      nodesLoaded: 0,
      edgesLoaded: 0,
      edgesDropped: 0,
    });
    expect(store.graph.bulkLoadGraph).not.toHaveBeenCalled();
  });

  it("refuses and does not call bulkLoadGraph when the incoming graph is a catastrophic reduction from local.db's current node count", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi.fn().mockResolvedValue(undefined),
    });
    const store = makeMockGraphStore({
      graph: {
        deleteNodesForPath: vi.fn(),
        getSemanticCoverage: vi.fn(),
        getCanarySample: vi.fn().mockReturnValue([]),
        insertNode: vi.fn(),
        insertLink: vi.fn(),
        findNodeIdByName: vi.fn(),
        findNodeIdByNodeKey: vi.fn(),
        count: vi.fn().mockReturnValue({ l2Nodes: 292770, l3Nodes: 0 }),
        findNodesForChangedFiles: vi.fn(),
        findNodeByName: vi.fn(),
        getIncomingEdges: vi.fn(),
        getOutgoingEdges: vi.fn(),
        getIncomingRelations: vi.fn(),
        getOutgoingRelations: vi.fn(),
        getAllNodes: vi.fn(),
        getNamesInFiles: vi.fn(() => []),
        getAllLinks: vi.fn(),
        bulkLoadGraph: vi
          .fn()
          .mockReturnValue({ nodesLoaded: 0, edgesLoaded: 0, edgesDropped: 0 }),
        pruneOrphanedLinks: vi.fn().mockReturnValue(0),
        getExternalIncomingLinks: vi.fn().mockReturnValue([]),
        withFtsSyncSuspended: (fn: any) => fn(),
      },
    });
    const service = new HydrationService(git);

    const result = await service.hydrate("/workspace", store);

    expect(result).toEqual({
      hydrated: false,
      refused: true,
      refusalReason: "catastrophic-shrink",
      nodesLoaded: 0,
      edgesLoaded: 0,
      edgesDropped: 0,
    });
    expect(store.graph.bulkLoadGraph).not.toHaveBeenCalled();
  });

  it("does not refuse a moderate, legitimate reduction (above the shrink-guard ratio) — bulkLoadGraph is called normally", async () => {
    const nodesJsonl = Array.from(
      { length: 60 },
      (_, i) =>
        `{"id":"src/file${i}.ts","type":"file","name":"src/file${i}.ts","filePath":"src/file${i}.ts"}`,
    ).join("\n");

    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi
        .fn()
        .mockImplementation((_cwd: string, _ref: string, filePath: string) =>
          Promise.resolve(filePath === "graph/nodes.jsonl" ? nodesJsonl : ""),
        ),
    });
    const store = makeMockGraphStore({
      graph: {
        deleteNodesForPath: vi.fn(),
        getSemanticCoverage: vi.fn(),
        getCanarySample: vi.fn().mockReturnValue([]),
        insertNode: vi.fn(),
        insertLink: vi.fn(),
        findNodeIdByName: vi.fn(),
        findNodeIdByNodeKey: vi.fn(),
        count: vi.fn().mockReturnValue({ l2Nodes: 100, l3Nodes: 0 }),
        findNodesForChangedFiles: vi.fn(),
        findNodeByName: vi.fn(),
        getIncomingEdges: vi.fn(),
        getOutgoingEdges: vi.fn(),
        getIncomingRelations: vi.fn(),
        getOutgoingRelations: vi.fn(),
        getAllNodes: vi.fn(),
        getNamesInFiles: vi.fn(() => []),
        getAllLinks: vi.fn(),
        bulkLoadGraph: vi.fn().mockReturnValue({
          nodesLoaded: 60,
          edgesLoaded: 0,
          edgesDropped: 0,
        }),
        pruneOrphanedLinks: vi.fn().mockReturnValue(0),
        getExternalIncomingLinks: vi.fn().mockReturnValue([]),
        withFtsSyncSuspended: (fn: any) => fn(),
      },
    });
    const service = new HydrationService(git);

    const result = await service.hydrate("/workspace", store);

    expect(result.refused).toBeUndefined();
    expect(store.graph.bulkLoadGraph).toHaveBeenCalled();
  });

  it("does not refuse when the current count is below MIN_NODES_FOR_SHRINK_GUARD even if incoming is 0 (small/test-scale graphs stay exempt)", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi.fn().mockResolvedValue(undefined),
    });
    const store = makeMockGraphStore({
      graph: {
        deleteNodesForPath: vi.fn(),
        getSemanticCoverage: vi.fn(),
        getCanarySample: vi.fn().mockReturnValue([]),
        insertNode: vi.fn(),
        insertLink: vi.fn(),
        findNodeIdByName: vi.fn(),
        findNodeIdByNodeKey: vi.fn(),
        count: vi.fn().mockReturnValue({ l2Nodes: 10, l3Nodes: 0 }),
        findNodesForChangedFiles: vi.fn(),
        findNodeByName: vi.fn(),
        getIncomingEdges: vi.fn(),
        getOutgoingEdges: vi.fn(),
        getIncomingRelations: vi.fn(),
        getOutgoingRelations: vi.fn(),
        getAllNodes: vi.fn(),
        getNamesInFiles: vi.fn(() => []),
        getAllLinks: vi.fn(),
        bulkLoadGraph: vi
          .fn()
          .mockReturnValue({ nodesLoaded: 0, edgesLoaded: 0, edgesDropped: 0 }),
        pruneOrphanedLinks: vi.fn().mockReturnValue(0),
        getExternalIncomingLinks: vi.fn().mockReturnValue([]),
        withFtsSyncSuspended: (fn: any) => fn(),
      },
    });
    const service = new HydrationService(git);

    const result = await service.hydrate("/workspace", store);

    expect(result.refused).toBeUndefined();
    expect(store.graph.bulkLoadGraph).toHaveBeenCalled();
  });

  it("options: { force: true } bypasses both the pending flag and the shrink guard — bulkLoadGraph is called and the real data loads", async () => {
    const nodesJsonl =
      '{"id":"src/a.ts","type":"file","name":"src/a.ts","filePath":"src/a.ts"}\n';

    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
      readFileAtRef: vi
        .fn()
        .mockImplementation((_cwd: string, _ref: string, filePath: string) =>
          Promise.resolve(filePath === "graph/nodes.jsonl" ? nodesJsonl : ""),
        ),
    });
    const store = makeMockGraphStore({
      meta: {
        get: vi.fn((key: string) =>
          key === GitConstants.META_KEY_KNOWLEDGE_PACK_PENDING
            ? "true"
            : undefined,
        ),
        set: vi.fn(),
      },
      graph: {
        deleteNodesForPath: vi.fn(),
        getSemanticCoverage: vi.fn(),
        getCanarySample: vi.fn().mockReturnValue([]),
        insertNode: vi.fn(),
        insertLink: vi.fn(),
        findNodeIdByName: vi.fn(),
        findNodeIdByNodeKey: vi.fn(),
        count: vi.fn().mockReturnValue({ l2Nodes: 292770, l3Nodes: 0 }),
        findNodesForChangedFiles: vi.fn(),
        findNodeByName: vi.fn(),
        getIncomingEdges: vi.fn(),
        getOutgoingEdges: vi.fn(),
        getIncomingRelations: vi.fn(),
        getOutgoingRelations: vi.fn(),
        getAllNodes: vi.fn(),
        getNamesInFiles: vi.fn(() => []),
        getAllLinks: vi.fn(),
        bulkLoadGraph: vi
          .fn()
          .mockReturnValue({ nodesLoaded: 1, edgesLoaded: 0, edgesDropped: 0 }),
        pruneOrphanedLinks: vi.fn().mockReturnValue(0),
        getExternalIncomingLinks: vi.fn().mockReturnValue([]),
        withFtsSyncSuspended: (fn: any) => fn(),
      },
    });
    const service = new HydrationService(git);

    const result = await service.hydrate("/workspace", store, undefined, {
      force: true,
    });

    expect(result.refused).toBeUndefined();
    expect(store.graph.bulkLoadGraph).toHaveBeenCalledWith({
      projectId: GitConstants.DEFAULT_LOCAL_PROJECT_ID,
      nodes: [{ nodeKey: "src/a.ts", name: "src/a.ts", filePath: "src/a.ts" }],
      edges: [],
    });
  });
});

describe("HydrationService.isStale()", () => {
  it("is false when nothing exists to hydrate from yet (an empty local.db isn't 'stale')", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue(undefined),
    });
    const store = makeMockGraphStore();
    const service = new HydrationService(git);

    expect(await service.isStale("/workspace", store)).toBe(false);
  });

  it("is true when the store's recorded hydration sha doesn't match what resolves right now", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-2"),
      getCommitLog: vi.fn().mockResolvedValue([]),
    });
    const store = makeMockGraphStore({
      meta: { get: vi.fn().mockReturnValue("know-1"), set: vi.fn() },
    });
    const service = new HydrationService(git);

    expect(await service.isStale("/workspace", store)).toBe(true);
  });

  it("is false once the store's recorded hydration sha matches what resolves now", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
    });
    const store = makeMockGraphStore({
      meta: { get: vi.fn().mockReturnValue("know-1"), set: vi.fn() },
    });
    const service = new HydrationService(git);

    expect(await service.isStale("/workspace", store)).toBe(false);
  });
});

describe("HydrationService.markSynced()", () => {
  it("records the resolved knowledge-tip sha in store.meta without touching store.graph", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
    });
    const store = makeMockGraphStore();
    const service = new HydrationService(git);

    await service.markSynced("/workspace", store);

    expect(store.meta.set).toHaveBeenCalledWith(
      GitConstants.META_KEY_KNOWLEDGE_TIP_SHA,
      "know-1",
    );
    expect(store.graph.bulkLoadGraph).not.toHaveBeenCalled();
  });

  it("is a no-op when the knowledge branch doesn't exist yet", async () => {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue(undefined),
    });
    const store = makeMockGraphStore();
    const service = new HydrationService(git);

    await service.markSynced("/workspace", store);

    expect(store.meta.set).not.toHaveBeenCalled();
  });

  it("regression: a freshly-populated store (never hydrated) no longer looks stale after markSynced()", async () => {
    // This is the exact sequence that used to wipe a fresh `init`'s graph: ensureKnowledgeBranch
    // creates the branch's initial (empty) commit as step 1, `init` never recorded any tip in
    // `store.meta` (only `hydrate()` used to), so the very next `isStale()` call (from any
    // read-path command's `ensureHydrated()`) saw `undefined !== "know-1"` and force-hydrated,
    // overwriting the graph `init` had just built with that empty commit.
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      getCommitLog: vi.fn().mockResolvedValue([]),
    });
    const store = makeMockGraphStore(); // meta.get() returns undefined — never hydrated
    const service = new HydrationService(git);

    expect(await service.isStale("/workspace", store)).toBe(true);

    await service.markSynced("/workspace", store);
    store.meta.get = vi.fn().mockReturnValue("know-1"); // reflect the write markSynced just made

    expect(await service.isStale("/workspace", store)).toBe(false);
  });
});

describe("HydrationService keeps a local graph the snapshot does not build on (#650)", () => {
  /** `ancestors` lists the `[ancestor, descendant]` pairs that hold; `unknown` shas make git fail. */
  function setup(
    ancestors: string[][],
    { unknown = [] as string[], ingested = "snap" } = {},
  ) {
    const git = makeMockGitProvider({
      getBranchTipSha: vi.fn().mockResolvedValue("know-1"),
      readFileAtRef: vi.fn(async (_cwd, _ref, file: string) =>
        file.endsWith(GitConstants.METADATA_JSON_NAME)
          ? JSON.stringify({ files: [], lastIngestedSourceSha: ingested })
          : undefined,
      ),
      isAncestor: vi.fn(async (_cwd, a: string, b: string) => {
        if (unknown.includes(a)) throw new Error("bad object");
        return ancestors.some(([x, y]) => x === a && y === b);
      }),
    });
    const meta = makeMemoryMeta(
      new Map([[GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA, "local"]]),
    );
    const store = makeMockGraphStore({ meta: meta.repo });
    store.graph.count = vi.fn().mockReturnValue({ l2Nodes: 10, l3Nodes: 0 });
    return { store, git, ancestors, service: new HydrationService(git) };
  }

  it.each([
    [
      "older snapshot",
      [
        ["local", "HEAD"],
        ["snap", "local"],
      ],
      {},
      true,
    ],
    ["snapshot of another branch", [["local", "HEAD"]], {}, true],
    [
      "both sides of a merge",
      [
        ["local", "HEAD"],
        ["snap", "HEAD"],
      ],
      {},
      true,
    ],
    [
      "snapshot commit missing from this clone",
      [["local", "HEAD"]],
      { unknown: ["snap"] },
      true,
    ],
    [
      "newer snapshot",
      [
        ["local", "HEAD"],
        ["local", "snap"],
      ],
      {},
      false,
    ],
    [
      "snapshot of the same commit",
      [["local", "HEAD"]],
      { ingested: "local" },
      false,
    ],
    ["local graph of another branch", [["snap", "HEAD"]], {}, false],
    [
      "local commit missing from this clone",
      [["snap", "HEAD"]],
      { unknown: ["local"] },
      false,
    ],
  ])("%s", async (_name, ancestors, options, kept) => {
    const { store, service } = setup(ancestors, options);

    const result = await service.hydrate("/workspace", store);

    expect(result.hydrated).toBe(!kept);
    expect(result.refusalReason).toBe(kept ? "local-graph-newer" : undefined);
    expect(store.graph.bulkLoadGraph).toHaveBeenCalledTimes(kept ? 0 : 1);
    // Settled either way, so the next read command does not repeat the work or the notice.
    expect(await service.isStale("/workspace", store)).toBe(false);
  });

  it("loads the skipped snapshot once another branch is checked out", async () => {
    const { store, ancestors, service } = setup([["local", "HEAD"]]);
    await service.hydrate("/workspace", store);

    ancestors.splice(0, 1, ["snap", "HEAD"]);

    expect(await service.isStale("/workspace", store)).toBe(true);
    expect((await service.hydrate("/workspace", store)).hydrated).toBe(true);
  });

  it("does not load when another command updates the local graph after the check (#651)", async () => {
    const { store, service } = setup([], { ingested: "local" });
    store.withTransaction = (fn) => {
      // What a background `analyze` commits while this one waits for the database.
      store.meta.set(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA, "newer");
      return fn();
    };

    const result = await service.hydrate("/workspace", store);

    expect(result).toMatchObject({
      hydrated: false,
      refused: true,
      refusalReason: "local-graph-changed",
    });
    expect(store.graph.bulkLoadGraph).not.toHaveBeenCalled();
    expect(store.meta.get(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA)).toBe(
      "newer",
    );
    expect(await service.isStale("/workspace", store)).toBe(true);
  });

  it("still reads the snapshot's decisions, and --force loads the graph", async () => {
    const { store, git, service } = setup([["local", "HEAD"]]);

    await service.hydrate("/workspace", store);
    expect(git.listFilesAtRef).toHaveBeenCalledTimes(1);

    const forced = await service.hydrate("/workspace", store, undefined, {
      force: true,
    });
    expect(forced.hydrated).toBe(true);
  });
});

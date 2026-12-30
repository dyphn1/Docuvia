import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("../../utils/command-log-writer.js", () => ({
  appendCommandLogLine: vi.fn(async () => undefined),
}));
import {
  docuviaFactory,
  TOKENS,
  DocuviaError,
  ErrorCodes,
  resetFactoryForTests,
  createMockLogger,
  type GraphStoreOpenOptions,
  type IGraphStore,
  type IGitProvider,
  type IChangeDetectionService,
  type IHydrationService,
} from "@workspace/contracts";
import { ReviewWorkflow } from "./review-workflow.js";
import { REVIEW_MESSAGES } from "./review-messages.js";

function makeMockHydrationService(
  overrides: Partial<IHydrationService> = {},
): IHydrationService {
  return {
    resolveHydrationCommit: vi.fn(),
    isStale: vi.fn().mockResolvedValue(false),
    markSynced: vi.fn(),
    hydrate: vi.fn(),
    importL3Cards: vi.fn().mockResolvedValue({ cardsFound: 0, imported: 0 }),

    ...overrides,
  };
}

function makeMockGitProvider(
  overrides: Partial<IGitProvider> = {},
): IGitProvider {
  return {
    isGitRepository: vi.fn().mockResolvedValue(true),
    branchExists: vi.fn().mockResolvedValue(false),
    deleteBranch: vi.fn().mockResolvedValue(undefined),
    commitEmptyTree: vi.fn().mockResolvedValue("sha"),
    updateBranchRef: vi.fn().mockResolvedValue(undefined),
    hooksDirExists: vi.fn().mockResolvedValue(false),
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
    getBranchTipSha: vi.fn().mockResolvedValue(undefined),
    readFileAtRef: vi.fn().mockResolvedValue(undefined),
    listFilesAtRef: vi.fn().mockResolvedValue([]),
    getCommitLog: vi.fn().mockResolvedValue([]),
    getCommitAncestry: vi.fn().mockResolvedValue([]),
    packDirectoryToBranch: vi.fn().mockResolvedValue(undefined),
    fetchRef: vi.fn().mockResolvedValue(undefined),
    pushRef: vi.fn().mockResolvedValue(undefined),
    getRefSha: vi.fn().mockResolvedValue("base-sha"),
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

function makeMockStore(overrides: Partial<IGraphStore> = {}): IGraphStore {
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
      count: vi.fn(),
      findNodesForChangedFiles: vi.fn(),
      findNodeByName: vi.fn(),
      getIncomingEdges: vi.fn(),
      getOutgoingEdges: vi.fn(),
      getIncomingRelations: vi.fn(),
      getOutgoingRelations: vi.fn(),
      getAllNodes: vi.fn(),
      getNamesInFiles: vi.fn(() => []),
      getAllLinks: vi.fn(),
      bulkLoadGraph: vi.fn(),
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
    meta: { get: vi.fn(), set: vi.fn() },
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

describe("ReviewWorkflow.execute()", () => {
  beforeEach(() => {
    resetFactoryForTests();
    docuviaFactory.register(TOKENS.DecisionBriefService, () => ({
      buildBrief: ({ versions }) => ({
        versions,
        decisions: [],
        unverified: [],
      }),
    }));
  });

  afterEach(() => {
    docuviaFactory.reset();
  });

  it("fetches changed files, delegates to ChangeDetectionService, and closes the store", async () => {
    const gitProvider = makeMockGitProvider({
      getChangedFilesSince: vi
        .fn()
        .mockResolvedValue([{ file: "src/a.ts", status: "modified" }]),
    });
    docuviaFactory.register(TOKENS.GitProvider, () => gitProvider);

    const store = makeMockStore();
    const openStoreSpy = vi
      .fn<[GraphStoreOpenOptions], Promise<IGraphStore>>()
      .mockResolvedValue(store);
    docuviaFactory.register(TOKENS.GraphStoreOpener, () => openStoreSpy);

    const detectChanges = vi.fn().mockReturnValue({
      baseRef: "main",
      filesChanged: [{ file: "src/a.ts", status: "modified" }],
      affectedNodes: [],
      riskLevel: "LOW",
      analysis: "Base: main\nFiles changed: 1\nRisk level: LOW",
    });
    const changeDetectionService: IChangeDetectionService = { detectChanges };
    docuviaFactory.register(
      TOKENS.ChangeDetectionService,
      () => changeDetectionService,
    );
    docuviaFactory.register(TOKENS.HydrationService, () =>
      makeMockHydrationService(),
    );
    docuviaFactory.lock();

    const result = await new ReviewWorkflow(
      "/workspace/demo",
      createMockLogger(),
    ).execute("main");

    // Verify the service was called with correct arguments
    expect(gitProvider.getChangedFilesSince).toHaveBeenCalledWith(
      "/workspace/demo",
      "main",
    );
    expect(openStoreSpy).toHaveBeenCalledWith(
      expect.objectContaining({ readonly: true }),
    );
    expect(detectChanges).toHaveBeenCalledWith({
      store,
      baseRef: "main",
      filesChanged: [{ file: "src/a.ts", status: "modified" }],
    });
    // Verify the full ChangeDetectionResult structure
    expect(result.baseRef).toBe("main");
    expect(result.filesChanged).toEqual([
      { file: "src/a.ts", status: "modified" },
    ]);
    expect(result.affectedNodes).toEqual([]);
    expect(result.riskLevel).toBe("LOW");
    expect(result.analysis).toBe(
      "Base: main\nFiles changed: 1\nRisk level: LOW",
    );
    // Verify the core data fields are all present and correct
    expect(result).toHaveProperty("baseRef", "main");
    expect(result).toHaveProperty("filesChanged");
    expect(result).toHaveProperty("affectedNodes");
    expect(result).toHaveProperty("riskLevel", "LOW");
    expect(result).toHaveProperty("analysis");
    // Called twice: once by the ensureHydrated() staleness check, once by the workflow's own read.
    expect(store.close).toHaveBeenCalledTimes(2);
  });

  it("uses merge-base and strict two-ref diffing when a committed head ref is supplied", async () => {
    const getMergeBase = vi.fn().mockResolvedValue("merge-base-sha");
    const gitProvider = makeMockGitProvider({
      getHeadSha: vi.fn().mockResolvedValue("checked-out-head-sha"),
      getRefSha: vi.fn().mockResolvedValue("checked-out-head-sha"),
      getChangedFilesSince: vi
        .fn()
        .mockResolvedValue([{ file: "src/feature.ts", status: "added" }]),
      getMergeBase,
    });
    docuviaFactory.register(TOKENS.GitProvider, () => gitProvider);

    const store = makeMockStore();
    docuviaFactory.register(TOKENS.GraphStoreOpener, () =>
      vi.fn().mockResolvedValue(store),
    );
    docuviaFactory.register(TOKENS.ChangeDetectionService, () => ({
      detectChanges: vi.fn().mockReturnValue({
        baseRef: "origin/main",
        filesChanged: [{ file: "src/feature.ts", status: "added" }],
        affectedNodes: [],
        riskLevel: "LOW",
        analysis: "Base: origin/main\nFiles changed: 1\nRisk level: LOW",
      }),
    }));
    docuviaFactory.register(TOKENS.HydrationService, () =>
      makeMockHydrationService(),
    );
    docuviaFactory.lock();

    await new ReviewWorkflow("/workspace/demo", createMockLogger()).execute(
      "origin/main",
      "HEAD",
    );

    expect(getMergeBase).toHaveBeenCalledWith(
      "/workspace/demo",
      "origin/main",
      "HEAD",
    );
    expect(gitProvider.getChangedFilesSince).toHaveBeenCalledWith(
      "/workspace/demo",
      "merge-base-sha",
      "HEAD",
    );
  });

  it("[invalid-input] rejects a base that Git does not know instead of finding no changes (#687)", async () => {
    const gitProvider = makeMockGitProvider({
      getRefSha: vi.fn().mockResolvedValue(undefined),
    });
    docuviaFactory.register(TOKENS.GitProvider, () => gitProvider);
    docuviaFactory.lock();

    await expect(
      new ReviewWorkflow("/workspace/demo", createMockLogger()).execute("mian"),
    ).rejects.toMatchObject({
      code: ErrorCodes.INVALID_INPUT,
      message: REVIEW_MESSAGES.BASE_NOT_FOUND("mian"),
    });
    expect(gitProvider.getChangedFilesSince).not.toHaveBeenCalled();
  });

  it("rejects a head ref that is not the checked-out HEAD before computing its range", async () => {
    const getMergeBase = vi
      .fn()
      .mockRejectedValue(new Error("range computation should not run"));
    const getChangedFilesSince = vi.fn();
    const gitProvider = makeMockGitProvider({
      getHeadSha: vi.fn().mockResolvedValue("checked-out-head-sha"),
      getRefSha: vi.fn().mockResolvedValue("different-head-sha"),
      getMergeBase,
      getChangedFilesSince,
    });
    docuviaFactory.register(TOKENS.GitProvider, () => gitProvider);
    docuviaFactory.lock();

    await expect(
      new ReviewWorkflow("/workspace/demo", createMockLogger()).execute(
        "origin/main",
        "feature",
      ),
    ).rejects.toMatchObject({
      code: ErrorCodes.INVALID_INPUT,
      message: REVIEW_MESSAGES.HEAD_MUST_MATCH_CHECKED_OUT_HEAD,
    });

    expect(getMergeBase).not.toHaveBeenCalled();
    expect(getChangedFilesSince).not.toHaveBeenCalled();
  });

  it("passes through a full ChangeDetectionResult with affectedNodes and blast-radius data", async () => {
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({
        getChangedFilesSince: vi.fn().mockResolvedValue([
          { file: "src/a.ts", status: "modified" },
          { file: "src/b.ts", status: "added" },
        ]),
      }),
    );

    const store = makeMockStore();
    docuviaFactory.register(TOKENS.GraphStoreOpener, () =>
      vi.fn().mockResolvedValue(store),
    );

    const fullResult = {
      baseRef: "main",
      filesChanged: [
        { file: "src/a.ts", status: "modified" },
        { file: "src/b.ts", status: "added" },
      ],
      affectedNodes: [
        {
          file: "src/a.ts",
          impactedBy: [
            { name: "sharedUtil", type: "module" },
            { name: "logger", type: "module" },
          ],
        },
        {
          file: "src/b.ts",
          impactedBy: [],
        },
      ],
      riskLevel: "MEDIUM",
      analysis: "Base: main\nFiles changed: 2\nRisk level: MEDIUM",
    };
    const changeDetectionService: IChangeDetectionService = {
      detectChanges: vi.fn().mockReturnValue(fullResult),
    };
    docuviaFactory.register(
      TOKENS.ChangeDetectionService,
      () => changeDetectionService,
    );
    docuviaFactory.register(TOKENS.HydrationService, () =>
      makeMockHydrationService(),
    );
    docuviaFactory.lock();

    const result = await new ReviewWorkflow(
      "/workspace/demo",
      createMockLogger(),
    ).execute("main");

    // Verify the full structure is passed through without field loss
    expect(result.baseRef).toBe("main");
    expect(result.filesChanged).toHaveLength(2);
    expect(result.filesChanged).toEqual([
      { file: "src/a.ts", status: "modified" },
      { file: "src/b.ts", status: "added" },
    ]);
    expect(result.affectedNodes).toHaveLength(2);
    expect(result.affectedNodes[0].file).toBe("src/a.ts");
    expect(result.affectedNodes[0].impactedBy).toHaveLength(2);
    expect(result.affectedNodes[0].impactedBy[0]).toEqual({
      name: "sharedUtil",
      type: "module",
    });
    expect(result.affectedNodes[1].file).toBe("src/b.ts");
    expect(result.affectedNodes[1].impactedBy).toEqual([]);
    expect(result.riskLevel).toBe("MEDIUM");
    expect(result.analysis).toContain("Files changed: 2");
  });

  it('throws a DocuviaError with a "run docuvia init" message when the db is missing', async () => {
    docuviaFactory.register(TOKENS.GitProvider, () => makeMockGitProvider());
    const dbOpenError = new DocuviaError(
      "DB_NOT_FOUND",
      "Local database not found at /x. Please run docuvia init.",
    );
    docuviaFactory.register(TOKENS.GraphStoreOpener, () =>
      vi.fn().mockRejectedValue(dbOpenError),
    );
    docuviaFactory.lock();

    await expect(
      new ReviewWorkflow("/workspace/demo", createMockLogger()).execute(),
    ).rejects.toMatchObject({
      code: "DB_NOT_FOUND",
      message: expect.stringContaining("docuvia init"),
    });
  });

  it("propagates a DB_OPEN_FAILED (present but unopenable db) with its real cause unmasked", async () => {
    docuviaFactory.register(TOKENS.GitProvider, () => makeMockGitProvider());
    const dbOpenError = new DocuviaError(
      "DB_OPEN_FAILED",
      "Failed to open database at /x: The module better_sqlite3.node was compiled against a different Node.js version using NODE_MODULE_VERSION 141.",
    );
    docuviaFactory.register(TOKENS.GraphStoreOpener, () =>
      vi.fn().mockRejectedValue(dbOpenError),
    );
    docuviaFactory.lock();

    await expect(
      new ReviewWorkflow("/workspace/demo", createMockLogger()).execute(),
    ).rejects.toMatchObject({
      code: "DB_OPEN_FAILED",
      message: expect.stringContaining(
        "compiled against a different Node.js version",
      ),
    });
  });

  it("closes the store even when detectChanges() throws", async () => {
    docuviaFactory.register(TOKENS.GitProvider, () => makeMockGitProvider());
    const store = makeMockStore();
    docuviaFactory.register(TOKENS.GraphStoreOpener, () =>
      vi.fn().mockResolvedValue(store),
    );
    const changeDetectionService: IChangeDetectionService = {
      detectChanges: vi.fn().mockImplementation(() => {
        throw new Error("boom");
      }),
    };
    docuviaFactory.register(
      TOKENS.ChangeDetectionService,
      () => changeDetectionService,
    );
    docuviaFactory.register(TOKENS.HydrationService, () =>
      makeMockHydrationService(),
    );
    docuviaFactory.lock();

    await expect(
      new ReviewWorkflow("/workspace/demo", createMockLogger()).execute(),
    ).rejects.toThrow("boom");
    expect(store.close).toHaveBeenCalledTimes(2);
  });
});

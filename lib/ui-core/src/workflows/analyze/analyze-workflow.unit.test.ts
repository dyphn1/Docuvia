import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  docuviaFactory,
  TOKENS,
  DocuviaError,
  ErrorCodes,
  resetFactoryForTests,
  createMockLogger,
  type GraphStoreOpenOptions,
  type IGitProvider,
  type IGraphStore,
  type IHydrationService,
  type IKnowledgeGitService,
  CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX,
  CallsProjectionCallerPolicies,
  DEFAULT_CALLS_PROJECTION_CALLER_POLICY,
} from "@workspace/contracts";
import { GitConstants } from "@workspace/contracts";
import { AnalyzeWorkflow } from "./analyze-workflow.js";
import { ANALYZE_MESSAGES } from "./analyze-messages.js";
import { runFullIngestion } from "./run-full-ingestion.js";
import { runDeltaIngestion } from "./run-delta-ingestion.js";
import { runTierBBatch } from "./run-tier-b-batch.js";

// The dispatcher logic (fast-path / empty-graph / fallback-resolution-order) is
// AnalyzeWorkflow.executeAutoMode()'s own responsibility; runFullIngestion/runDeltaIngestion's
// internal behavior is covered by their own dedicated unit tests
// (run-full-ingestion.unit.test.ts / run-delta-ingestion.unit.test.ts). Mocking both modules
// here isolates the dispatch decision under test from their real (heavier) implementations.
vi.mock("./run-full-ingestion.js", () => ({
  runFullIngestion: vi.fn().mockResolvedValue({
    kind: "autoFullIngestion",
    projectType: "typescript",
    suggestedTags: [],
    filesRequested: 0,
    filesParsed: 0,
    filesFailed: 0,
    filesSkippedOversized: 0,
  }),
}));
vi.mock("./run-delta-ingestion.js", () => ({
  runDeltaIngestion: vi.fn().mockResolvedValue({
    kind: "autoDelta",
    fromSha: "from",
    headSha: "head",
    filesReparsed: 0,
    filesDeleted: 0,
    filesFailed: 0,
    filesSkippedOversized: 0,
    tierBQueued: 0,
  }),
}));
// `full: true`'s threading into runTierBBatch's deps is a dispatch-level concern
// (executeTierBBatch()'s own responsibility); runTierBBatch's internal behavior is covered by
// its own dedicated unit tests (run-tier-b-batch.unit.test.ts). Mocking it here isolates the
// threading assertion from the real (heavier) implementation.
vi.mock("./run-tier-b-batch.js", () => ({
  runTierBBatch: vi.fn().mockResolvedValue({
    kind: "tierBBatch",
    headSha: "head",
    filesQueued: 0,
    filesDroppedDeleted: 0,
    filesSkippedLanguage: 0,
    filesProcessed: 0,
    filesFailed: 0,
    edgesApplied: 0,
    edgesPruned: 0,
    degraded: false,
    commitCapExceeded: false,
  }),
}));

/** Same shape as `lib/ui-core/src/workflows/init/init-workflow.unit.test.ts`'s helper. */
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
    getHeadSha: vi
      .fn()
      .mockResolvedValue("deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"),
    getBranchTipSha: vi.fn().mockResolvedValue(undefined),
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

/** Empty-graph default: no project row, so decision-extraction tests that don't care about
 *  persistence get a deterministic persisted:0/deduped:0 result plus a warn log, without each
 *  test having to register its own store. */
/** A graph that something was analyzed into. */
function withContent(overrides: Partial<IGraphStore>): IGraphStore {
  const store = makeMockStore(overrides);
  vi.mocked(store.projects.getFirst).mockReturnValue({ id: 1 } as never);
  vi.mocked(store.graph.count).mockReturnValue({ l2Nodes: 1 } as never);
  return store;
}

function makeMockStore(overrides: Partial<IGraphStore> = {}): IGraphStore {
  return {
    projects: {
      getFirst: vi.fn().mockReturnValue(undefined),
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
      getCanarySample: vi.fn().mockReturnValue([]),
      insertNode: vi.fn(),
      insertLink: vi.fn(),
      findNodeIdByName: vi.fn(),
      findNodeIdByNodeKey: vi.fn().mockReturnValue(undefined),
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
      upsertDecision: vi.fn().mockReturnValue({ id: 1, deduped: false }),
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

/** Default: nothing to hydrate from yet, matching every pre-existing empty-graph test's implicit
 *  expectation (`tryHydrateThenDelta` short-circuits to `undefined` and the caller falls through
 *  to `runFullIngestion`, exactly as before this token existed). */
function makeMockHydrationService(
  overrides: Partial<IHydrationService> = {},
): IHydrationService {
  return {
    resolveHydrationCommit: vi.fn().mockResolvedValue(undefined),
    hydrate: vi.fn().mockResolvedValue({
      hydrated: false,
      nodesLoaded: 0,
      edgesLoaded: 0,
      edgesDropped: 0,
    }),
    importL3Cards: vi.fn().mockResolvedValue({ cardsFound: 0, imported: 0 }),
    isStale: vi.fn().mockResolvedValue(false),
    markSynced: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function registerDefaultPersistenceMocks(store: IGraphStore = makeMockStore()) {
  const openStoreSpy = vi
    .fn<[GraphStoreOpenOptions], Promise<IGraphStore>>()
    .mockResolvedValue(store);
  docuviaFactory.register(TOKENS.GraphStoreOpener, () => openStoreSpy);
  docuviaFactory.register(TOKENS.GitProvider, () => makeMockGitProvider());
  docuviaFactory.register(TOKENS.HydrationService, () =>
    makeMockHydrationService(),
  );
  return { store, openStoreSpy };
}

function makeMockKnowledgeGit(
  overrides: Partial<IKnowledgeGitService> = {},
): IKnowledgeGitService {
  return {
    ensureKnowledgeBranch: vi.fn(),
    installPostCommitHook: vi.fn(),
    installPostMergeHook: vi.fn(),
    installPrePushHook: vi.fn(),
    removePostCommitHook: vi.fn(),
    removePostMergeHook: vi.fn(),
    removePrePushHook: vi.fn(),
    repairDuplicatePostCommitHook: vi.fn(),
    deleteKnowledgeBranch: vi.fn(),
    packSnapshotToKnowledgeBranch: vi.fn(),
    syncKnowledgeBranch: vi.fn(),
    resolveNewestSourceTrailerSha: vi.fn().mockResolvedValue(undefined),
    runUnderKnowledgeLock: vi.fn().mockImplementation((_cwd, fn) => fn()),
    ...overrides,
  };
}

/**
 * `AnalyzeWorkflow.execute()`'s no-arg branch — auto mode (PLAT-007 Tier A;
 * phase1-decision-integration.md §6). Tests here cover only the *dispatch* decision (fast-path /
 * empty-graph / fallback-resolution-order); `runFullIngestion`/`runDeltaIngestion` are mocked
 * (see the top-of-file `vi.mock` calls) and get their own dedicated behavior tests.
 */
describe("AnalyzeWorkflow.execute() — auto mode (no targetPath)", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "docuvia-analyze-workflow-test-"),
    );
    resetFactoryForTests();
    vi.mocked(runFullIngestion).mockClear();
    vi.mocked(runDeltaIngestion).mockClear();
  });

  afterEach(() => {
    docuviaFactory.reset();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("fast-path noop: HEAD equal to the last-ingested-source-sha meta key exits immediately without dispatching full or delta ingestion", async () => {
    const store = withContent({
      meta: {
        get: vi
          .fn()
          .mockImplementation((key: string) =>
            key === GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA
              ? "same-sha"
              : undefined,
          ),
        set: vi.fn(),
      },
    });
    const { openStoreSpy } = registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({
        getHeadSha: vi.fn().mockResolvedValue("same-sha"),
      }),
    );
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    const result = await new AnalyzeWorkflow(
      tmpDir,
      createMockLogger(),
    ).execute();

    expect(result).toEqual({
      kind: "autoDeltaNoop",
      headSha: "same-sha",
      dirtyWorktree: false,
    });
    expect(runFullIngestion).not.toHaveBeenCalled();
    expect(runDeltaIngestion).not.toHaveBeenCalled();
    expect(openStoreSpy).toHaveBeenCalledWith({
      dbPath: expect.stringContaining("local.db"),
      readonly: false,
    });

    const logPath = path.join(tmpDir, ".docuvia", "logs", "analyze.log");
    const lines = fs
      .readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines.some((l) => l.event === "analyze.delta.noop")).toBe(true);
    expect(lines.some((l) => l.event === "analyze.auto.tier_b_cap_nudge")).toBe(
      false,
    );
  });

  it("rebuilds a non-empty graph made with another caller policy, which DOCUVIA_CALLS_CALLER_POLICY once allowed, before the SHA no-op path", async () => {
    const projectId = 41;
    const policyKey = `${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}${projectId}`;
    const store = makeMockStore({
      projects: {
        getFirst: vi.fn().mockReturnValue({ id: projectId } as any),
        insert: vi.fn(),
        getOrInsert: vi.fn(),
        count: vi.fn(),
      },
      graph: {
        ...makeMockStore().graph,
        count: vi.fn().mockReturnValue({ l2Nodes: 5, l3Nodes: 0 }),
      },
      meta: {
        get: vi.fn().mockImplementation((key: string) => {
          if (key === GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA)
            return "same-sha";
          if (key === policyKey)
            return CallsProjectionCallerPolicies.EXACT_ENCLOSING_V2;
          return undefined;
        }),
        set: vi.fn(),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({
        getHeadSha: vi.fn().mockResolvedValue("same-sha"),
      }),
    );
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    await new AnalyzeWorkflow(tmpDir, createMockLogger()).execute();

    expect(runFullIngestion).toHaveBeenCalledTimes(1);
    expect(runDeltaIngestion).not.toHaveBeenCalled();
  });

  it("fast-path noop with a dirty working tree: reports dirtyWorktree=true and logs the UX-gap message/line, without changing the noop outcome (2026-07-24 C# benchmark follow-up)", async () => {
    const store = withContent({
      meta: {
        get: vi
          .fn()
          .mockImplementation((key: string) =>
            key === GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA
              ? "same-sha"
              : undefined,
          ),
        set: vi.fn(),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({
        getHeadSha: vi.fn().mockResolvedValue("same-sha"),
        getChangedFilesSince: vi
          .fn()
          .mockResolvedValue([{ file: "a.ts", status: "modified" }]),
      }),
    );
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    const logger = createMockLogger();
    const result = await new AnalyzeWorkflow(tmpDir, logger).execute();

    expect(result).toEqual({
      kind: "autoDeltaNoop",
      headSha: "same-sha",
      dirtyWorktree: true,
    });
    expect(runFullIngestion).not.toHaveBeenCalled();
    expect(runDeltaIngestion).not.toHaveBeenCalled();
    expect(
      logger.events.some(
        (e) => e.message === ANALYZE_MESSAGES.AUTO_NOOP_DIRTY_WORKTREE,
      ),
    ).toBe(true);

    const logPath = path.join(tmpDir, ".docuvia", "logs", "analyze.log");
    const lines = fs
      .readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const noopLine = lines.find((l) => l.event === "analyze.delta.noop");
    expect(noopLine?.dirtyWorktree).toBe(true);
  });

  it("§10c commit-time nudge: logs a one-line nudge (once) when the Tier B commit-cap is exceeded, without affecting the dispatch result", async () => {
    const store = withContent({
      meta: {
        get: vi.fn().mockImplementation((key: string) => {
          if (key === GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA)
            return "same-sha";
          if (key === GitConstants.META_KEY_TIER_B_CHANGED_BYTES)
            return String(GitConstants.DEFAULT_TIER_B_COMMIT_CAP_BYTES);
          return undefined;
        }),
        set: vi.fn(),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({
        getHeadSha: vi.fn().mockResolvedValue("same-sha"),
      }),
    );
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    const logger = createMockLogger();
    const result = await new AnalyzeWorkflow(tmpDir, logger).execute();

    expect(result).toEqual({
      kind: "autoDeltaNoop",
      headSha: "same-sha",
      dirtyWorktree: false,
    });
    expect(
      logger.events.filter(
        (e) => e.message === ANALYZE_MESSAGES.TIER_B_CAP_NUDGE,
      ).length,
    ).toBe(1);

    const logPath = path.join(tmpDir, ".docuvia", "logs", "analyze.log");
    const lines = fs
      .readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(
      lines.filter((l) => l.event === "analyze.auto.tier_b_cap_nudge").length,
    ).toBe(1);
  });

  it("§10c commit-time nudge: no nudge when the commit-cap key is absent (pre-Slice-3 workspace) -- matches isTierBCommitCapExceeded's inactive-when-absent contract", async () => {
    const store = makeMockStore({
      meta: {
        get: vi
          .fn()
          .mockImplementation((key: string) =>
            key === GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA
              ? "same-sha"
              : undefined,
          ),
        set: vi.fn(),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({
        getHeadSha: vi.fn().mockResolvedValue("same-sha"),
      }),
    );
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    const logger = createMockLogger();
    await new AnalyzeWorkflow(tmpDir, logger).execute();

    expect(
      logger.events.some(
        (e) => e.message === ANALYZE_MESSAGES.TIER_B_CAP_NUDGE,
      ),
    ).toBe(false);
  });

  it("dispatches to runFullIngestion when the graph has no project row", async () => {
    const store = makeMockStore({
      projects: {
        getFirst: vi.fn().mockReturnValue(undefined),
        insert: vi.fn(),
        getOrInsert: vi.fn(),
        count: vi.fn(),
      },
      graph: {
        ...makeMockStore().graph,
        count: vi.fn().mockReturnValue({ l2Nodes: 5, l3Nodes: 0 }),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    const result = await new AnalyzeWorkflow(
      tmpDir,
      createMockLogger(),
    ).execute();

    expect(runFullIngestion).toHaveBeenCalledTimes(1);
    expect(runDeltaIngestion).not.toHaveBeenCalled();
    expect(result.kind).toBe("autoFullIngestion");
  });

  it("dispatches to runFullIngestion when the graph has a project row but zero L2 nodes", async () => {
    const store = makeMockStore({
      projects: {
        getFirst: vi.fn().mockReturnValue({ id: 1 } as any),
        insert: vi.fn(),
        getOrInsert: vi.fn(),
        count: vi.fn(),
      },
      graph: {
        ...makeMockStore().graph,
        count: vi.fn().mockReturnValue({ l2Nodes: 0, l3Nodes: 0 }),
      },
      meta: {
        get: vi
          .fn()
          .mockImplementation((key: string) =>
            key === `${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}1`
              ? DEFAULT_CALLS_PROJECTION_CALLER_POLICY
              : undefined,
          ),
        set: vi.fn(),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    await new AnalyzeWorkflow(tmpDir, createMockLogger()).execute();

    expect(runFullIngestion).toHaveBeenCalledTimes(1);
    expect(runDeltaIngestion).not.toHaveBeenCalled();
  });

  it("roadmap item #11 (hydrate-then-delta): hydrates from the already-populated knowledge branch and delta-ingests from its paired Docuvia-Source sha, instead of a full re-parse, when local.db's graph is empty", async () => {
    const store = makeMockStore({
      projects: {
        getFirst: vi.fn().mockReturnValue(undefined),
        insert: vi.fn(),
        getOrInsert: vi.fn().mockReturnValue({ id: 1 } as any),
        count: vi.fn(),
      },
      graph: {
        ...makeMockStore().graph,
        count: vi.fn().mockReturnValue({ l2Nodes: 0, l3Nodes: 0 }),
      },
      meta: {
        get: vi
          .fn()
          .mockImplementation((key: string) =>
            key === `${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}1`
              ? DEFAULT_CALLS_PROJECTION_CALLER_POLICY
              : undefined,
          ),
        set: vi.fn(),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({
        getHeadSha: vi.fn().mockResolvedValue("new-sha"),
        getCommitLog: vi.fn().mockResolvedValue([
          {
            sha: "knowledge-sha-1",
            message: `Snapshot [old-sha]\n\n${GitConstants.SOURCE_COMMIT_TRAILER_KEY}: old-sha`,
          },
        ]),
      }),
    );
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    const hydrationService = makeMockHydrationService({
      resolveHydrationCommit: vi.fn().mockResolvedValue("knowledge-sha-1"),
      hydrate: vi.fn().mockResolvedValue({
        hydrated: true,
        knowledgeSha: "knowledge-sha-1",
        sourceSha: "old-sha",
        nodesLoaded: 10,
        edgesLoaded: 4,
        edgesDropped: 0,
      }),
      importL3Cards: vi.fn().mockResolvedValue({ cardsFound: 0, imported: 0 }),
    });
    docuviaFactory.register(TOKENS.HydrationService, () => hydrationService);
    docuviaFactory.lock();

    const result = await new AnalyzeWorkflow(
      tmpDir,
      createMockLogger(),
    ).execute();

    expect(hydrationService.hydrate).toHaveBeenCalledWith(tmpDir, store);
    expect(runFullIngestion).not.toHaveBeenCalled();
    expect(runDeltaIngestion).toHaveBeenCalledWith(
      expect.objectContaining({
        fromSha: "old-sha",
        headSha: "new-sha",
        projectId: 1,
      }),
    );
    expect(result.kind).toBe("autoDelta");
  });

  it.each([["loaded-sha"], [undefined]])(
    "[state-diff] continues from the commit that was loaded (%s), not from the one looked up before the branch moved (#651)",
    async (sourceSha) => {
      const store = makeMockStore({
        projects: {
          getFirst: vi.fn().mockReturnValue(undefined),
          insert: vi.fn(),
          getOrInsert: vi.fn().mockReturnValue({ id: 1 } as any),
          count: vi.fn(),
        },
        graph: {
          ...makeMockStore().graph,
          count: vi.fn().mockReturnValue({ l2Nodes: 0, l3Nodes: 0 }),
        },
        meta: {
          get: vi
            .fn()
            .mockImplementation((key: string) =>
              key === `${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}1`
                ? DEFAULT_CALLS_PROJECTION_CALLER_POLICY
                : undefined,
            ),
          set: vi.fn(),
        },
      });
      registerDefaultPersistenceMocks(store);
      docuviaFactory.register(TOKENS.GitProvider, () =>
        makeMockGitProvider({
          getHeadSha: vi.fn().mockResolvedValue("new-sha"),
          getCommitLog: vi.fn().mockResolvedValue([
            {
              sha: "knowledge-sha-1",
              message: `Snapshot [old-sha]\n\n${GitConstants.SOURCE_COMMIT_TRAILER_KEY}: old-sha`,
            },
          ]),
        }),
      );
      docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
        makeMockKnowledgeGit(),
      );
      const hydrationService = makeMockHydrationService({
        resolveHydrationCommit: vi.fn().mockResolvedValue("knowledge-sha-1"),
        hydrate: vi.fn().mockResolvedValue({
          hydrated: true,
          knowledgeSha: "knowledge-sha-2",
          sourceSha,
          nodesLoaded: 10,
          edgesLoaded: 4,
          edgesDropped: 0,
        }),
        importL3Cards: vi
          .fn()
          .mockResolvedValue({ cardsFound: 0, imported: 0 }),
      });
      docuviaFactory.register(TOKENS.HydrationService, () => hydrationService);
      docuviaFactory.lock();

      await new AnalyzeWorkflow(tmpDir, createMockLogger()).execute();

      if (sourceSha) {
        expect(runDeltaIngestion).toHaveBeenCalledWith(
          expect.objectContaining({ fromSha: sourceSha, headSha: "new-sha" }),
        );
      } else {
        expect(runDeltaIngestion).not.toHaveBeenCalled();
        expect(runFullIngestion).toHaveBeenCalled();
      }
    },
  );

  it("roadmap item #11 (hydrate-then-delta): falls back to runFullIngestion unchanged when the knowledge branch has nothing to hydrate from yet", async () => {
    const store = makeMockStore({
      projects: {
        getFirst: vi.fn().mockReturnValue(undefined),
        insert: vi.fn(),
        getOrInsert: vi.fn(),
        count: vi.fn(),
      },
      graph: {
        ...makeMockStore().graph,
        count: vi.fn().mockReturnValue({ l2Nodes: 0, l3Nodes: 0 }),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({ getHeadSha: vi.fn().mockResolvedValue("new-sha") }),
    );
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    const hydrationService = makeMockHydrationService({
      resolveHydrationCommit: vi.fn().mockResolvedValue(undefined),
    });
    docuviaFactory.register(TOKENS.HydrationService, () => hydrationService);
    docuviaFactory.lock();

    const result = await new AnalyzeWorkflow(
      tmpDir,
      createMockLogger(),
    ).execute();

    expect(hydrationService.resolveHydrationCommit).toHaveBeenCalled();
    expect(hydrationService.hydrate).not.toHaveBeenCalled();
    expect(runFullIngestion).toHaveBeenCalledTimes(1);
    expect(runDeltaIngestion).not.toHaveBeenCalled();
    expect(result.kind).toBe("autoFullIngestion");
  });

  it("roadmap item #11 (hydrate-then-delta): falls back to runFullIngestion unchanged when the resolved knowledge commit carries no Docuvia-Source trailer to pair it with", async () => {
    const store = makeMockStore({
      projects: {
        getFirst: vi.fn().mockReturnValue(undefined),
        insert: vi.fn(),
        getOrInsert: vi.fn(),
        count: vi.fn(),
      },
      graph: {
        ...makeMockStore().graph,
        count: vi.fn().mockReturnValue({ l2Nodes: 0, l3Nodes: 0 }),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({
        getHeadSha: vi.fn().mockResolvedValue("new-sha"),
        getCommitLog: vi.fn().mockResolvedValue([]),
      }),
    );
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    const hydrationService = makeMockHydrationService({
      resolveHydrationCommit: vi
        .fn()
        .mockResolvedValue("knowledge-sha-unstamped"),
    });
    docuviaFactory.register(TOKENS.HydrationService, () => hydrationService);
    docuviaFactory.lock();

    const result = await new AnalyzeWorkflow(
      tmpDir,
      createMockLogger(),
    ).execute();

    expect(hydrationService.hydrate).not.toHaveBeenCalled();
    expect(runFullIngestion).toHaveBeenCalledTimes(1);
    expect(runDeltaIngestion).not.toHaveBeenCalled();
    expect(result.kind).toBe("autoFullIngestion");
  });

  it("dispatches to runDeltaIngestion with the meta-key sha as the baseline when the graph is non-empty and HEAD has moved", async () => {
    const store = makeMockStore({
      projects: {
        getFirst: vi.fn().mockReturnValue({ id: 1 } as any),
        insert: vi.fn(),
        getOrInsert: vi.fn(),
        count: vi.fn(),
      },
      graph: {
        ...makeMockStore().graph,
        count: vi.fn().mockReturnValue({ l2Nodes: 5, l3Nodes: 0 }),
      },
      meta: {
        get: vi.fn().mockImplementation((key: string) => {
          if (key === GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA)
            return "old-sha";
          if (key === `${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}1`)
            return DEFAULT_CALLS_PROJECTION_CALLER_POLICY;
          return undefined;
        }),
        set: vi.fn(),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({ getHeadSha: vi.fn().mockResolvedValue("new-sha") }),
    );
    const knowledgeGit = makeMockKnowledgeGit();
    docuviaFactory.register(TOKENS.KnowledgeGitService, () => knowledgeGit);
    docuviaFactory.lock();

    await new AnalyzeWorkflow(tmpDir, createMockLogger()).execute();

    expect(knowledgeGit.resolveNewestSourceTrailerSha).not.toHaveBeenCalled();
    expect(runDeltaIngestion).toHaveBeenCalledWith(
      expect.objectContaining({ fromSha: "old-sha", headSha: "new-sha" }),
    );
    expect(runFullIngestion).not.toHaveBeenCalled();
  });

  it("fallback resolution order: falls back to the newest Docuvia-Source trailer when the meta key is absent (pre-Slice-2 workspace)", async () => {
    const store = makeMockStore({
      projects: {
        getFirst: vi.fn().mockReturnValue({ id: 1 } as any),
        insert: vi.fn(),
        getOrInsert: vi.fn(),
        count: vi.fn(),
      },
      graph: {
        ...makeMockStore().graph,
        count: vi.fn().mockReturnValue({ l2Nodes: 5, l3Nodes: 0 }),
      },
      meta: {
        get: vi
          .fn()
          .mockImplementation((key: string) =>
            key === `${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}1`
              ? DEFAULT_CALLS_PROJECTION_CALLER_POLICY
              : undefined,
          ),
        set: vi.fn(),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({ getHeadSha: vi.fn().mockResolvedValue("new-sha") }),
    );
    const knowledgeGit = makeMockKnowledgeGit({
      resolveNewestSourceTrailerSha: vi.fn().mockResolvedValue("trailer-sha"),
    });
    docuviaFactory.register(TOKENS.KnowledgeGitService, () => knowledgeGit);
    docuviaFactory.lock();

    await new AnalyzeWorkflow(tmpDir, createMockLogger()).execute();

    expect(knowledgeGit.resolveNewestSourceTrailerSha).toHaveBeenCalled();
    expect(runDeltaIngestion).toHaveBeenCalledWith(
      expect.objectContaining({ fromSha: "trailer-sha", headSha: "new-sha" }),
    );
  });

  it("fallback resolution order: falls back to a one-time full re-ingest when neither the meta key nor a knowledge-branch trailer resolves", async () => {
    const store = makeMockStore({
      projects: {
        getFirst: vi.fn().mockReturnValue({ id: 1 } as any),
        insert: vi.fn(),
        getOrInsert: vi.fn(),
        count: vi.fn(),
      },
      graph: {
        ...makeMockStore().graph,
        count: vi.fn().mockReturnValue({ l2Nodes: 5, l3Nodes: 0 }),
      },
      meta: { get: vi.fn().mockReturnValue(undefined), set: vi.fn() },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({ getHeadSha: vi.fn().mockResolvedValue("new-sha") }),
    );
    const knowledgeGit = makeMockKnowledgeGit({
      resolveNewestSourceTrailerSha: vi.fn().mockResolvedValue(undefined),
    });
    docuviaFactory.register(TOKENS.KnowledgeGitService, () => knowledgeGit);
    docuviaFactory.lock();

    const result = await new AnalyzeWorkflow(
      tmpDir,
      createMockLogger(),
    ).execute();

    expect(runFullIngestion).toHaveBeenCalledTimes(1);
    expect(runDeltaIngestion).not.toHaveBeenCalled();
    expect(result.kind).toBe("autoFullIngestion");
  });

  it("closes the store when execute() completes", async () => {
    const store = makeMockStore({
      projects: {
        getFirst: vi.fn().mockReturnValue(undefined),
        insert: vi.fn(),
        getOrInsert: vi.fn(),
        count: vi.fn(),
      },
      graph: {
        ...makeMockStore().graph,
        count: vi.fn().mockReturnValue({ l2Nodes: 0, l3Nodes: 0 }),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    await new AnalyzeWorkflow(tmpDir, createMockLogger()).execute();

    expect(store.close).toHaveBeenCalledTimes(1);
  });

  it("logs analyze.auto.error and rethrows when the run itself throws (run-level failure JSONL, phase1-decision-integration.md §6c)", async () => {
    const store = makeMockStore({
      projects: {
        getFirst: vi.fn().mockReturnValue({ id: 1 } as any),
        insert: vi.fn(),
        getOrInsert: vi.fn(),
        count: vi.fn(),
      },
      graph: {
        ...makeMockStore().graph,
        count: vi.fn().mockReturnValue({ l2Nodes: 5, l3Nodes: 0 }),
      },
      meta: {
        get: vi.fn().mockImplementation((key: string) => {
          if (key === GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA)
            return "old-sha";
          if (key === `${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}1`)
            return DEFAULT_CALLS_PROJECTION_CALLER_POLICY;
          return undefined;
        }),
        set: vi.fn(),
      },
    });
    registerDefaultPersistenceMocks(store);
    docuviaFactory.register(TOKENS.GitProvider, () =>
      makeMockGitProvider({ getHeadSha: vi.fn().mockResolvedValue("new-sha") }),
    );
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    vi.mocked(runDeltaIngestion).mockRejectedValueOnce(
      new Error("boom: delta ingestion exploded"),
    );

    await expect(
      new AnalyzeWorkflow(tmpDir, createMockLogger()).execute(),
    ).rejects.toThrow("boom: delta ingestion exploded");

    expect(store.close).toHaveBeenCalledTimes(1);

    const logPath = path.join(tmpDir, ".docuvia", "logs", "analyze.log");
    const lines = fs
      .readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const errorLine = lines.find((l) => l.event === "analyze.auto.error");
    expect(errorLine).toBeDefined();
    expect(errorLine!.message).toBe("boom: delta ingestion exploded");
  });

  it("logs analyze.auto.error and rethrows when the store open itself fails (DB_OPEN_FAILED — e.g. corrupted local.db in a background hook-fired run)", async () => {
    const openStoreSpy = vi
      .fn<[GraphStoreOpenOptions], Promise<IGraphStore>>()
      .mockRejectedValue(
        new DocuviaError(
          ErrorCodes.DB_OPEN_FAILED,
          "Failed to open the local database",
        ),
      );
    docuviaFactory.register(TOKENS.GraphStoreOpener, () => openStoreSpy);
    docuviaFactory.register(TOKENS.GitProvider, () => makeMockGitProvider());
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    await expect(
      new AnalyzeWorkflow(tmpDir, createMockLogger()).execute(),
    ).rejects.toThrow("Failed to open the local database");

    expect(runFullIngestion).not.toHaveBeenCalled();
    expect(runDeltaIngestion).not.toHaveBeenCalled();

    const logPath = path.join(tmpDir, ".docuvia", "logs", "analyze.log");
    const lines = fs
      .readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const errorLine = lines.find((l) => l.event === "analyze.auto.error");
    expect(errorLine).toBeDefined();
    expect(errorLine!.message).toBe("Failed to open the local database");
  });
});

describe("AnalyzeWorkflow.execute() — Tier B batch (escalateToLsp)", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "docuvia-analyze-workflow-tierb-test-"),
    );
    resetFactoryForTests();
    vi.mocked(runTierBBatch).mockClear();
  });

  afterEach(() => {
    docuviaFactory.reset();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("threads options.full: true through to runTierBBatch's deps (typescript-cli-benchmark.md §5.3/§5.7 item 1)", async () => {
    registerDefaultPersistenceMocks();
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    await new AnalyzeWorkflow(tmpDir, createMockLogger(), {
      escalateToLsp: true,
      full: true,
    }).execute();

    expect(runTierBBatch).toHaveBeenCalledWith(
      expect.objectContaining({ full: true }),
    );
  });

  it("options.full omitted threads through as undefined -- byte-identical to today's behavior (regression guard)", async () => {
    registerDefaultPersistenceMocks();
    docuviaFactory.register(TOKENS.KnowledgeGitService, () =>
      makeMockKnowledgeGit(),
    );
    docuviaFactory.lock();

    await new AnalyzeWorkflow(tmpDir, createMockLogger(), {
      escalateToLsp: true,
    }).execute();

    expect(runTierBBatch).toHaveBeenCalledWith(
      expect.objectContaining({ full: undefined }),
    );
  });
});

describe("AnalyzeWorkflow.execute() — which mode wins", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "docuvia-analyze-workflow-extraction-test-"),
    );
    resetFactoryForTests();
    // Default: empty graph (no project row) — persistDecisions() warns and skips rather than
    // throwing "no provider registered" for tests that don't care about persistence. Tests that
    // exercise the persistence path itself re-register a more specific store before locking.
    registerDefaultPersistenceMocks();
  });

  afterEach(() => {
    docuviaFactory.reset();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("dispatches to the agent-authored write path when agentAuthoredDecisions is set even though targetPath is also set (issue #42 -- the one dispatch-order regression that would silently break agent-authored mode)", async () => {
    fs.writeFileSync(path.join(tmpDir, "sample.ts"), "export const x = 1;\n");
    docuviaFactory.lock();

    const agentAuthoredDecisions = [
      {
        title: "Agent-authored decision",
        nodeType: "decision" as const,
        content: "Written verbatim, no LLM call.",
        confidence: 0.9,
      },
    ];

    const result = await new AnalyzeWorkflow(tmpDir, createMockLogger(), {
      targetPath: "sample.ts",
      agentAuthoredDecisions,
    }).execute();

    expect(result).toMatchObject({
      kind: "decisionExtraction",
      targetPath: "sample.ts",
      decisions: agentAuthoredDecisions,
    });
  });

  it("dispatches to the flush-staged-l3 path first -- before agentAuthoredDecisions/targetPath/escalateToLsp -- when flushStagedL3 is set (issue #42 -- the dispatch-order regression that would silently break the post-commit flush)", async () => {
    // commit-l3-write disabled -> runFlushStagedL3's own fast, no-docuviaFactory-touch no-op path
    // -- isolates the dispatch decision under test the same way the agent-authored test above
    // isolates its own dispatch decision (a full flush's heavier implementation is covered by
    // run-flush-staged-l3.unit.test.ts). Deliberately registers nothing: if
    // execute() ever dispatched to the wrong branch instead (targetPath/agentAuthoredDecisions or
    // escalateToLsp, both set below purely to prove dispatch order -- never true together in a
    // real invocation), that branch would try to resolve an unregistered token and throw loudly,
    // rather than this test silently passing regardless of dispatch order.
    const dir = path.join(tmpDir, ".docuvia");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "hooks-config.json"),
      JSON.stringify({ "commit-l3-write": false }),
    );
    docuviaFactory.lock();

    const result = await new AnalyzeWorkflow(tmpDir, createMockLogger(), {
      flushStagedL3: true,
      targetPath: "sample.ts",
      agentAuthoredDecisions: [
        {
          title: "Should never be reached",
          nodeType: "decision" as const,
          content: "content",
          confidence: 0.5,
        },
      ],
      escalateToLsp: true,
    }).execute();

    expect(result).toMatchObject({
      kind: "flushStagedL3",
      skippedDisabled: true,
    });
  });
});

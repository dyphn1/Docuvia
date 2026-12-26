import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  docuviaFactory,
  TOKENS,
  resetFactoryForTests,
  createMockLogger,
  DocuviaError,
  ErrorCodes,
  type GraphStoreOpenOptions,
  type IGraphStore,
  type IHydrationService,
} from "@workspace/contracts";
import { ensureHydrated } from "./ensure-hydrated.js";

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

describe("ensureHydrated()", () => {
  beforeEach(() => {
    resetFactoryForTests();
  });

  afterEach(() => {
    docuviaFactory.reset();
  });

  it("hydrates when IHydrationService.isStale() says the store is stale", async () => {
    const store = makeMockStore();
    docuviaFactory.register(TOKENS.GraphStoreOpener, () =>
      vi
        .fn<[GraphStoreOpenOptions], Promise<IGraphStore>>()
        .mockResolvedValue(store),
    );
    const hydrationService: IHydrationService = {
      resolveHydrationCommit: vi.fn(),
      isStale: vi.fn().mockResolvedValue(true),
      markSynced: vi.fn(),
      hydrate: vi.fn().mockResolvedValue({
        hydrated: true,
        nodesLoaded: 1,
        edgesLoaded: 0,
        edgesDropped: 0,
      }),
      importL3Cards: vi.fn().mockResolvedValue({ cardsFound: 0, imported: 0 }),
    };
    docuviaFactory.register(TOKENS.HydrationService, () => hydrationService);
    docuviaFactory.lock();

    await ensureHydrated("/workspace/demo", createMockLogger());

    expect(hydrationService.hydrate).toHaveBeenCalledWith(
      "/workspace/demo",
      store,
    );
    expect(store.close).toHaveBeenCalledTimes(1);
  });

  it("does not hydrate when IHydrationService.isStale() says the store is up to date", async () => {
    const store = makeMockStore();
    docuviaFactory.register(TOKENS.GraphStoreOpener, () =>
      vi.fn().mockResolvedValue(store),
    );
    const hydrationService: IHydrationService = {
      resolveHydrationCommit: vi.fn(),
      isStale: vi.fn().mockResolvedValue(false),
      markSynced: vi.fn(),
      hydrate: vi.fn(),
      importL3Cards: vi.fn().mockResolvedValue({ cardsFound: 0, imported: 0 }),
    };
    docuviaFactory.register(TOKENS.HydrationService, () => hydrationService);
    docuviaFactory.lock();

    await ensureHydrated("/workspace/demo", createMockLogger());

    expect(hydrationService.hydrate).not.toHaveBeenCalled();
    expect(store.close).toHaveBeenCalledTimes(1);
  });

  it("logs a warning and does not throw when hydrate() refuses (destructive-rebuild guard tripped); store.close() still runs exactly once", async () => {
    const store = makeMockStore();
    docuviaFactory.register(TOKENS.GraphStoreOpener, () =>
      vi.fn().mockResolvedValue(store),
    );
    const logger = createMockLogger();
    const hydrationService: IHydrationService = {
      resolveHydrationCommit: vi.fn(),
      isStale: vi.fn().mockResolvedValue(true),
      markSynced: vi.fn(),
      hydrate: vi.fn().mockResolvedValue({
        hydrated: false,
        refused: true,
        refusalReason: "catastrophic-shrink",
        nodesLoaded: 0,
        edgesLoaded: 0,
        edgesDropped: 0,
      }),
      importL3Cards: vi.fn().mockResolvedValue({ cardsFound: 0, imported: 0 }),
    };
    docuviaFactory.register(TOKENS.HydrationService, () => hydrationService);
    docuviaFactory.lock();

    await expect(
      ensureHydrated("/workspace/demo", logger),
    ).resolves.toBeUndefined();

    expect(logger.events).toContainEqual(
      expect.objectContaining({
        level: "warn",
        context: expect.objectContaining({
          refusalReason: "catastrophic-shrink",
        }),
      }),
    );
    expect(store.close).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "[error-handling] goes on with the current graph when another command keeps the database locked (#634)",
      Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" }),
      undefined,
    ],
    [
      "[error-handling] does not hide any other failure",
      new Error("disk full"),
      "disk full",
    ],
  ])("%s", async (_name, cause, thrown) => {
    const store = makeMockStore();
    docuviaFactory.register(TOKENS.GraphStoreOpener, () =>
      vi.fn().mockResolvedValue(store),
    );
    const failure = new DocuviaError(
      ErrorCodes.DB_QUERY_FAILED,
      cause.message,
      cause,
    );
    docuviaFactory.register(TOKENS.HydrationService, () => ({
      resolveHydrationCommit: vi.fn(),
      isStale: vi.fn().mockResolvedValue(true),
      markSynced: vi.fn(),
      hydrate: vi.fn().mockRejectedValue(failure),
      importL3Cards: vi.fn(),
    }));
    docuviaFactory.lock();
    const logger = createMockLogger();

    const outcome = await ensureHydrated("/workspace/demo", logger).then(
      () => undefined,
      (error: Error) => error.message,
    );

    expect(outcome).toBe(thrown);
    expect(logger.events.map((event) => event.level)).toEqual(
      thrown ? [] : ["warn"],
    );
    expect(store.close).toHaveBeenCalledTimes(1);
  });

  it("silently returns (does not throw) when the store can't be opened, leaving the caller's own openStore() to surface the error", async () => {
    docuviaFactory.register(TOKENS.GraphStoreOpener, () =>
      vi.fn().mockRejectedValue(new Error("ENOENT")),
    );
    const hydrationService: IHydrationService = {
      resolveHydrationCommit: vi.fn(),
      isStale: vi.fn(),
      markSynced: vi.fn(),
      hydrate: vi.fn(),
      importL3Cards: vi.fn().mockResolvedValue({ cardsFound: 0, imported: 0 }),
    };
    docuviaFactory.register(TOKENS.HydrationService, () => hydrationService);
    docuviaFactory.lock();

    await expect(
      ensureHydrated("/workspace/demo", createMockLogger()),
    ).resolves.toBeUndefined();
    expect(hydrationService.isStale).not.toHaveBeenCalled();
  });
});

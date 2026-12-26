import { describe, it, expect, vi } from "vitest";
import {
  CURRENT_NODE_KEY_FORMAT_VERSION,
  GitConstants,
} from "@workspace/contracts";
import type { IGitProvider, IGraphStore } from "@workspace/contracts";
import { stampFullIngestionForTierB } from "./stamp-full-ingestion-for-tier-b.js";
import { readTierBQueue } from "../analyze/tier-b-queue.js";

function makeMockStore(): IGraphStore {
  const meta = new Map<string, string>();
  return {
    projects: {
      getFirst: vi.fn(),
      insert: vi.fn(),
      getOrInsert: vi.fn(),
      count: vi.fn(),
    },
    files: {
      getAllHashes: vi.fn().mockReturnValue([]),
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
      deleteNodesForPath: vi.fn().mockReturnValue([]),
      getSemanticCoverage: vi.fn(),
      getCanarySample: vi.fn().mockReturnValue([]),
      insertNode: vi.fn().mockReturnValue(1),
      insertLink: vi.fn(),
      findNodeIdByName: vi.fn(),
      findNodeIdByNodeKey: vi.fn(),
      count: vi.fn().mockReturnValue({ l2Nodes: 0, l3Nodes: 0 }),
      findNodesForChangedFiles: vi.fn().mockReturnValue([]),
      findNodeByName: vi.fn(),
      getIncomingEdges: vi.fn(),
      getOutgoingEdges: vi.fn(),
      getIncomingRelations: vi.fn(),
      getOutgoingRelations: vi.fn(),
      getAllNodes: vi.fn().mockReturnValue([]),
      getNamesInFiles: vi.fn(() => []),
      getAllLinks: vi.fn().mockReturnValue([]),
      bulkLoadGraph: vi.fn(),
      pruneOrphanedLinks: vi.fn().mockReturnValue(0),
      getExternalIncomingLinks: vi.fn().mockReturnValue([]),
      withFtsSyncSuspended: (fn: any) => fn(),
    },
    l3: {
      getById: vi.fn(),
      getAllAnchored: vi.fn().mockReturnValue([]),
      getAllExportable: vi.fn().mockReturnValue([]),
      getByL2NodeId: vi.fn(),
      upsertDecision: vi.fn(),
      importCard: vi.fn(),
      updateValidityStatus: vi.fn(),
    },
    fts: { searchL2Nodes: vi.fn(), searchL3Nodes: vi.fn() },
    meta: {
      get: vi.fn((key: string) => meta.get(key)),
      set: vi.fn((key: string, value: string) => {
        meta.set(key, value);
      }),
    },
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
    pruneMissingFiles: vi
      .fn()
      .mockReturnValue({ prunedFiles: 0, prunedNodes: 0 }),
  };
}

function makeMockGitProvider(headSha: string | undefined): IGitProvider {
  return {
    getHeadSha: vi.fn().mockResolvedValue(headSha),
  } as unknown as IGitProvider;
}

describe("stampFullIngestionForTierB()", () => {
  const parsedResults = [
    {
      file: "src/a.ts",
      hash: "hash-a",
      data: { imports: [], exports: [], functions: [], classes: [], calls: [] },
      language: "typescript",
    },
  ];

  it("writes the last-ingested-source-sha meta key to headSha", async () => {
    const store = makeMockStore();
    const git = makeMockGitProvider("cafebabecafebabecafebabecafebabecafebabe");

    await stampFullIngestionForTierB({
      store,
      git,
      workspaceRoot: "/workspace",
      parsedResults,
    });

    expect(store.meta.set).toHaveBeenCalledWith(
      GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
      "cafebabecafebabecafebabecafebabecafebabe",
    );
  });

  it("stamps the node_key format version to CURRENT_NODE_KEY_FORMAT_VERSION (GRPH-006)", async () => {
    const store = makeMockStore();
    const git = makeMockGitProvider("cafebabecafebabecafebabecafebabecafebabe");

    await stampFullIngestionForTierB({
      store,
      git,
      workspaceRoot: "/workspace",
      parsedResults,
    });

    expect(store.meta.set).toHaveBeenCalledWith(
      GitConstants.META_KEY_NODE_KEY_FORMAT_VERSION,
      CURRENT_NODE_KEY_FORMAT_VERSION,
    );
  });

  it("queues every parsed file for Tier B, keyed by headSha", async () => {
    const store = makeMockStore();
    const git = makeMockGitProvider("cafebabecafebabecafebabecafebabecafebabe");

    await stampFullIngestionForTierB({
      store,
      git,
      workspaceRoot: "/workspace",
      parsedResults,
    });

    expect(readTierBQueue(store)).toEqual([
      {
        file: "src/a.ts",
        commitSha: "cafebabecafebabecafebabecafebabecafebabe",
      },
    ]);
  });

  it("[boundary] only marks the end of the ingestion when there is no commit (#672)", async () => {
    const store = makeMockStore();
    await stampFullIngestionForTierB({
      store,
      git: makeMockGitProvider(undefined),
      workspaceRoot: "/workspace",
      parsedResults,
    });

    expect((store.meta.set as any).mock.calls).toEqual([
      [GitConstants.META_KEY_INGESTED_WITHOUT_COMMIT, "true"],
    ]);
  });

  it("does not queue anything when nothing was parsed, even with a valid headSha", async () => {
    const store = makeMockStore();
    const git = makeMockGitProvider("cafebabecafebabecafebabecafebabecafebabe");

    await stampFullIngestionForTierB({
      store,
      git,
      workspaceRoot: "/workspace",
      parsedResults: [],
    });

    expect(store.meta.set).toHaveBeenCalledWith(
      GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
      "cafebabecafebabecafebabecafebabecafebabe",
    );
    expect(readTierBQueue(store)).toEqual([]);
  });
});

import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createNoopLogger,
  CURRENT_NODE_KEY_FORMAT_VERSION,
  docuviaFactory,
  GitConstants,
  TOKENS,
  type IGitProvider,
  type IGraphStore,
} from "@workspace/contracts";
import { AnalyzeResultKind } from "../workflows/analyze/analyze-result.js";
import { openWorktreeGraph } from "./open-worktree-graph.js";

const ingest = vi.hoisted(() => vi.fn());
vi.mock("../workflows/analyze/run-delta-ingestion.js", () => ({
  runDeltaIngestion: ingest,
}));

// TDD-SOURCE: a copy that is incomplete or not private is never used

const SHA = "a".repeat(40);
const FORMAT = GitConstants.META_KEY_NODE_KEY_FORMAT_VERSION;

describe("openWorktreeGraph", () => {
  let root: string;
  let opened: string[];
  let copyMeta: Record<string, string>;
  let changes: Array<{ file: string; status: string; unreadable?: true }>;

  function store(meta: Record<string, string>): IGraphStore {
    return {
      meta: {
        get: (key: string) => meta[key],
        set: (key: string, value: string) => void (meta[key] = value),
      },
      projects: { getFirst: () => ({ id: 1 }) },
      graph: {
        findNodeByName: () => ({ name: "run" }),
        count: () => ({ l2Nodes: 1 }),
      },
      copyTo: async (file: string) => writeFileSync(file, "copy"),
      close: async () => undefined,
    } as unknown as IGraphStore;
  }
  const open = () => openWorktreeGraph(root, "run", createNoopLogger());
  const copies = () =>
    readdirSync(join(root, ".docuvia/worktree")).filter((file) =>
      /\.(db|tmp)$/.test(file),
    );

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "worktree-graph-"));
    mkdirSync(join(root, ".docuvia"));
    writeFileSync(join(root, ".docuvia/local.db"), "db");
    writeFileSync(join(root, "a.ts"), "run();");
    changes = [{ file: "a.ts", status: "modified" }];
    const meta = {
      [GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA]: SHA,
      [FORMAT]: CURRENT_NODE_KEY_FORMAT_VERSION,
    };
    copyMeta = { ...meta };
    docuviaFactory.register(
      TOKENS.GraphStoreOpener,
      () =>
        (async ({ dbPath }: { dbPath: string }) => {
          opened.push(dbPath);
          return store(dbPath.endsWith("local.db") ? meta : copyMeta);
        }) as never,
    );
    docuviaFactory.register(
      TOKENS.GitProvider,
      () =>
        ({
          getHeadSha: async () => SHA,
          getChangedFilesSince: async () => changes,
          listUntrackedFiles: async () => [],
        }) as unknown as IGitProvider,
    );
    opened = [];
    ingest.mockReset();
    ingest.mockResolvedValue({
      kind: AnalyzeResultKind.AUTO_DELTA,
      filesFailed: 0,
    });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("[happy] a complete copy is used, and used again", async () => {
    await open();
    const [copy, ...others] = copies();
    expect(others).toEqual([]);
    expect(opened.at(-1)).toBe(join(root, ".docuvia/worktree", copy!));
    await open();
    expect(opened.at(-1)).toBe(join(root, ".docuvia/worktree", copy!));
    expect(ingest).toHaveBeenCalledTimes(1);
  });

  it("[error-handling] a file that fails to parse leaves no copy", async () => {
    ingest.mockResolvedValue({
      kind: AnalyzeResultKind.AUTO_DELTA,
      filesFailed: 1,
    });
    expect((await open()) === undefined).toBe(true);
    expect(copies()).toEqual([]);
  });

  it("[error-handling] a graph replaced while it is copied is never ingested", async () => {
    copyMeta[FORMAT] = "old";
    expect((await open()) === undefined).toBe(true);
    copyMeta[FORMAT] = CURRENT_NODE_KEY_FORMAT_VERSION;
    copyMeta[GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA] = "b".repeat(40);
    expect((await open()) === undefined).toBe(true);
    expect(ingest).not.toHaveBeenCalled();
    expect(copies()).toEqual([]);
  });

  it("[invalid-input] an unreadable submodule is not passed off as included", async () => {
    changes.push({ file: "libs/x", status: "modified", unreadable: true });
    expect((await open()) === undefined).toBe(true);
    expect(ingest).not.toHaveBeenCalled();
  });
});

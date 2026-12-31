import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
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
  const open = (isQuick = false) =>
    openWorktreeGraph(root, "run", createNoopLogger(), isQuick);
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
    let last = Promise.resolve();
    docuviaFactory.register(TOKENS.ProcessLock, () => async () => {
      const before = last;
      let release = () => {};
      last = new Promise((resolve) => (release = resolve));
      await before;
      return { release: async () => release() };
    });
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
    expect((await open()).store === undefined).toBe(true);
    expect(copies()).toEqual([]);
  });

  it("[error-handling] a graph replaced while it is copied is never ingested", async () => {
    copyMeta[FORMAT] = "old";
    expect((await open()).store === undefined).toBe(true);
    copyMeta[FORMAT] = CURRENT_NODE_KEY_FORMAT_VERSION;
    copyMeta[GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA] = "b".repeat(40);
    expect((await open()).store === undefined).toBe(true);
    expect(ingest).not.toHaveBeenCalled();
    expect(copies()).toEqual([]);
  });

  it("[invalid-input] an unreadable submodule is not passed off as included", async () => {
    changes.push({ file: "libs/x", status: "modified", unreadable: true });
    expect((await open()).store === undefined).toBe(true);
    expect(ingest).not.toHaveBeenCalled();
  });

  // TDD-SOURCE: #824, a search waited for the copy, was stopped, and the next one started again
  it("[state-transition] a quick query never builds, and says what is missing", async () => {
    const folder = join(root, ".docuvia/worktree");
    expect(await open(true)).toEqual({
      missing: { changedFiles: 1, needsBuild: true },
    });
    expect(ingest).not.toHaveBeenCalled();

    mkdirSync(folder);
    writeFileSync(join(folder, "build.lock"), "");
    expect((await open(true)).missing?.needsBuild).toBe(false);
    // Left by a build that was stopped.
    utimesSync(join(folder, "build.lock"), new Date(0), new Date(0));
    expect((await open(true)).missing?.needsBuild).toBe(true);
    rmSync(join(folder, "build.lock"));

    await open();
    expect((await open(true)).store).toBeDefined();
  });

  it("[error-handling] a build that failed is not asked for again until something changes", async () => {
    ingest.mockResolvedValue({
      kind: AnalyzeResultKind.AUTO_DELTA,
      filesFailed: 1,
    });
    await open();
    expect((await open(true)).missing?.needsBuild).toBe(false);
    writeFileSync(join(root, "a.ts"), "run(1);");
    expect((await open(true)).missing?.needsBuild).toBe(true);
  });

  it("[concurrency] two queries build one copy, and what a stopped one left is removed", async () => {
    mkdirSync(join(root, ".docuvia/worktree"));
    writeFileSync(join(root, ".docuvia/worktree/stopped.tmp"), "half");
    await Promise.all([open(), open()]);
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(copies().filter((file) => file.endsWith(".tmp"))).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  docuviaFactory,
  resetFactoryForTests,
  TOKENS,
  type IGraphStore,
} from "@workspace/contracts";
import {
  listDirtyFiles,
  selectRelevantDirtyFiles,
} from "./resolve-dirty-worktree.js";

// TDD-SOURCE: issue #523 uncommitted changes affect the answer

function registerChanges(getChangedFilesSince: () => Promise<unknown>) {
  docuviaFactory.register(
    TOKENS.GitProvider,
    () => ({ getChangedFilesSince }) as any,
  );
  docuviaFactory.lock();
}

describe("listDirtyFiles() (#523)", () => {
  beforeEach(() => resetFactoryForTests());
  afterEach(() => docuviaFactory.reset());

  it("[happy] lists both sides of a rename and skips Docuvia's own files", async () => {
    registerChanges(async () => [
      { file: "b.ts", oldFile: "a.ts", status: "renamed" },
      { file: ".docuvia/local.db", status: "added" },
      { file: "b.ts", status: "modified" },
    ]);
    expect(await listDirtyFiles("/ws")).toEqual(["a.ts", "b.ts"]);
  });

  it("[error-handling] fails open without a provider or when git throws", async () => {
    docuviaFactory.lock();
    expect(await listDirtyFiles("/ws")).toEqual([]);
    docuviaFactory.reset();
    resetFactoryForTests();
    registerChanges(async () => {
      throw new Error("git exploded");
    });
    expect(await listDirtyFiles("/ws")).toEqual([]);
  });
});

describe("selectRelevantDirtyFiles() (#523)", () => {
  it("[invalid-input] a target the graph does not know has no relevant files", () => {
    const store = {
      graph: { findNodeByName: () => undefined },
    } as unknown as IGraphStore;
    expect(selectRelevantDirtyFiles(store, "nope", ["a.ts"])).toEqual([]);
  });
});

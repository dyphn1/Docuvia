import { describe, it, expect, vi } from "vitest";
import type { IGraphStore } from "@workspace/contracts";
import {
  CURRENT_NODE_KEY_FORMAT_VERSION,
  GitConstants,
} from "@workspace/contracts";
import {
  isNodeKeyFormatStale,
  lacksCBindings,
} from "./node-key-format-guard.js";

function makeStore(stamped: string | undefined): IGraphStore {
  return {
    meta: {
      get: vi.fn().mockImplementation((key: string) => {
        if (key === GitConstants.META_KEY_NODE_KEY_FORMAT_VERSION) {
          return stamped;
        }
        return undefined;
      }),
      set: vi.fn(),
    },
  } as unknown as IGraphStore;
}

describe("isNodeKeyFormatStale() (GRPH-006)", () => {
  it("is true when no stamp exists at all (pre-Slice graph)", () => {
    const store = makeStore(undefined);
    expect(isNodeKeyFormatStale(store)).toBe(true);
  });

  it("is true when the stamp is an old literal version", () => {
    const store = makeStore("1");
    expect(isNodeKeyFormatStale(store)).toBe(true);
  });

  it("is false when the stamp equals CURRENT_NODE_KEY_FORMAT_VERSION", () => {
    const store = makeStore(CURRENT_NODE_KEY_FORMAT_VERSION);
    expect(isNodeKeyFormatStale(store)).toBe(false);
  });
});

describe("lacksCBindings() (#766)", () => {
  const graphOf = (filePath: string, bindings?: string) =>
    ({
      meta: { get: () => bindings, set: vi.fn() },
      files: { getAllHashes: () => [{ filePath, contentHash: "h" }] },
    }) as unknown as IGraphStore;

  it.each(["src/a.c", "src/a.h", "src/a.cpp"])(
    "[state-diff] is true for a graph with %s and no record of it",
    (file) => {
      expect(lacksCBindings(graphOf(file), 1)).toBe(true);
    },
  );

  it("[happy] is false with a record, and without C files", () => {
    expect(lacksCBindings(graphOf("src/a.c", "[]"), 1)).toBe(false);
    expect(lacksCBindings(graphOf("src/a.ts"), 1)).toBe(false);
  });
});

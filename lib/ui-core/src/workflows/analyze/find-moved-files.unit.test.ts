import { describe, expect, it } from "vitest";
import type { ChangedFileEntry } from "@workspace/contracts";
import { findMoves, pairByDeclarations } from "./find-moved-files.js";

const modified = (...files: string[]): ChangedFileEntry[] =>
  files.map((file) => ({ file, status: "modified" }));
const hashes = (entries: Record<string, string | null>) =>
  new Map(Object.entries(entries));

describe("findMoves", () => {
  it("[happy] takes the renames of Git", () => {
    const changes: ChangedFileEntry[] = [
      { file: "b.ts", oldFile: "a.ts", status: "renamed" },
    ];
    expect([...findMoves(changes, hashes({}), hashes({}))]).toEqual([
      ["a.ts", "b.ts"],
    ]);
  });

  it("[state-diff] sees two files that traded their names", () => {
    const moves = findMoves(
      modified("a.ts", "b.ts", "c.ts"),
      hashes({ "a.ts": "A", "b.ts": "B", "c.ts": "C" }),
      hashes({ "a.ts": "B", "b.ts": "A", "c.ts": "D" }),
    );
    expect(Object.fromEntries(moves)).toEqual({
      "a.ts": "b.ts",
      "b.ts": "a.ts",
    });
  });

  it("[boundary] leaves a file alone that was only copied over another one", () => {
    const moves = findMoves(
      modified("a.ts", "b.ts"),
      hashes({ "a.ts": "A", "b.ts": "B" }),
      hashes({ "a.ts": "A2", "b.ts": "A" }),
    );
    expect(moves.size).toBe(0);
  });

  it("[invalid-input][error-handling] says nothing about files without a known hash", () => {
    const unknown = hashes({ "a.ts": null, "b.ts": null });
    expect(findMoves(modified("a.ts", "b.ts"), unknown, unknown).size).toBe(0);
  });
});

describe("pairByDeclarations", () => {
  it("[happy] pairs a deleted and an added file with the same names", () => {
    expect([
      ...pairByDeclarations(
        new Map([
          ["a.ts", "x"],
          ["old.ts", "y"],
        ]),
        new Map([
          ["c.ts", "x"],
          ["new.ts", "z"],
        ]),
      ),
    ]).toEqual([["a.ts", "c.ts"]]);
  });

  it("[boundary] does not guess between several files", () => {
    const one = new Map([["a.ts", "x"]]);
    const two = new Map([
      ["c.ts", "x"],
      ["d.ts", "x"],
    ]);
    expect(pairByDeclarations(one, two).size).toBe(0);
    expect(pairByDeclarations(two, one).size).toBe(0);
  });
});

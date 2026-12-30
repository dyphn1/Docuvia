import { describe, expect, it } from "vitest";
import type { IGraphStore } from "@workspace/contracts";
import {
  outsideOfGoFunctions,
  rememberCallers,
  rememberDeclarations,
} from "./relink-callers.js";

const FILE = `package a

import "fmt"

type T struct {
	name string
}

var current = T{}

func (t T) Run() {
	if t.name == "" {
		fmt.Println("}")
	}
}

func one() int { return 1 } // helper

func inAssembly(x int) int

func long(
	x int,
) int {
	return x
}

var later = T{}

func two() {
}
`;

const isSame = (changed: string) =>
  outsideOfGoFunctions(changed) === outsideOfGoFunctions(FILE);

describe("outsideOfGoFunctions()", () => {
  it("[happy] does not see a change inside of a function, or in a comment", () => {
    expect(isSame(FILE.replace('"}"', '"other"'))).toBe(true);
    expect(isSame(FILE.replace("return 1", "return 2"))).toBe(true);
    expect(isSame(FILE + "\n// a note\n")).toBe(true);
  });

  it("[state-diff] sees a changed type, variable and import", () => {
    expect(isSame(FILE.replace("name string", "name []byte"))).toBe(false);
    expect(isSame(FILE.replace("current = T{}", "current = U{}"))).toBe(false);
    expect(isSame(FILE.replace("later = T{}", "later = U{}"))).toBe(false);
    expect(isSame(FILE.replace('"fmt"', 'fmt "x/fmt"'))).toBe(false);
  });

  it("[boundary] takes CRLF for the same text", () => {
    expect(isSame(FILE.replaceAll("\n", "\r\n"))).toBe(true);
  });

  it("[invalid-input] a function whose end gofmt did not place hides no declaration", () => {
    const loose = FILE.replace("\treturn x\n}", "\treturn x\n  }");
    const changed = loose.replace("later = T{}", "later = U{}");
    expect(outsideOfGoFunctions(changed)).not.toBe(outsideOfGoFunctions(loose));
  });

  it("[error-handling] an empty file differs from one with declarations", () => {
    expect(outsideOfGoFunctions("")).toBe("");
    expect(isSame("")).toBe(false);
  });
});

describe("rememberDeclarations()", () => {
  const forgottenAfter = async (isInterrupted: boolean) => {
    const forgotten: string[] = [];
    const store = {
      graph: {
        getSymbolNodes: () => [
          { id: 2, nodeKey: "make.ts#make", contentHash: "same" },
        ],
        findNodeIdByName: () => undefined,
        forgetLspCalls: (files: string[]) => forgotten.push(...files),
      },
      callSites: {
        getByTargetFunctions: (_project: number, names: string[]) =>
          new Map(names.map((name) => [`caller-of-${name}.ts`, []])),
      },
      withWriteLock: async (run: () => unknown) => run(),
    } as unknown as IGraphStore;
    const forget = rememberDeclarations(
      { store, projectId: 1, isInterrupted, readVersions: async () => [] },
      ["make.ts"],
    );
    await forget();
    return forgotten;
  };

  it("[happy] leaves the callers of an unchanged function alone", async () => {
    expect(await forgottenAfter(false)).toEqual([]);
  });

  it("[error-handling] takes every function for changed after an interrupted update", async () => {
    expect(await forgottenAfter(true)).toEqual(["caller-of-make.ts"]);
  });
});

it("[state-diff] revisits an aliased call when a second declaration appears", async () => {
  let added = false;
  const store = {
    graph: {
      findNodeIdByName: () => undefined,
      getSymbolNodes: () => (added ? [{ nodeKey: "new.ts#foo" }] : []),
      findTopLevelSymbolsNamed: () => [{ id: 1 }, { id: 2 }],
      getIncomingRelations: (id: number) =>
        id === 1 ? [{ id: 3, linkType: "calls" }] : [],
      getNodeKeyById: () => "caller.ts#outer",
    },
    callSites: { getByTargetFunctions: () => new Map() },
  } as unknown as IGraphStore;
  const affected = rememberCallers(
    {
      store,
      projectId: 1,
      isInterrupted: false,
      readVersions: async () => [],
    },
    ["new.ts"],
  );
  added = true;
  expect(await affected()).toEqual(["caller.ts"]);
});

describe("rememberCallers() for Go packages (#711)", () => {
  const callersAfter = async (
    before: string,
    after: string,
    sibling = false,
  ) => {
    const store = {
      files: {
        getAllHashes: () => [{ filePath: "p/a.go" }, { filePath: "p/lib.go" }],
      },
      graph: {
        getSymbolNodes: (file: string) =>
          sibling && file === "p/a.go" ? [] : [{ id: 2, nodeKey: file + "#F" }],
        findNodeIdByName: () => undefined,
      },
      callSites: {
        getByTargetFunctions: (_project: number, names: string[]) =>
          new Map(names.map((name) => [`calls-${name}.go`, []])),
      },
    } as unknown as IGraphStore;
    const affected = rememberCallers(
      {
        store,
        projectId: 1,
        isInterrupted: false,
        readVersions: async () => [before, after],
      },
      ["p/a.go"],
    );
    return affected();
  };

  it("[state-diff] s2b 4 ignores package names in comments on rename", async () => {
    const header = "/*\n package main\n*/\n";
    expect(
      await callersAfter(header + "package a\n", header + "package b\n"),
    ).toEqual(["calls-F.go"]);
  });

  it("[state-diff] s2b 7 a package-only file affects sibling callers", async () => {
    expect(await callersAfter("package old\n", "package new\n", true)).toEqual([
      "calls-F.go",
    ]);
  });

  it("[state-diff] a renamed package affects the callers of its functions", async () => {
    expect(await callersAfter("package a\n", "package b\n")).toEqual([
      "calls-F.go",
    ]);
  });

  it("[boundary] another change in the file does not", async () => {
    expect(await callersAfter("package a\n", "// a note\npackage a\n")).toEqual(
      [],
    );
  });
});

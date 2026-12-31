import { describe, expect, it } from "vitest";
import type { ParsedAstFileResult } from "@workspace/contracts";
import { EqualValues } from "./share-equal-values.js";

type Data = ParsedAstFileResult["data"];

const parsed = () =>
  structuredClone({
    calls: [{ calleeName: "run" }, { calleeName: "run" }],
    callSiteShapeFacts: {
      callSites: [
        { line: 1, callerType: { name: "A", span: { start: 1, end: 9 } } },
        { line: 2, callerType: { name: "A", span: { start: 1, end: 9 } } },
        { line: 3, callerType: { name: "1", span: { start: 1, end: 8 } } },
        { line: 4, callerType: { name: 1, span: null }, kinds: [] },
        { line: 4, callerType: { name: 1, span: null }, kinds: [] },
      ],
    },
  }) as unknown as Data;

describe("EqualValues", () => {
  it("[happy] keeps one of equal objects and changes no value", () => {
    const data = parsed();
    new EqualValues().share(data);
    expect(data).toEqual(parsed());
    const sites = data.callSiteShapeFacts!.callSites;
    expect(sites[0]!.callerType).toBe(sites[1]!.callerType);
  });

  it("[boundary] objects that differ, and equal entries of a list, stay separate", () => {
    const data = parsed();
    new EqualValues().share(data);
    const sites = data.callSiteShapeFacts!.callSites;
    expect(sites[2]!.callerType).not.toBe(sites[0]!.callerType);
    expect(sites[3]!.callerType).not.toBe(sites[2]!.callerType);
    expect(sites[3]).not.toBe(sites[4]);
    expect(data.calls[0]).not.toBe(data.calls[1]);
  });

  it("[state-diff] a key counts as well as a value", () => {
    const data = {
      calls: [],
      declaredTypeFacts: { a: { start: 1 }, b: { end: 1 }, c: [], d: {} },
    } as unknown as Data;
    new EqualValues().share(data);
    expect(data.declaredTypeFacts).toEqual({
      a: { start: 1 },
      b: { end: 1 },
      c: [],
      d: {},
    });
  });
});

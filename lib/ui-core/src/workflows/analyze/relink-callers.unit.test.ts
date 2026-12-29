import { describe, expect, it } from "vitest";
import { outsideOfGoFunctions } from "./relink-callers.js";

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

func one() int { return 1 }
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
    expect(isSame(FILE.replace('"fmt"', 'fmt "x/fmt"'))).toBe(false);
  });

  it("[boundary] takes CRLF for the same text", () => {
    expect(isSame(FILE.replaceAll("\n", "\r\n"))).toBe(true);
  });

  it("[invalid-input] a function without an end hides nothing after a formatted one", () => {
    const broken = FILE + "\nfunc broken( {\n";
    expect(isSame(broken)).toBe(false);
  });

  it("[error-handling] an empty file differs from one with declarations", () => {
    expect(outsideOfGoFunctions("")).toBe("");
    expect(isSame("")).toBe(false);
  });
});

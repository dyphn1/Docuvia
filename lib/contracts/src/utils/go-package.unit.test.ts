import { describe, expect, it } from "vitest";
import { goPackageOf } from "./go-package.js";

describe("goPackageOf", () => {
  it.each([
    ["package util", "util"],
    ["\uFEFFpackage util", "util"],
    ["// Copyright\r\n\r\n//go:build ignore\r\n\r\npackage main\r\n", "main"],
    ["/*\n package main\n*/\npackage util // package other", "util"],
    ["package /* why */ größe\n", "größe"],
  ])("[happy] reads %j as %s", (text, name) => {
    expect(goPackageOf(text)).toBe(name);
  });

  it.each(["", "{{ template }}", "/* package main", "packages x", "import a"])(
    "[invalid-input] %j has no package",
    (text) => {
      expect(goPackageOf(text)).toBe("");
    },
  );

  it("[boundary] a long comment without a package is read at once", () => {
    const text = "// text // more \r\n/* a */ ".repeat(20_000) + "{{ x }}";
    expect(goPackageOf(text)).toBe("");
  });
});

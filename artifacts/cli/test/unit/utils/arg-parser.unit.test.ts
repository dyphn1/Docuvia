import { describe, it, expect } from "vitest";
import { ArgParser } from "../../../src/utils/arg-parser.js";

describe("ArgParser", () => {
  it("parses long flags with values via space", () => {
    const parser = new ArgParser(["--foo", "bar"]);
    expect(parser.hasFlag("--foo")).toBe(true);
    expect(parser.getFlagValue("--foo")).toBe("bar");
  });

  it("parses long flags with values via equals", () => {
    const parser = new ArgParser(["--foo=bar=baz"]);
    expect(parser.hasFlag("--foo")).toBe(true);
    expect(parser.getFlagValue("--foo")).toBe("bar=baz");
  });

  it("parses long boolean flags", () => {
    const parser = new ArgParser(["--foo"]);
    expect(parser.hasFlag("--foo")).toBe(true);
    expect(parser.getFlagValue("--foo")).toBeUndefined();
  });

  it("parses short flags", () => {
    const parser = new ArgParser(["-f"]);
    expect(parser.hasFlag("-f")).toBe(true);
    expect(parser.getFlagValue("-f")).toBeUndefined();
  });

  it("extracts positional arguments", () => {
    const parser = new ArgParser(["cmd", "pos1", "--foo", "pos2"]);
    expect(parser.getAllPositionals()).toEqual(["cmd", "pos1"]);
    expect(parser.getPositional(1)).toBe("pos1");
  });

  it("handles trailing equals syntax in hasFlag/getFlagValue", () => {
    const parser = new ArgParser(["--foo", "bar"]);
    expect(parser.hasFlag("--foo=")).toBe(true);
    expect(parser.getFlagValue("--foo=")).toBe("bar");
  });

  it("checkUnknownFlags throws on unknown", () => {
    const parser = new ArgParser(["--foo", "--bar"]);
    expect(() => parser.checkUnknownFlags(["--foo"])).toThrow(/Unknown option/);
  });

  it("checkUnknownFlags allows known flags", () => {
    const parser = new ArgParser(["--foo", "--bar=baz"]);
    expect(() => parser.checkUnknownFlags(["--foo", "--bar="])).not.toThrow();
  });

  it("[happy] a flag without a value leaves the next word as the argument (#689)", () => {
    const parser = new ArgParser(
      ["--ignore-uncommitted", "login", "--format", "json"],
      ["--ignore-uncommitted", "--format="],
    );
    expect(parser.getPositional(0)).toBe("login");
    expect(parser.getFlagValue("--format=")).toBe("json");
  });

  it.each([["--limit"], ["--limit="], ["--limit=", "--other"]])(
    "[invalid-input] a flag that needs a value fails without one (%s)",
    (...args) => {
      const parser = new ArgParser(args, ["--limit=", "--other"]);
      expect(() => parser.checkUnknownFlags(["--limit=", "--other"])).toThrow(
        "--limit needs a value",
      );
    },
  );

  it("[boundary] an empty --platform= means no platform", () => {
    const parser = new ArgParser(["--platform="], ["--platform="]);
    expect(() => parser.checkUnknownFlags(["--platform="])).not.toThrow();
    expect(parser.getFlagValue("--platform=")).toBe("");
  });

  it.each(["abc", "-1", "1.5", "Infinity"])(
    "[invalid-input] getNumber rejects %s",
    (raw) => {
      const parser = new ArgParser([`--limit=${raw}`]);
      expect(() => parser.getNumber("--limit=", 0)).toThrow(raw);
    },
  );

  it("[boundary] getNumber accepts the minimum and nothing below it", () => {
    const parser = new ArgParser(["--limit=0"]);
    expect(parser.getNumber("--limit=", 0)).toBe(0);
    expect(() => parser.getNumber("--limit=", 1)).toThrow("at least 1");
  });

  it("[invalid-input] getChoice names the choices", () => {
    const parser = new ArgParser(["--collapse=big"]);
    expect(() => parser.getChoice("--collapse=", ["auto", "file"])).toThrow(
      "auto, file",
    );
  });
});

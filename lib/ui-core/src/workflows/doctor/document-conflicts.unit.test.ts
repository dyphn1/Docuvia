import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkConflicts,
  type ConflictQuote,
  type DocumentConflict,
} from "./document-conflicts.js";

describe("checkConflicts()", () => {
  let outer: string;
  let root: string;

  beforeEach(() => {
    outer = fs.mkdtempSync(path.join(os.tmpdir(), "conflicts-"));
    root = path.join(outer, "repo");
    fs.mkdirSync(path.join(root, "docs"), { recursive: true });
    fs.writeFileSync(path.join(outer, "secret.md"), "outside words\n");
    fs.writeFileSync(
      path.join(root, "README.md"),
      "# Tool\r\nAsk   before every step.\r\nsame\r\nx\r\nsame\r\n",
    );
    fs.writeFileSync(
      path.join(root, "docs/a.md"),
      "Ask once, 之後不要再問。\n",
    );
  });
  afterEach(() => fs.rmSync(outer, { recursive: true, force: true }));

  const right: ConflictQuote = {
    file: "docs/a.md",
    line: 1,
    text: "Ask once, 之後不要再問。",
  };
  const conflict = (a: ConflictQuote, b = right): DocumentConflict => ({
    topic: "When to ask?",
    kind: "person",
    a,
    b,
  });
  const quote = (text: string, line = 1, file = "README.md") => ({
    file,
    line,
    text,
  });

  it("[happy] keeps a pair whose words stand in the files, whatever the spacing", async () => {
    const pair = conflict(quote("Ask before every step.", 2));
    expect(await checkConflicts(root, [pair])).toEqual({
      confirmed: [pair],
      dropped: [],
    });
  });

  it("[state-diff] corrects a line number, taking the nearest match", async () => {
    const { confirmed } = await checkConflicts(root, [
      conflict(quote("before every", 40)),
      conflict(quote("same", 6)),
      conflict(quote("same", 1)),
    ]);
    expect(confirmed.map(({ a }) => a.line)).toEqual([2, 5, 3]);
  });

  it.each([
    ["words that are not there", quote("Never ask.")],
    ["words from two lines", quote("Tool Ask before")],
    ["blank words", quote("  ")],
    ["a missing file", quote("Ask", 1, "docs/none.md")],
    ["a folder", quote("Ask", 1, "docs")],
    ["the same line on both sides", right],
  ])("[invalid-input] drops %s", async (_name, a) => {
    const pair = conflict(a);
    expect(await checkConflicts(root, [pair])).toEqual({
      confirmed: [],
      dropped: [pair],
    });
  });

  it("[error-handling] does not read outside the workspace", async () => {
    const outside = [
      quote("outside words", 1, "../secret.md"),
      quote("outside words", 1, path.join(outer, "secret.md")),
    ];
    const { confirmed } = await checkConflicts(
      root,
      outside.map((a) => conflict(a)),
    );
    expect(confirmed).toEqual([]);
  });

  it("[stress] handles hundreds of reports about the same files", async () => {
    const pairs = Array.from({ length: 500 }, () => conflict(quote("same", 3)));
    expect((await checkConflicts(root, pairs)).confirmed).toHaveLength(500);
  });
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDataDir } from "./data-dir.js";

describe("createDataDir", () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-data-dir-"));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
  const ignore = () => path.join(root, ".docuvia", ".gitignore");

  it("[happy] keeps the data out of Git, whichever folder comes first", () => {
    createDataDir(path.join(root, ".docuvia", "logs"));
    expect(fs.existsSync(path.join(root, ".docuvia", "logs"))).toBe(true);
    expect(fs.readFileSync(ignore(), "utf8")).toBe("*\n");
  });

  it("[state-diff] leaves an ignore file of the user alone", () => {
    fs.mkdirSync(path.dirname(ignore()));
    fs.writeFileSync(ignore(), "mine\n");
    createDataDir(path.join(root, ".docuvia"));
    expect(fs.readFileSync(ignore(), "utf8")).toBe("mine\n");
  });

  it("[boundary] writes nothing for another folder", () => {
    createDataDir(path.join(root, "data"));
    expect(fs.readdirSync(path.join(root, "data"))).toEqual([]);
  });
});

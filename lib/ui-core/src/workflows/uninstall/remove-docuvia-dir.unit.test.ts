import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import * as contracts from "@workspace/contracts";
import { createMockLogger } from "@workspace/contracts";
import { removeDocuviaDataDir } from "./remove-docuvia-dir.js";

describe("removeDocuviaDataDir()", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-remove-dir-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("removes the whole .docuvia/ directory, not just local.db", async () => {
    const docuviaDir = path.join(tmpDir, ".docuvia");
    fs.mkdirSync(path.join(docuviaDir, "logs"), { recursive: true });
    fs.writeFileSync(path.join(docuviaDir, "local.db"), "fake-db");
    fs.writeFileSync(path.join(docuviaDir, "logs", "clean.log"), "{}\n");
    fs.writeFileSync(path.join(docuviaDir, "topology.json"), "{}");

    const result = await removeDocuviaDataDir(tmpDir, createMockLogger());

    expect(result).toEqual({ removed: true });
    expect(fs.existsSync(docuviaDir)).toBe(false);
  });

  it("[data-consistency] keeps files of the user, also between its own files", async () => {
    const docuviaDir = path.join(tmpDir, ".docuvia");
    const own = [
      "local.db",
      "init.lock",
      "tierC.lock",
      "logs/analyze.log",
      "logs/sync-state.json",
      "logs/document-references.txt",
    ];
    const users = [
      "notes.lock",
      "logs/mine.txt",
      "logs/mine.log",
      "logs/my-init.log",
      "tmp/draft.md",
    ];
    fs.mkdirSync(path.join(docuviaDir, "logs"), { recursive: true });
    fs.mkdirSync(path.join(docuviaDir, "tmp"));
    for (const file of [...own, ...users, ".gitignore"]) {
      fs.writeFileSync(path.join(docuviaDir, file), file);
    }

    const result = await removeDocuviaDataDir(tmpDir, createMockLogger());

    expect(result.removed).toBe(false);
    expect([...(result.foreign ?? [])].sort()).toEqual([...users].sort());
    for (const file of users) {
      expect(fs.readFileSync(path.join(docuviaDir, file), "utf8")).toBe(file);
    }
    for (const file of own) {
      expect(fs.existsSync(path.join(docuviaDir, file))).toBe(false);
    }
    // Or Git offers what stays for a commit.
    expect(fs.existsSync(path.join(docuviaDir, ".gitignore"))).toBe(true);
  });

  // TDD-SOURCE: issue #768 the names are listed, so a new log must not be left behind
  it("[data-consistency] knows every log that a command writes", async () => {
    const logs = Object.entries(contracts)
      .filter(([name]) => name.endsWith("_LOG_FILE_NAME"))
      .map(([, file]) => file as string);
    expect(logs.length).toBeGreaterThan(5);
    const logsDir = path.join(tmpDir, ".docuvia", "logs");
    fs.mkdirSync(logsDir, { recursive: true });
    for (const file of [
      ...logs,
      "post-commit-hook.log",
      "post-merge-hook.log",
    ]) {
      fs.writeFileSync(path.join(logsDir, file), "{}\n");
    }

    expect(await removeDocuviaDataDir(tmpDir, createMockLogger())).toEqual({
      removed: true,
    });
  });

  it("reports removed:false when .docuvia/ doesn't exist", async () => {
    const result = await removeDocuviaDataDir(tmpDir, createMockLogger());

    expect(result).toEqual({ removed: false });
  });
});

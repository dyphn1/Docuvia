import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../support/sandbox.js";

let sandbox: TestSandbox;
beforeEach(async () => {
  sandbox = new TestSandbox();
  await sandbox.setup({ initGit: true, files: {} });
}, SUBPROCESS_TEST_TIMEOUT_MS);
afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

// TDD-SOURCE: #827, the first graph took its hashes from CRLF on the disk, an update from LF in Git
it(
  "[state-diff] an unchanged file keeps its place in the shared graph, whatever its line endings on disk",
  async () => {
    const write = (name: string, text: string) =>
      fs.writeFileSync(
        path.join(sandbox.dir, name),
        text.replaceAll("\n", "\r\n"),
      );
    const commit = async (message: string) => {
      await sandbox.runGit(["add", "-A"]);
      await sandbox.runGit(["commit", "-qm", message]);
    };
    const shared = async (file: string) => {
      await sandbox.runDistCli(["snapshot"]);
      const { stdout } = await sandbox.runGit([
        "show",
        `docuvia-knowledge:graph/${file}`,
      ]);
      return stdout.split("\n").filter((line) => line.includes("b.ts"));
    };
    await sandbox.runGit(["config", "core.autocrlf", "true"]);
    await sandbox.runGit(["config", "core.hooksPath", "no-hooks"]);
    write("a.ts", "export function alpha() {\n  return 1;\n}\n");
    write(
      "b.ts",
      'import { alpha } from "./a";\n\nexport function beta() {\n  return alpha();\n}\n',
    );
    await commit("initial");
    await sandbox.runDistCli(["init", "--platform="]);
    const calls = await shared("call-resolutions.jsonl");
    expect(calls.join()).toContain("callSiteKey");
    const sites = calls.map((line) => JSON.parse(line).callSiteKey);

    write("a.ts", "export function alpha() {\n  return 2;\n}\n");
    await commit("body");
    await sandbox.runDistCli(["analyze"]);

    const later = await shared("call-resolutions.jsonl");
    expect(later.map((line) => JSON.parse(line).callSiteKey)).toEqual(sites);
    expect(JSON.parse(later[0]!).sourceContentHash).toBe(
      JSON.parse(calls[0]!).sourceContentHash,
    );
  },
  SUBPROCESS_TEST_TIMEOUT_MS,
);

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../../support/sandbox.js";

describe("Command: docuvia doctor --conflicts", () => {
  let sandbox: TestSandbox;

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({
      files: { "README.md": "Ask first.\n", "AGENTS.md": "Never ask.\n" },
    });
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(async () => {
    await sandbox.teardown();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  const run = (payload: string) => {
    writeFileSync(resolve(sandbox.dir, "found.json"), payload);
    return sandbox.runCli(["doctor", "--conflicts=found.json"], {
      reject: false,
    });
  };
  const report = (text: string) => ({
    topic: "Ask?",
    kind: "person",
    a: { file: "README.md", line: 1, text: "Ask first." },
    b: { file: "AGENTS.md", line: 1, text },
  });

  it(
    "[happy] prints only the page, without a database or a Git repository",
    async () => {
      const { exitCode, stdout } = await run(
        JSON.stringify({
          conflicts: [report("Never ask."), report("Made up")],
        }),
      );
      expect(exitCode).toBe(0);
      expect(stdout).toMatch(/^<!DOCTYPE html>[^]*<\/html>\s*$/);
      expect(stdout.match(/<fieldset>/g)).toHaveLength(1);
      expect(stdout).toContain("1 report was left out");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] [stress] writes nothing, and drops hundreds of reports once the document is corrected",
    async () => {
      const payload = JSON.stringify({
        conflicts: Array.from({ length: 300 }, () => report("Never ask.")),
      });
      const before = await run(payload);
      expect(before.stdout.match(/<fieldset>/g)).toHaveLength(300);
      expect(readdirSync(sandbox.dir).sort()).toEqual([
        "AGENTS.md",
        "README.md",
        "found.json",
      ]);

      writeFileSync(resolve(sandbox.dir, "AGENTS.md"), "Ask first.\n");
      const after = await run(payload);
      expect(after.stdout).not.toContain("<fieldset>");
      expect(after.stdout).toContain("300 reports were left out");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] [error-handling] names what is wrong with the file, and prints no page",
    async () => {
      const [broken, shape] = [
        await run("{"),
        await run(JSON.stringify({ conflicts: [{ topic: "x" }] })),
      ];
      for (const result of [broken, shape]) {
        expect(result.exitCode).toBe(1);
        expect(result.stdout).not.toContain("<html");
        expect(result.stderr).toContain("--conflicts");
      }
      expect(shape.stderr).toContain("conflicts.0.kind");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

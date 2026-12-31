import fs from "node:fs";
import path from "node:path";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../support/sandbox.js";

/** TDD-SOURCE: #824 and #825. */
describe("answers while the working tree changes or cannot be written", () => {
  let sandbox: TestSandbox;
  const at = (file: string) => path.join(sandbox.dir, file);
  const query = async (...flags: string[]) =>
    JSON.parse(
      (await sandbox.runDistCli(["query", "alpha", "--format=json", ...flags]))
        .stdout,
    );
  const callers = (result: { context: { incoming: { name: string }[] } }) =>
    result.context.incoming.map(({ name }) => name).sort();

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({
      initGit: true,
      files: {
        "a.ts": "export function alpha() {\n  return 1;\n}\n",
        "b.ts":
          'import { alpha } from "./a";\nexport function beta() {\n  return alpha();\n}\n',
      },
    });
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-qm", "initial"]);
    await sandbox.runDistCli(["init", "--platform=claude"]);
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  const change = () =>
    fs.writeFileSync(
      at("c.ts"),
      'import { alpha } from "./a";\nexport function gamma() {\n  return alpha();\n}\n',
    );

  it(
    "[state-transition] a quick query answers from the last commit, and the next one knows the change",
    async () => {
      change();
      const first = await query("--quick");
      expect(callers(first)).toContain("beta");
      expect(callers(first)).not.toContain("gamma");
      expect(first.uncommittedNotIncluded).toMatchObject({ changedFiles: 1 });

      await vi.waitFor(
        async () => {
          const later = await query("--quick");
          expect(callers(later)).toContain("gamma");
          expect(later.uncommittedNotIncluded).toBeUndefined();
        },
        { timeout: 60_000, interval: 500 },
      );
      const left = fs.readdirSync(at(".docuvia/worktree"));
      expect(left.filter((file) => /tmp|lock|failed/.test(file))).toEqual([]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.skipIf(process.platform === "win32")(
    "[error-handling] the search hook says so when no answer came in time",
    async () => {
      fs.mkdirSync(at("node_modules/.bin"), { recursive: true });
      fs.writeFileSync(
        at("node_modules/.bin/docuvia"),
        "#!/bin/sh\nexec sleep 30\n",
        { mode: 0o755 },
      );
      const { stdout } = await execa(
        "node",
        [".claude/hooks/docuvia-hook.js"],
        {
          cwd: sandbox.dir,
          env: { CLAUDE_PROJECT_DIR: sandbox.dir },
          input: JSON.stringify({
            tool_name: "Grep",
            tool_input: { pattern: "alpha" },
          }),
        },
      );
      expect(JSON.parse(stdout).hookSpecificOutput.additionalContext).toContain(
        "unknown here, not absent",
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each(["impact alpha", "query alpha", "status", "review HEAD", "doctor"])(
    "[error-handling] %s answers when its log cannot be written",
    async (command) => {
      const name = command.split(" ")[0];
      const log = at(`.docuvia/logs/${name}.log`);
      fs.rmSync(log, { force: true });
      fs.mkdirSync(log);
      const { stdout, stderr } = await sandbox.runDistCli(command.split(" "), {
        reject: false,
      });
      expect(stdout + stderr).not.toMatch(/✖ [^\n]*failed: /i);
      expect(stdout.length).toBeGreaterThan(100);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // Windows has no permission bits, and root ignores them.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "[error-handling] a folder that may only be read still gives answers, also with changes",
    async () => {
      change();
      await execa("chmod", ["-R", "a-w", at(".docuvia")]);
      try {
        const result = await query();
        expect(callers(result)).toContain("beta");
        expect(result.uncommittedNotIncluded).toMatchObject({
          changedFiles: 1,
        });
        for (const command of ["impact alpha", "status", "review HEAD"]) {
          const { exitCode } = await sandbox.runDistCli(command.split(" "), {
            reject: false,
          });
          expect([command, exitCode]).toEqual([command, 0]);
        }
      } finally {
        await execa("chmod", ["-R", "u+w", at(".docuvia")]);
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

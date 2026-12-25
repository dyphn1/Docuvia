import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../../support/sandbox.js";

const manifest = (node: string, dependencies: Record<string, string> = {}) =>
  JSON.stringify(
    { name: "tool", bin: { tool: "cli.js" }, engines: { node }, dependencies },
    null,
    2,
  );

describe("Command: docuvia review decision brief", () => {
  let sandbox: TestSandbox;

  async function write(files: Record<string, string>): Promise<void> {
    for (const [file, content] of Object.entries(files)) {
      const target = resolve(sandbox.dir, file);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, "utf-8");
    }
  }

  async function commit(message: string): Promise<void> {
    await execa("git", ["add", "-A"], { cwd: sandbox.dir });
    await execa("git", ["commit", "-q", "--no-verify", "-m", message], {
      cwd: sandbox.dir,
    });
  }

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({ initGit: true });
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await sandbox.teardown();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy] finds all four kinds of decision in a committed range, ignoring uncommitted edits",
    async () => {
      await write({
        "package.json": manifest(">=20"),
        "README.md": "Needs Node.js 20+.\nRun `tool --fast`.\n",
        "src/flags.ts": 'export const FAST = "--fast";\n',
        "src/old-name.ts": 'export const KEPT = "--kept";\n',
        "docs/kept.md": "Use `--kept`.\n",
      });
      await commit("base");
      await write({
        "package.json": manifest(">=22", { leftpad: "^1.0.0" }),
        "src/flags.ts": "export const FAST = null;\n",
        "src/new-name.ts": 'export const KEPT = "--kept";\n',
        "db/migrations/2.sql": "DROP TABLE users;\n",
      });
      await rm(resolve(sandbox.dir, "src/old-name.ts"));
      await commit("change");
      const init = await sandbox.runCli(["init", "--platform="], {
        reject: false,
      });
      expect(init.exitCode).toBe(0);
      await write({ "package.json": manifest(">=99") });

      const review = await sandbox.runCli(
        ["review", "HEAD~1", "--head", "HEAD", "--format=json"],
        { reject: false },
      );

      expect(review.exitCode).toBe(0);
      const { brief } = JSON.parse(review.stdout);
      expect(
        brief.decisions.map(({ question }: { question: string }) => question),
      ).toEqual([
        "Stop supporting Node 20, 21 for users of tool?",
        "Ship these runtime dependency changes to users of tool: adds leftpad ^1.0.0?",
        "Remove --fast from the command line?",
        "Delete or rewrite existing data with db/migrations/2.sql?",
      ]);
      expect(brief.decisions[0].outdated).toEqual([
        {
          file: "README.md",
          line: 1,
          side: "head",
          text: "Needs Node.js 20+.",
        },
      ]);
      expect(brief.versions.graphSha).toBe(brief.versions.headSha);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

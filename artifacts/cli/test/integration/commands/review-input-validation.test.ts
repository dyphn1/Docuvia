import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { execa } from "execa";
import { CLI_ERROR_MESSAGES } from "../../../src/constants/cli-errors.js";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../../support/sandbox.js";

async function commitFile(
  sandbox: TestSandbox,
  file: string,
  content: string,
): Promise<void> {
  await writeFile(resolve(sandbox.dir, file), content, "utf-8");
  await execa("git", ["add", "--", file], { cwd: sandbox.dir });
  await execa("git", ["commit", "-q", "--no-verify", "-m", file], {
    cwd: sandbox.dir,
  });
}

/** The shared sandbox runner spawns the platform tsx shim; a raw `node --import <path>` fails on
 *  Windows, where an absolute loader path must be a file:// URL. */
function runSourceCli(sandbox: TestSandbox, args: string[]) {
  return sandbox.runCli(args, { reject: false });
}

describe("Command: docuvia review --head input validation", () => {
  let sandbox: TestSandbox;

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({ initGit: true });
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await sandbox.teardown();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[invalid-input] rejects a valueless --head flag before running review",
    async () => {
      const result = await runSourceCli(sandbox, [
        "review",
        "origin/main",
        "--head",
        "--format=json",
      ]);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(
        CLI_ERROR_MESSAGES.VALUE_REQUIRED("--head"),
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] rejects --intent without a readable file",
    async () => {
      const [empty, missing] = await Promise.all([
        runSourceCli(sandbox, ["review", "HEAD", "--intent="]),
        runSourceCli(sandbox, ["review", "HEAD", "--intent=no-such.md"]),
      ]);
      expect([empty.exitCode, missing.exitCode]).toEqual([1, 1]);
      expect(empty.stderr).toContain(
        CLI_ERROR_MESSAGES.VALUE_REQUIRED("--intent"),
      );
      expect(missing.stderr).toContain(
        CLI_ERROR_MESSAGES.FILE_UNREADABLE("--intent", "no-such.md"),
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] rejects an empty --head= value before running review",
    async () => {
      const result = await runSourceCli(sandbox, [
        "review",
        "origin/main",
        "--head=",
        "--format=json",
      ]);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(
        CLI_ERROR_MESSAGES.VALUE_REQUIRED("--head"),
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[happy] reviews exactly the committed merge-base..HEAD range",
    async () => {
      await commitFile(sandbox, "base.ts", "export const base = 1;\n");
      await commitFile(sandbox, "feature.ts", "export const feature = 2;\n");
      const init = await runSourceCli(sandbox, ["init", "--platform="]);
      expect(init.exitCode).toBe(0);
      // An uncommitted edit must not leak into committed-range mode.
      await writeFile(
        resolve(sandbox.dir, "base.ts"),
        "export const base = 3;\n",
      );

      const result = await runSourceCli(sandbox, [
        "review",
        "HEAD~1",
        "--head",
        "HEAD",
        "--format=json",
      ]);

      expect(result.exitCode).toBe(0);
      const report = JSON.parse(result.stdout) as {
        filesChanged: { file: string }[];
      };
      expect(report.filesChanged.map((f) => f.file)).toEqual(["feature.ts"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] fails for a base that does not exist, in every format (#687)",
    async () => {
      await commitFile(sandbox, "base.ts", "export const base = 1;\n");
      const init = await runSourceCli(sandbox, ["init", "--platform="]);
      expect(init.exitCode).toBe(0);

      const formats = [[], ["--format=json"], ["--format=html"]];
      for (const format of formats) {
        const result = await runSourceCli(sandbox, [
          "review",
          "mian",
          ...format,
        ]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain('Git does not know "mian"');
        expect(result.stdout).not.toContain("LOW");
      }
      const known = await runSourceCli(sandbox, ["review", "HEAD"]);
      expect(known.exitCode).toBe(0);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] rejects a --head ref that is not the checked-out HEAD",
    async () => {
      await commitFile(sandbox, "base.ts", "export const base = 1;\n");
      await commitFile(sandbox, "feature.ts", "export const feature = 2;\n");

      const result = await runSourceCli(sandbox, [
        "review",
        "HEAD~1",
        "--head",
        "HEAD~1",
        "--format=json",
      ]);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(
        "--head ref must resolve to the checked-out HEAD",
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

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

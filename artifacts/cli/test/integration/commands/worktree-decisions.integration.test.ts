import { appendFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../../support/sandbox.js";

// TDD-SOURCE: issue #790 a decision that was recorded in a worktree went away with it
describe("decisions of a Git worktree (#790)", () => {
  let sandbox: TestSandbox;
  let worktree: string;
  const inWorktree = { cwd: "" };
  const record = (
    title: string,
    options: { cwd?: string } = {},
    file = "src/a.ts",
  ) =>
    sandbox.runCli(["analyze", file, "--agent-authored"], {
      ...options,
      input: JSON.stringify({
        decisions: [
          { title, content: `${title}.`, nodeType: "rule", confidence: 0.9 },
        ],
      }),
    });
  const query = async (words: string, options: { cwd?: string } = {}) => {
    const { stdout, stderr } = await sandbox.runCli(["query", words], options);
    return stdout + stderr;
  };

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({
      initGit: true,
      files: {
        ".gitignore": ".docuvia/\nwt/\n",
        "src/a.ts": "export const a = 1;\n",
      },
    });
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "files"]);
    await sandbox.runCli(["init", "--platform="]);
    await rm(resolve(sandbox.dir, ".git/hooks/post-commit"));
    await sandbox.runGit(["worktree", "add", "-q", "-b", "feature", "wt"]);
    worktree = resolve(sandbox.dir, "wt");
    inWorktree.cwd = worktree;
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy][state-diff] outlives the worktree, and the other folders find it",
    async () => {
      const { stdout, stderr } = await record("Quartz stays", inWorktree);
      expect(stdout + stderr).toContain("1 persisted");
      expect(await query("Quartz", inWorktree)).toContain("Quartz stays");

      await sandbox.runGit(["worktree", "remove", "wt"]);
      expect(await query("Quartz")).toContain("Quartz stays");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] both folders keep their own decisions and get the ones of the other",
    async () => {
      await record("Quartz stays", inWorktree);
      await record("Sapphire goes");
      await appendFile(resolve(sandbox.dir, "src/a.ts"), "// edited\n");
      for (const options of [{}, inWorktree]) {
        expect(await query("Quartz", options)).toContain("Quartz stays");
        expect(await query("Sapphire", options)).toContain("Sapphire goes");
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input][state-transition] a file that is not committed yet: written after the commit",
    async () => {
      await writeFile(resolve(worktree, "src/new.ts"), "export const n = 1;\n");
      const { stdout, stderr } = await record(
        "Topaz waits",
        inWorktree,
        "src/new.ts",
      );
      expect(stdout + stderr).toContain("staged, not written");

      await sandbox.runGit(["-C", "wt", "add", "-A"]);
      await sandbox.runGit(["-C", "wt", "commit", "-qm", "new", "--no-verify"]);
      // What the hook runs after a commit.
      await sandbox.runCli(["analyze"], inWorktree);
      await sandbox.runCli(["analyze", "--flush-staged-l3"], inWorktree);
      expect(await query("Topaz", inWorktree)).toContain("Topaz waits");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] a decision of a branch that is not merged shows up with the merge, not before",
    async () => {
      await writeFile(resolve(worktree, "src/b.ts"), "export const b = 1;\n");
      await sandbox.runGit(["-C", "wt", "add", "-A"]);
      await sandbox.runGit(["-C", "wt", "commit", "-qm", "b", "--no-verify"]);
      await record("Violet newer", inWorktree);
      expect(await query("Violet", inWorktree)).toContain("Violet newer");
      expect(await query("Violet")).not.toContain("Violet newer");
      await sandbox.runGit(["merge", "-q", "--no-verify", "feature"]);
      expect(await query("Violet")).toContain("Violet newer");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] a query does not wait for another command that writes",
    async () => {
      await record("Quartz stays");
      await record("Sapphire goes", inWorktree);
      const db = new Database(resolve(sandbox.dir, ".docuvia/local.db"));
      db.exec("BEGIN IMMEDIATE");
      const start = Date.now();
      expect(await query("Quartz")).toContain("Quartz stays");
      expect(Date.now() - start).toBeLessThan(8_000);
      db.exec("ROLLBACK");
      db.close();
      expect(await query("Sapphire")).toContain("Sapphire goes");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] says that nothing was written when there is no graph anywhere",
    async () => {
      await sandbox.runGit(["branch", "-D", "docuvia-knowledge"]);
      const { stdout, stderr } = await record("Quartz stays", inWorktree);
      expect(stdout + stderr).toContain("there is no knowledge graph yet");
      expect(stdout + stderr).toContain("0 persisted");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress] new worktrees that write at the same time lose nothing",
    async () => {
      const names = ["Quartz", "Sapphire", "Topaz", "Garnet"];
      for (const name of names) {
        const folder = `wt/${name}`;
        await sandbox.runGit(["worktree", "add", "-q", "--detach", folder]);
      }
      await Promise.all(
        names.map((name) =>
          record(`${name} stays`, { cwd: resolve(worktree, name) }),
        ),
      );
      for (const name of names) {
        expect(await query(name)).toContain(`${name} stays`);
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

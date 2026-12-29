import { appendFile, chmod, rm, writeFile } from "node:fs/promises";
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

  // TDD-SOURCE: issue #792
  it.each(["squash", "rebase"])(
    "[state-transition] a decision of a branch shows up after a %s, and a snapshot before that keeps it",
    async (way) => {
      const commit = async (file: string, folder = ".") => {
        await writeFile(
          resolve(sandbox.dir, folder, file),
          `export const x${file.length} = 1;\n`,
        );
        await sandbox.runGit(["-C", folder, "add", "-A"]);
        await sandbox.runGit([
          "-C",
          folder,
          "commit",
          "-qm",
          file,
          "--no-verify",
        ]);
      };
      await commit("src/one.ts", "wt");
      await record("Cobalt feature", inWorktree);
      // The branch goes on, and so does main.
      await commit("src/one-more.ts", "wt");
      await commit("src/trunk.ts");
      await sandbox.runCli(["analyze"]);
      await sandbox.runCli(["snapshot"]);
      expect(await query("Cobalt")).not.toContain("Cobalt feature");

      if (way === "squash") {
        await sandbox.runGit(["merge", "-q", "--squash", "feature"]);
        await sandbox.runGit(["commit", "-qm", "squashed", "--no-verify"]);
      } else {
        const { stdout } = await sandbox.runGit([
          "rev-list",
          "--reverse",
          "HEAD..feature",
        ]);
        await sandbox.runGit(["cherry-pick", ...stdout.split("\n")]);
      }
      expect(await query("Cobalt")).toContain("Cobalt feature");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-transition] a decision shows up when its file changed again before the squash and the branch is gone",
    async () => {
      const b = resolve(worktree, "src/b.ts");
      await writeFile(b, "export const b = 1;\n");
      await sandbox.runGit(["-C", "wt", "add", "-A"]);
      await sandbox.runGit(["-C", "wt", "commit", "-qm", "b", "--no-verify"]);
      await record("Cobalt feature", inWorktree);
      await writeFile(b, "export const b = 2;\n");
      await sandbox.runGit(["-C", "wt", "commit", "-qam", "b2", "--no-verify"]);
      expect(await query("Cobalt")).not.toContain("Cobalt feature");
      await sandbox.runGit(["merge", "-q", "--squash", "feature"]);
      await sandbox.runGit(["commit", "-qm", "squashed", "--no-verify"]);
      await sandbox.runGit(["worktree", "remove", "--force", "wt"]);
      await sandbox.runGit(["branch", "-qD", "feature"]);
      expect(await query("Cobalt")).toContain("Cobalt feature");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issue #788
  it(
    "[state-transition] a decision follows its file when it is renamed",
    async () => {
      await record("Quartz stays");
      await sandbox.runGit(["mv", "src/a.ts", "src/renamed.ts"]);
      await sandbox.runGit(["commit", "-qm", "rename", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      const text = await query("src/renamed.ts");
      expect(text).toContain("Quartz stays");
      expect(text).not.toContain("no longer in the graph");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] decisions follow a short file that is renamed and edited, and two files that trade names",
    async () => {
      await writeFile(
        resolve(sandbox.dir, "src/b.ts"),
        "export const b = 1;\n",
      );
      await sandbox.runGit(["add", "-A"]);
      await sandbox.runGit(["commit", "-qm", "b", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      await record("Quartz stays");
      await record("Topaz second", {}, "src/b.ts");
      await sandbox.runGit(["mv", "src/a.ts", "tmp"]);
      await sandbox.runGit(["mv", "src/b.ts", "src/a.ts"]);
      await sandbox.runGit(["mv", "tmp", "src/b.ts"]);
      await sandbox.runGit(["commit", "-qm", "trade", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      expect(await query("src/b.ts")).toContain("Quartz stays");
      expect(await query("src/a.ts")).toContain("Topaz second");
      expect(await query("src/a.ts")).not.toContain("Quartz stays");
      // The code of both is still there, only under another name.
      await sandbox.runCli(["snapshot"]);
      expect(await query("Quartz")).not.toContain("validity=garbage");
      expect(await query("Topaz")).not.toContain("validity=garbage");

      await sandbox.runGit(["mv", "src/a.ts", "src/short.ts"]);
      await writeFile(
        resolve(sandbox.dir, "src/short.ts"),
        "export const b = 22;\n",
      );
      await sandbox.runGit(["commit", "-qam", "short", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      expect(await query("src/short.ts")).toContain("Topaz second");
      await writeFile(
        resolve(sandbox.dir, "src/short.ts"),
        "export const unrelated = null;\n",
      );
      await sandbox.runGit(["commit", "-qam", "rewritten", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      await sandbox.runCli(["snapshot"]);
      expect(await query("Topaz")).toContain("validity=garbage");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issue #747
  it(
    "[data-consistency] a decision about code that is gone does not come back from another clone",
    async () => {
      const isMarked = async () => {
        const { stdout } = await sandbox
          .runGit([
            "grep",
            "-c",
            "is_obsolete",
            "docuvia-knowledge",
            "--",
            "knowledge/_l3",
          ])
          .catch(() => ({ stdout: "" }));
        return stdout !== "";
      };
      const file = resolve(worktree, "src/rule.ts");
      await writeFile(
        file,
        "export function limit(max: number) {\n  return max * 3;\n}\n",
      );
      await sandbox.runGit(["-C", "wt", "add", "-A"]);
      await sandbox.runGit([
        "-C",
        "wt",
        "commit",
        "-qm",
        "rule",
        "--no-verify",
      ]);
      // What the hook does after a commit: only then it is known which code the decision is about.
      await sandbox.runCli(
        ["analyze", "src/rule.ts", "--agent-authored", "--stage"],
        {
          ...inWorktree,
          input: JSON.stringify({
            decisions: [
              {
                title: "Garnet limit",
                content: "Garnet.",
                nodeType: "rule",
                confidence: 0.9,
              },
            ],
          }),
        },
      );
      await sandbox.runCli(["analyze"], inWorktree);
      await sandbox.runCli(["analyze", "--flush-staged-l3"], inWorktree);
      await sandbox.runGit(["merge", "-q", "--ff-only", "feature"]);
      await sandbox.runCli(["analyze"]);
      expect(await query("Garnet")).toContain("Garnet limit");
      await sandbox.runCli(["snapshot"]);
      expect(await isMarked()).toBe(false);

      // The code goes away here; the other folder has the decision, but wrote no snapshot yet.
      await writeFile(
        resolve(sandbox.dir, "src/rule.ts"),
        "export const nothing = null;\n",
      );
      await sandbox.runGit(["commit", "-qam", "gone", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      await sandbox.runCli(["snapshot"]);
      expect(await isMarked()).toBe(true);
      await sandbox.runGit([
        "-C",
        "wt",
        "merge",
        "-q",
        "--ff-only",
        (await sandbox.runGit(["rev-parse", "HEAD"])).stdout.trim(),
      ]);
      await sandbox.runCli(["analyze"], inWorktree);
      await sandbox.runCli(["snapshot"], inWorktree);
      expect(await isMarked()).toBe(true);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-transition] a decision that was recorded directly is outdated when its file is rewritten, and returns with the code",
    async () => {
      const file = resolve(sandbox.dir, "src/a.ts");
      const statusAfter = async (code: string) => {
        await writeFile(file, code);
        await sandbox.runGit(["commit", "-qam", "code", "--no-verify"]);
        await sandbox.runCli(["analyze"]);
        await sandbox.runCli(["snapshot"]);
        return /validity=(\w+)/.exec(await query("Quartz"))?.[1];
      };
      await record("Quartz stays");
      expect(
        await statusAfter("export const a = 1;\nexport const b = 2;\n"),
      ).toBe("active");
      expect(await statusAfter("export   const a=1;\n")).toBe("active");
      expect(await statusAfter("export const other = null;\n")).toBe("garbage");

      // A new clone gets it with its mark, and not as a valid one.
      await sandbox.runGit(["clone", "-q", ".", "wt/clone"]);
      const clone = { cwd: resolve(worktree, "clone") };
      expect(await query("Quartz", clone)).toContain("validity=garbage");
      expect(await statusAfter("export const a = 1;\n")).toBe("active");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issue #789
  it(
    "[state-transition] a decision about a deleted file is still found after clean and hydrate",
    async () => {
      await record("Quartz stays");
      await writeFile(
        resolve(sandbox.dir, "src/b.ts"),
        "export const b = 1;\n",
      );
      await sandbox.runGit(["rm", "-q", "src/a.ts"]);
      await sandbox.runGit(["add", "-A"]);
      await sandbox.runGit(["commit", "-qm", "drop", "--no-verify"]);
      for (const command of ["analyze", "snapshot", "clean", "hydrate"]) {
        await sandbox.runCli([command]);
      }
      expect(await query("Quartz")).toMatch(
        /Quartz stays[\s\S]*no longer in the graph/,
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issue #793
  it(
    "[happy] a fresh clone uses the shared graph for the first decision",
    async () => {
      await record("Quartz stays");
      await sandbox.runGit(["clone", "-q", ".", "wt/clone"]);
      const clone = { cwd: resolve(worktree, "clone") };
      const { stdout, stderr } = await record("Sapphire goes", clone);
      expect(stdout + stderr).toContain("1 persisted");
      expect(await query("Quartz", clone)).toContain("Quartz stays");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issue #794
  it(
    "[error-handling] a shared graph that is damaged does not stop a query",
    async () => {
      await record("Quartz stays");
      const branch = resolve(sandbox.dir, "wt/branch");
      await sandbox.runGit([
        "worktree",
        "add",
        "-q",
        branch,
        "docuvia-knowledge",
      ]);
      await writeFile(resolve(branch, "graph/nodes.jsonl"), "{\n");
      const { stdout: head } = await sandbox.runGit(["rev-parse", "HEAD"]);
      await sandbox.runGit([
        "-C",
        branch,
        "commit",
        "-qam",
        `broken\n\nDocuvia-Source: ${head}`,
        "--no-verify",
      ]);
      const text = await query("Quartz");
      expect(text).toContain("Quartz stays");
      expect(text).toContain("cannot be read");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // Windows and root have no such folders.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "[boundary] a query works in a folder that cannot be written",
    async () => {
      await record("Quartz stays");
      const folder = resolve(sandbox.dir, ".docuvia");
      await chmod(folder, 0o555);
      try {
        const start = Date.now();
        expect(await query("Quartz")).toContain("Quartz stays");
        expect(Date.now() - start).toBeLessThan(8_000);
      } finally {
        await chmod(folder, 0o755);
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] review reminds of a decision until one is recorded",
    async () => {
      const review = async () =>
        (await sandbox.runCli(["review", "HEAD~1"])).stdout;
      await appendFile(resolve(sandbox.dir, "README.md"), "text\n");
      await sandbox.runGit(["add", "-A"]);
      await sandbox.runGit(["commit", "-qm", "docs", "--no-verify"]);
      expect(await review()).not.toContain("No decision is recorded");
      await appendFile(
        resolve(sandbox.dir, "src/a.ts"),
        "export const c = 2;\n",
      );
      await sandbox.runGit(["commit", "-qam", "code", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      expect(await review()).toContain("No decision is recorded");
      await record("Quartz stays");
      expect(await review()).not.toContain("No decision is recorded");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

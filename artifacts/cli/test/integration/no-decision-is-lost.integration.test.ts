import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { removeTempDir } from "../support/integration-env.js";
import { TestSandbox } from "../support/sandbox.js";

// TDD-SOURCE: an independent review of 1.39.5, two clones that both record decisions

const BRANCH = "docuvia-knowledge";
type Outcome = Awaited<ReturnType<TestSandbox["runCli"]>>;

describe("no decision is lost between clones and worktrees", () => {
  let shared: string;
  let clones: TestSandbox[];

  const run = (clone: TestSandbox, ...args: string[]) =>
    clone.runCli(args).catch((error: Outcome) => error);
  const git = async (clone: TestSandbox, ...args: string[]) =>
    (await clone.runGit(args)).stdout.trim();
  const decide = async (clone: TestSandbox, ...titles: string[]) => {
    const decisions = titles.map((title) => ({
      title,
      content: `Because of ${title}`,
      nodeType: "decision",
      confidence: 0.9,
    }));
    const file = join(shared, "decisions.json");
    await writeFile(file, JSON.stringify({ decisions }));
    return run(
      clone,
      "analyze",
      "main.go",
      "--agent-authored",
      `--decisions-file=${file}`,
    );
  };
  const saved = async (clone: TestSandbox) =>
    (await git(clone, "grep", "-h", '"title"', BRANCH, "--", "knowledge/_l3"))
      .split("\n")
      .map((line) => /"title": "(.*)"/.exec(line)?.[1])
      .sort();

  beforeEach(async () => {
    shared = await mkdtemp(join(tmpdir(), "docuvia-shared-"));
    clones = [new TestSandbox(), new TestSandbox()];
    const [a, b] = clones as [TestSandbox, TestSandbox];
    await a.setup({
      initGit: true,
      files: { "main.go": "package m\nfunc Lock() {}\n" },
    });
    await git(a, "add", "-A");
    await git(a, "commit", "-q", "--no-verify", "-m", "files");
    await run(a, "init", "--platform=");
    const remote = join(shared, "remote.git");
    await git(a, "init", "-q", "--bare", remote);
    await git(a, "remote", "add", "origin", remote);
    await git(a, "push", "-q", "--no-verify", "origin", "HEAD:main", BRANCH);
    await b.setup({ initGit: true, files: {} });
    await git(b, "remote", "add", "origin", remote);
    await git(b, "fetch", "-q", "origin", "main", `${BRANCH}:${BRANCH}`);
    await git(b, "reset", "-q", "--hard", "FETCH_HEAD");
    await run(b, "init", "--platform=");
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(async () => {
    await Promise.all(clones.map((clone) => clone.teardown()));
    // The hook after a commit can still run in here, and Windows locks its folder.
    removeTempDir(shared);
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy][state-diff] two clones keep the decisions of both when they meet",
    async () => {
      const [a, b] = clones as [TestSandbox, TestSandbox];
      await decide(b, "Beta");
      await decide(a, "Gamma");
      await git(a, "push", "-q", "--no-verify", "origin", BRANCH);
      await run(b, "sync-knowledge");
      expect(await saved(b)).toEqual(["Beta", "Gamma"]);
      await run(a, "sync-knowledge");
      expect(await saved(a)).toEqual(["Beta", "Gamma"]);
      expect((await run(a, "query", "Beta")).stdout).toContain(
        "Because of Beta",
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS * 2,
  );

  // TDD-SOURCE: issue #759
  it(
    "[state-diff] a third clone that only hydrates gets the decisions of both",
    async () => {
      const [a, b] = clones as [TestSandbox, TestSandbox];
      await decide(b, "Beta");
      await decide(a, "Gamma");
      await git(a, "push", "-q", "--no-verify", "origin", BRANCH);
      await run(b, "sync-knowledge");
      await git(a, "fetch", "-q", "origin", BRANCH);
      await git(a, "update-ref", `refs/heads/${BRANCH}`, "FETCH_HEAD");
      await rm(join(a.dir, ".docuvia"), { recursive: true });
      await run(a, "hydrate");
      const { stdout } = await run(a, "query", "main.go");
      expect(stdout).toContain("Because of Beta");
      expect(stdout).toContain("Because of Gamma");
    },
    SUBPROCESS_TEST_TIMEOUT_MS * 2,
  );

  it(
    "[boundary] an older version does not get the decisions of a newer one through a merge",
    async () => {
      const [a, b] = clones as [TestSandbox, TestSandbox];
      const old = await git(a, "rev-parse", "HEAD");
      await writeFile(join(b.dir, "more.go"), "package m\nfunc More() {}\n");
      await git(b, "add", "-A");
      await git(b, "commit", "-q", "--no-verify", "-m", "newer");
      await run(b, "analyze");
      await run(b, "snapshot");
      await decide(b, "Newer");
      await git(b, "push", "-q", "--no-verify", "origin", "HEAD:main", BRANCH);
      // The older version is analyzed last, so its snapshot lies right below the merge.
      await rm(join(a.dir, ".docuvia"), { recursive: true });
      await git(a, "branch", "-q", "-D", BRANCH);
      await run(a, "init", "--platform=");
      await decide(a, "Old");
      await git(a, "fetch", "-q", "origin", "main");
      const main = await git(a, "rev-parse", "FETCH_HEAD");
      await run(a, "sync-knowledge");
      expect(await saved(a)).toEqual(["Newer", "Old"]);
      const third = async (commit: string) => {
        await git(a, "checkout", "-q", commit);
        await rm(join(a.dir, ".docuvia"), { recursive: true });
        await run(a, "hydrate");
        return (await run(a, "query", "main.go")).stdout;
      };
      expect(await third(old)).not.toContain("Because of Newer");
      expect(await third(main)).toContain("Because of Newer");
    },
    SUBPROCESS_TEST_TIMEOUT_MS * 2,
  );

  // TDD-SOURCE: issue #757
  it(
    "[error-handling][state-diff] a shared graph without its links is refused, and the local one stays",
    async () => {
      const [a] = clones as [TestSandbox];
      const links = () => {
        const db = a.getDb();
        const row = db.prepare("SELECT count(*) AS n FROM node_links").get();
        db.close();
        return (row as { n: number }).n;
      };
      const before = links();
      expect(before).toBeGreaterThanOrEqual(1);
      const message = await git(a, "log", "-1", "--format=%B", BRANCH);
      const worktree = join(shared, "branch");
      await git(a, "worktree", "add", "-q", worktree, BRANCH);
      await rm(join(worktree, "graph/edges.jsonl"));
      await git(a, "-C", worktree, "add", "-A");
      await git(
        a,
        ...["-C", worktree, "commit", "-q", "--no-verify", "-m", message],
      );
      const { exitCode, stderr, stdout } = await run(a, "hydrate", "--force");
      expect(exitCode).toBe(1);
      expect(stdout + stderr).toContain(`0 of ${before} edges`);
      expect(links()).toBe(before);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling][invalid-input] a decision that could not be saved is announced, and saved next time",
    async () => {
      const [a] = clones as [TestSandbox];
      const lock = join(a.dir, ".git/refs/heads", `${BRANCH}.lock`);
      await writeFile(lock, "");
      const failed = await decide(a, "First");
      expect(failed.stderr).toContain("only in .docuvia/ on this machine");
      await rm(lock);
      const second = await decide(a, "Second");
      expect(second.stderr).not.toContain("only in .docuvia/");
      expect(await saved(a)).toEqual(["First", "Second"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress][boundary] two worktrees that write at once lose nothing",
    async () => {
      const [a] = clones as [TestSandbox];
      const linked = new TestSandbox();
      linked.dir = join(shared, "linked");
      await git(a, "worktree", "add", "-q", linked.dir);
      await run(linked, "init", "--platform=");
      const names = [1, 2, 3, 4];
      const write = async (where: TestSandbox, title: string) => {
        const file = join(shared, `${title}.json`);
        const decision = {
          title,
          content: `Because of ${title}`,
          nodeType: "decision",
          confidence: 0.9,
        };
        await writeFile(file, JSON.stringify({ decisions: [decision] }));
        await run(
          where,
          "analyze",
          "main.go",
          "--agent-authored",
          `--decisions-file=${file}`,
        );
      };
      await Promise.all(
        names.map((n) => write(n % 2 ? a : linked, `Choice${n}`)),
      );
      expect(await saved(a)).toEqual(names.map((n) => `Choice${n}`));
    },
    SUBPROCESS_TEST_TIMEOUT_MS * 2,
  );
});

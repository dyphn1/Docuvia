import { rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../support/sandbox.js";

// TDD-SOURCE: #730, a decision was lost with .docuvia/ until the next snapshot

const BRANCH = "docuvia-knowledge";

describe("decisions are saved when they are written", () => {
  const sandbox = new TestSandbox();
  const at = (file: string) => resolve(sandbox.dir, file);
  const git = async (...args: string[]) =>
    (await sandbox.runGit(args)).stdout.trim();
  const run = async (...args: string[]) => {
    const { exitCode, stdout, stderr } = await sandbox
      .runCli(args)
      .catch((error: Awaited<ReturnType<typeof sandbox.runCli>>) => error);
    return { exitCode, text: `${stdout}\n${stderr}` };
  };
  const decide = async (titles: string[]) => {
    const decisions = titles.map((title) => ({
      title,
      content: `Because of ${title}`,
      nodeType: "decision",
      confidence: 0.9,
    }));
    await writeFile(at("../decisions.json"), JSON.stringify({ decisions }));
    const file = `--decisions-file=${at("../decisions.json")}`;
    return run("analyze", "main.go", "--agent-authored", file);
  };
  const subjects = async () =>
    (await git("log", "--format=%s", BRANCH)).split("\n");
  const cards = async () =>
    (await git("ls-tree", "-r", "--name-only", BRANCH, "knowledge/_l3/"))
      .split("\n")
      .filter(Boolean);

  beforeEach(async () => {
    await sandbox.setup({
      initGit: true,
      files: { "main.go": "package m\nfunc Lock() {}\n" },
    });
    await git("add", "-A");
    await git("commit", "-q", "--no-verify", "-m", "files");
    await run("init", "--platform=");
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(async () => {
    await rm(at("../decisions.json"), { force: true });
    await sandbox.teardown();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy] a decision outlives .docuvia/ without a snapshot",
    async () => {
      const files = await git("ls-tree", "-r", "--name-only", BRANCH);
      await decide(["LockChoice"]);
      const after = await git("ls-tree", "-r", "--name-only", BRANCH);
      const added = after.split("\n").filter((f) => !files.includes(f));
      expect(added).toEqual(await cards());
      expect(added.length).toBe(1);
      await rm(at(".docuvia"), { recursive: true });
      await run("init", "--platform=");
      expect((await run("query", "LockChoice")).text).toContain(
        "Because of LockChoice",
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] the graph does not look outdated, and hydrate brings the decision back",
    async () => {
      await decide(["LockChoice"]);
      await run("query", "Lock");
      const log = at(".docuvia/logs/hydrate.log");
      const before = existsSync(log);
      await run("query", "Lock");
      expect(existsSync(log)).toBe(before);
      await rm(at(".docuvia"), { recursive: true });
      await run("hydrate");
      expect((await run("query", "LockChoice")).text).toContain(
        "Because of LockChoice",
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] the same decision again adds no commit, and a snapshot keeps it",
    async () => {
      await decide(["LockChoice"]);
      const once = await subjects();
      expect(once[0]).toBe("Decisions [+1]");
      await decide(["LockChoice"]);
      expect(await subjects()).toEqual(once);
      await writeFile(at("main.go"), "package m\nfunc Lock2() {}\n");
      await git("commit", "-qam", "change", "--no-verify");
      await run("analyze");
      await run("snapshot");
      expect((await subjects())[0]).toMatch(/^Snapshot/);
      expect((await cards()).length).toBe(1);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] without a knowledge branch the decision is still written",
    async () => {
      await git("branch", "-D", BRANCH);
      expect((await decide(["LockChoice"])).exitCode).toBe(0);
      expect((await run("query", "LockChoice")).text).toContain(
        "Because of LockChoice",
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] a refused decision leaves the branch as it is",
    async () => {
      const before = await subjects();
      const { exitCode } = await decide([""]);
      expect(exitCode).not.toBe(0);
      expect(await subjects()).toEqual(before);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress] 200 decisions at once are one commit",
    async () => {
      const before = (await subjects()).length;
      await decide(Array.from({ length: 200 }, (_, n) => `Choice${n}`));
      expect((await subjects()).length).toBe(before + 1);
      expect((await cards()).length).toBe(200);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

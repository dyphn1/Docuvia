import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { removeTempDir } from "../support/integration-env.js";
import { TestSandbox } from "../support/sandbox.js";

// TDD-SOURCE: STOR-006 (#799), two versions of Docuvia in one team

const BRANCH = "docuvia-knowledge";
const METADATA = "graph/metadata.json";
type Outcome = Awaited<ReturnType<TestSandbox["runCli"]>>;

describe("a snapshot of a newer version", () => {
  let project: TestSandbox;
  let shared: string;

  const run = (...args: string[]) =>
    project.runCli(args).catch((error: Outcome) => error);
  const git = async (...args: string[]) =>
    (
      await project.runGit(["-c", "core.hooksPath=no-hooks", ...args])
    ).stdout.trim();
  const versions = async (ref: string) =>
    JSON.parse(await git("show", `${ref}:${METADATA}`)) as {
      snapshotVersion: number;
      capabilities: { callResolutions: { version: number } };
    };
  /** Commits the snapshot of `ref` again as a version from the future would write it. */
  const writeFuture = async (ref: string, message: string) => {
    const metadata = await versions(ref);
    metadata.capabilities.callResolutions.version += 1;
    const folder = join(shared, "future");
    await git("worktree", "add", "-q", "--detach", folder, ref);
    await writeFile(join(folder, METADATA), JSON.stringify(metadata));
    await git("-C", folder, "commit", "-qam", message);
    const sha = await git("-C", folder, "rev-parse", "HEAD");
    await git("worktree", "remove", "--force", folder);
    return sha;
  };
  const source = async () =>
    `future\n\nDocuvia-Source: ${await git("rev-parse", "HEAD")}`;
  const decide = async (title: string) => {
    const file = join(shared, `${title}.json`);
    const decision = {
      title,
      content: `Because of ${title}`,
      nodeType: "decision",
      confidence: 0.9,
    };
    await writeFile(file, JSON.stringify({ decisions: [decision] }));
    return run(
      "analyze",
      "a.ts",
      "--agent-authored",
      `--decisions-file=${file}`,
    );
  };
  const titles = () =>
    git("grep", "-h", '"title"', BRANCH, "--", "knowledge/_l3");

  beforeEach(async () => {
    shared = await mkdtemp(join(tmpdir(), "docuvia-versions-"));
    project = new TestSandbox();
    await project.setup({
      initGit: true,
      files: { "a.ts": "export function hello() { return 1; }\n" },
    });
    await git("add", "-A");
    await git("commit", "-q", "-m", "files");
    await run("init", "--platform=");
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(async () => {
    await project.teardown();
    removeTempDir(shared);
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy] no warning for a snapshot of this version, which has its number",
    async () => {
      const { stderr } = await run("snapshot");
      expect(stderr).not.toContain("newer than this version");
      expect(
        (await versions(BRANCH)).capabilities.callResolutions.version,
      ).toBe(2);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] each command warns once, and the newer graph stays",
    async () => {
      await git(
        "branch",
        "-f",
        BRANCH,
        await writeFuture(BRANCH, await source()),
      );
      const tree = await git("rev-parse", `${BRANCH}^{tree}`);
      for (const args of [
        ["status"],
        ["doctor", "--skip-llm"],
        ["init", "--platform="],
        ["sync-knowledge"],
        ["hydrate", "--force"],
        ["snapshot"],
      ]) {
        const { stdout, stderr } = await run(...args);
        expect(stderr.match(/newer than this version/g), args[0]).toHaveLength(
          1,
        );
        expect(stderr).toContain("call resolutions (version 3)");
        expect(stdout).not.toContain("newer than this version");
      }
      expect(await git("rev-parse", `${BRANCH}^{tree}`)).toBe(tree);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] JSON output has the warning as a field and is still JSON",
    async () => {
      await git(
        "branch",
        "-f",
        BRANCH,
        await writeFuture(BRANCH, await source()),
      );
      await rm(join(project.dir, ".docuvia"), {
        recursive: true,
        maxRetries: 5,
      });
      const { stdout, stderr } = await run("query", "hello", "--format=json");
      expect(JSON.parse(stdout).versionWarnings).toEqual([
        expect.stringContaining("call resolutions (version 3)"),
      ]);
      expect(stderr).not.toContain("newer than this version");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] a decision of the older version is saved beside the newer graph",
    async () => {
      await git(
        "branch",
        "-f",
        BRANCH,
        await writeFuture(BRANCH, await source()),
      );
      await decide("Mine");
      await run("snapshot");
      expect(await titles()).toContain("Mine");
      expect(
        (await versions(BRANCH)).capabilities.callResolutions.version,
      ).toBe(3);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] a new clone keeps the newer graph that only the remote has",
    async () => {
      const future = await writeFuture(BRANCH, await source());
      for (const command of [["init", "--platform="], ["snapshot"]]) {
        await git("update-ref", `refs/remotes/origin/${BRANCH}`, future);
        await git("update-ref", "-d", `refs/heads/${BRANCH}`);
        if (command[0] === "init")
          await rm(join(project.dir, ".docuvia"), {
            recursive: true,
            maxRetries: 5,
          });
        const { stderr } = await run(...command);
        expect(stderr.match(/newer than this version/g)).toHaveLength(1);
        expect(
          (await versions(BRANCH)).capabilities.callResolutions.version,
          command[0],
        ).toBe(3);
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] each query warns, not only the one that loads the graph, also without a result",
    async () => {
      await git(
        "branch",
        "-f",
        BRANCH,
        await writeFuture(BRANCH, await source()),
      );
      await run("hydrate", "--force");
      const found = await run("impact", "hello", "--format=json");
      expect(JSON.parse(found.stdout).versionWarnings).toHaveLength(1);
      for (const args of [
        ["query", "hello"],
        ["impact", "nothing"],
        ["impact", "nothing", "--format=json"],
        ["status", "--format=json"],
      ]) {
        const { stderr } = await run(...args);
        expect(
          stderr.match(/newer than this version/g),
          args.join(" "),
        ).toHaveLength(1);
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] a merge keeps the newer graph, although the older one is of a later commit",
    async () => {
      const remote = join(shared, "remote.git");
      await git("init", "-q", "--bare", remote);
      await git("remote", "add", "origin", remote);
      const future = await writeFuture(BRANCH, await source());
      await git("push", "-q", "origin", `${future}:refs/heads/${BRANCH}`);
      await writeFile(join(project.dir, "b.ts"), "export const later = 1;\n");
      await git("add", "-A");
      await git("commit", "-q", "-m", "later");
      await run("analyze");
      await run("snapshot");
      await decide("Mine");
      expect(
        (await versions(BRANCH)).capabilities.callResolutions.version,
      ).toBe(2);

      const { stderr } = await run("sync-knowledge");
      expect(stderr).toContain("newer than this version");
      for (const ref of [BRANCH, `origin/${BRANCH}`]) {
        await git("fetch", "-q", "origin");
        expect(
          (await versions(ref)).capabilities.callResolutions.version,
          ref,
        ).toBe(3);
      }
      expect(await titles()).toContain("Mine");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress][state-diff] saving at the same time loses no decision and not the newer graph",
    async () => {
      await git(
        "branch",
        "-f",
        BRANCH,
        await writeFuture(BRANCH, await source()),
      );
      await Promise.all([
        decide("One"),
        decide("Two"),
        run("snapshot"),
        decide("Three"),
        run("snapshot"),
      ]);
      const saved = await titles();
      for (const title of ["One", "Two", "Three"])
        expect(saved).toContain(title);
      expect(
        (await versions(BRANCH)).capabilities.callResolutions.version,
      ).toBe(3);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] metadata that cannot be read is no newer version",
    async () => {
      const folder = join(shared, "broken");
      await git("worktree", "add", "-q", folder, BRANCH);
      await writeFile(join(folder, METADATA), "{ not json");
      await git("-C", folder, "commit", "-qam", await source());
      await git("worktree", "remove", "--force", folder);
      const { stderr } = await run("status");
      expect(stderr).not.toContain("newer than this version");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

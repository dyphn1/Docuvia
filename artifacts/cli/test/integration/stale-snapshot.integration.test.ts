import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolve } from "path";
import { writeFileSync } from "fs";
import { execFileSync } from "child_process";
import { GitConstants } from "@workspace/contracts";
import { GraphStore } from "@workspace/schema";
import { TestSandbox } from "../support/sandbox.js";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";

// #650: another worktree or a teammate moves the knowledge branch to a snapshot of an older source
// commit. A read command must not replace the newer local graph with it.
// [happy] a snapshot of a newer commit is still loaded.
// [invalid-input] a snapshot in the old format, whose metadata does not name its source commit.
// [stress] the branch moves to an older snapshot again and again.
// [error-handling] an older or diverged snapshot leaves the local graph alone.
// [state-diff] the ingested commit and symbols are compared before and after the read command.
describe("a read command and a snapshot of another commit (#650)", () => {
  let sandbox: TestSandbox;

  const git = async (...args: string[]) =>
    (await sandbox.runGit(args)).stdout.trim();
  const cli = async (...args: string[]) => {
    const result = await sandbox.runCli(args, { reject: false });
    expect(result.exitCode, result.stderr).toBe(0);
    return `${result.stdout}\n${result.stderr}`;
  };
  const commit = async (file: string, body: string) => {
    writeFileSync(resolve(sandbox.dir, file), body);
    await git("add", "-A", "--", "src");
    await git("commit", "--no-verify", "-m", file);
    return git("rev-parse", "HEAD");
  };
  const local = async () => {
    const store = await GraphStore.open({
      dbPath: resolve(sandbox.dir, ".docuvia/local.db"),
      readonly: true,
    });
    try {
      return {
        source: store.meta.get(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA),
        hasB: store.graph.findNodeByName("onlyInB") !== undefined,
      };
    } finally {
      await store.close();
    }
  };
  /** Re-publishes an existing snapshot as the branch tip, as another worktree's push would. */
  const republish = async (knowledgeSha: string) => {
    const branch = GitConstants.KNOWLEDGE_ROOT;
    const message = await git("log", "-1", "--format=%B", knowledgeSha);
    const sha = await git(
      "commit-tree",
      `${knowledgeSha}^{tree}`,
      "-p",
      branch,
      "-m",
      message,
    );
    await git("update-ref", `refs/heads/${branch}`, sha);
    return sha;
  };

  /** The snapshot as versions before `lastIngestedSourceSha` wrote it: only the trailer names A. */
  const withoutSourceInMetadata = async (ref: string) => {
    const file = `${GitConstants.GRAPH_DIR_NAME}/${GitConstants.METADATA_JSON_NAME}`;
    const metadata = JSON.parse(await git("show", `${ref}:${file}`));
    delete metadata.lastIngestedSourceSha;
    const index = { GIT_INDEX_FILE: resolve(sandbox.dir, ".git/old-format") };
    const temp = resolve(sandbox.dir, ".git/old-metadata.json");
    writeFileSync(temp, JSON.stringify(metadata));
    const blob = await git("hash-object", "-w", temp);
    const run = (...args: string[]) =>
      execFileSync("git", args, {
        cwd: sandbox.dir,
        env: { ...process.env, ...index },
        encoding: "utf8",
      }).trim();
    run("read-tree", ref);
    run("update-index", "--cacheinfo", `100644,${blob},${file}`);
    const message = await git("log", "-1", "--format=%B", ref);
    return git("commit-tree", run("write-tree"), "-m", message);
  };

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({
      initGit: true,
      files: {
        "package.json": JSON.stringify({ name: "stale-snapshot" }),
        "src/a.ts": "export function inA() { return 1; }\n",
      },
    });
    await git("add", "-A");
    await git("commit", "-m", "initial");
    await cli("init");
    await git("config", "core.hooksPath", "no-hooks");
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await sandbox.teardown();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "keeps the newer local graph when the snapshot is older, and says so once",
    async () => {
      const older = await git("rev-parse", GitConstants.KNOWLEDGE_ROOT);
      const head = await commit(
        "src/b.ts",
        "export function onlyInB() { return 2; }\n",
      );
      await cli("analyze");
      expect(await local()).toEqual({ source: head, hasB: true });

      await republish(older);
      await cli("status");
      expect(await local()).toEqual({ source: head, hasB: true });

      await republish(older);
      expect(await cli("hydrate")).toContain("newer");
      expect(await local()).toEqual({ source: head, hasB: true });

      await cli("hydrate", "--force");
      expect((await local()).hasB).toBe(false);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress] keeps it however often an old-format snapshot of an older commit is published",
    async () => {
      const older = await withoutSourceInMetadata(GitConstants.KNOWLEDGE_ROOT);
      const head = await commit(
        "src/b.ts",
        "export function onlyInB() { return 2; }\n",
      );
      await cli("analyze");
      for (let i = 0; i < 4; i++) {
        await republish(older);
        await cli("status");
        expect(await local()).toEqual({ source: head, hasB: true });
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "still loads a snapshot of a newer commit",
    async () => {
      const older = await git("rev-parse", GitConstants.KNOWLEDGE_ROOT);
      const head = await commit(
        "src/b.ts",
        "export function onlyInB() { return 2; }\n",
      );
      await cli("analyze");
      await cli("snapshot");
      const newer = await git("rev-parse", GitConstants.KNOWLEDGE_ROOT);
      await git(
        "update-ref",
        `refs/heads/${GitConstants.KNOWLEDGE_ROOT}`,
        older,
      );
      await cli("hydrate", "--force");
      expect((await local()).hasB).toBe(false);

      await git(
        "update-ref",
        `refs/heads/${GitConstants.KNOWLEDGE_ROOT}`,
        newer,
      );
      await cli("status");
      expect(await local()).toEqual({ source: head, hasB: true });
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "keeps the local graph when the only snapshot belongs to another branch",
    async () => {
      const main = await git("rev-parse", "HEAD");
      await git("checkout", "-q", "-b", "other");
      await commit("src/c.ts", "export function onlyInC() { return 3; }\n");
      await cli("analyze");
      await cli("snapshot");
      const diverged = await git("rev-parse", GitConstants.KNOWLEDGE_ROOT);

      await git("checkout", "-q", "-b", "mine", main);
      const head = await commit(
        "src/b.ts",
        "export function onlyInB() { return 2; }\n",
      );
      await cli("analyze", "--force");
      expect(await local()).toEqual({ source: head, hasB: true });

      // A branch whose only stamped snapshot is the diverged one falls back to the tip.
      const tree = await git("rev-parse", `${diverged}^{tree}`);
      const message = await git("log", "-1", "--format=%B", diverged);
      const orphan = await git("commit-tree", tree, "-m", message);
      await git(
        "update-ref",
        `refs/heads/${GitConstants.KNOWLEDGE_ROOT}`,
        orphan,
      );
      await cli("status");
      expect(await local()).toEqual({ source: head, hasB: true });
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "names the commit the graph was built from, not HEAD, in a snapshot (#652)",
    async () => {
      const built = await git("rev-parse", "HEAD");
      const head = await commit(
        "src/b.ts",
        "export function onlyInB() { return 2; }\n",
      );
      const trailer = () =>
        git("log", "-1", "--format=%B", GitConstants.KNOWLEDGE_ROOT);
      await cli("snapshot");
      expect(await trailer()).toContain(`Docuvia-Source: ${built}`);

      await cli("analyze");
      await cli("snapshot");
      expect(await trailer()).toContain(`Docuvia-Source: ${head}`);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "records the commit of an old-format snapshot it loads, so the next snapshot names it (#652)",
    async () => {
      const ref = `refs/heads/${GitConstants.KNOWLEDGE_ROOT}`;
      const older = await git("rev-parse", GitConstants.KNOWLEDGE_ROOT);
      const head = await commit(
        "src/b.ts",
        "export function onlyInB() { return 2; }\n",
      );
      await cli("analyze");
      await cli("snapshot");
      const oldFormat = await withoutSourceInMetadata(
        GitConstants.KNOWLEDGE_ROOT,
      );
      await git("update-ref", ref, older);
      await cli("hydrate", "--force");
      expect((await local()).hasB).toBe(false);

      await git("update-ref", ref, oldFormat);
      await cli("hydrate");
      expect(await local()).toEqual({ source: head, hasB: true });
      await cli("snapshot");
      expect(
        await git("log", "-1", "--format=%B", GitConstants.KNOWLEDGE_ROOT),
      ).toContain(`Docuvia-Source: ${head}`);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] rebuilds the graph when its commit was rewritten and removed",
    async () => {
      await commit("src/gone.ts", "export function gone() { return 0; }\n");
      await cli("analyze");
      await git("reset", "-q", "--hard", "HEAD~1");
      const head = await commit(
        "src/b.ts",
        "export function onlyInB() { return 2; }\n",
      );
      await git("reflog", "expire", "--expire=now", "--all");
      await git("gc", "-q", "--prune=now");
      await cli("analyze");
      expect(await local()).toEqual({ source: head, hasB: true });
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

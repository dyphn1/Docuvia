import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../../support/sandbox.js";

const isWindows = process.platform === "win32";

describe("Command: docuvia doctor, on a real repository", () => {
  const sandbox = new TestSandbox();
  afterEach(async () => {
    fs.rmSync(`${sandbox.dir}-other`, { recursive: true, force: true });
    await sandbox.teardown();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  /** The status in the table of each check. */
  async function check(): Promise<Record<string, string>> {
    const { stdout } = await sandbox.runCli(["doctor", "--skip-llm"], {
      reject: false,
    });
    return Object.fromEntries(
      [...stdout.matchAll(/^│ (\w+) +│ \S+ (PASS|FAIL) /gm)].map(
        ([, name, status]) => [name, status],
      ),
    );
  }

  it(
    "[happy][error-handling] passes every check after init, and names what was broken afterwards",
    async () => {
      await sandbox.setup({
        initGit: true,
        files: {
          "src/index.ts": "export function hello() {}\n",
          "README.md": "See `src/index.ts`.\n",
        },
      });
      await sandbox.runGit(["add", "-A"]);
      await sandbox.runGit(["commit", "-qm", "initial"]);
      await sandbox.runGit(["init", "-q", "--bare", ".git/remote"]);
      await sandbox.runGit(["remote", "add", "origin", ".git/remote"]);
      await sandbox.runCli(["init"]);
      const at = (file: string) => path.join(sandbox.dir, file);
      // The hooks need a `docuvia` of the project; the developer may have a global one or none.
      for (const name of ["docuvia", "docuvia.cmd"]) {
        fs.mkdirSync(at("node_modules/.bin"), { recursive: true });
        // Without the first line, sh on Windows skips it and finds the real one of this repository.
        fs.writeFileSync(
          at(`node_modules/.bin/${name}`),
          name.endsWith(".cmd") ? "" : "#!/bin/sh\n",
          { mode: 0o755 },
        );
      }
      // Only files that end in .log count.
      fs.writeFileSync(at(".docuvia/logs/x.txt"), '{"level":50}\n');
      expect(await check()).toEqual(
        Object.fromEntries(
          [
            "agent_authored_adoption",
            "agent_hooks_claude",
            "agent_hooks_cursor",
            "call_graph_resolution",
            "canary_self_test",
            "detached_decisions",
            "document_references",
            "git_hook",
            "git_reachability",
            "graph_empty",
            "l2_semantic_coverage",
            "logs",
            "lsp_binary_typescript",
            "post_commit_ingestion",
            "pre_push_hook",
            "sqlite_integrity",
            "sqlite_wal_bloat",
            "staged_l3_decisions",
            "tier_b_commit_cap",
            "tier_b_coverage",
            "tier_c_queue",
            "worktree_divergence",
          ].map((name) => [name, "PASS"]),
        ),
      );

      const other = `${sandbox.dir}-other`;
      await sandbox.runGit(["worktree", "add", "-q", other]);
      fs.mkdirSync(path.join(other, ".docuvia"));
      fs.writeFileSync(path.join(other, ".docuvia/local.db"), "");
      await sandbox.runGit(["remote", "set-url", "origin", "gone"]);
      fs.writeFileSync(at("README.md"), "See `src/gone.ts`.\n");
      await sandbox.runGit(["add", "README.md"]);
      await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "next"]);
      fs.rmSync(at(".docuvia/logs"), { recursive: true });
      fs.mkdirSync(at(".docuvia/logs"));
      fs.writeFileSync(at(".docuvia/logs/x.log"), '{"level":50}\n');
      // Another command that ran just now does not mean that the hook works.
      fs.writeFileSync(
        at(".docuvia/logs/init.log"),
        `{"ts":"${new Date().toISOString()}"}\n`,
      );
      fs.writeFileSync(
        at(".docuvia/pending-l3-decisions.json"),
        JSON.stringify({
          decisions: [
            {
              filePath: "src/index.ts",
              title: "t",
              content: "c",
              nodeType: "decision",
              confidence: 1,
              stagedAt: "2020-01-01T00:00:00.000Z",
            },
          ],
        }),
      );
      for (const hook of ["post-commit", "pre-push"]) {
        fs.chmodSync(at(`.git/hooks/${hook}`), 0o644);
      }

      const broken = await check();
      expect(
        Object.keys(broken)
          .filter((name) => broken[name] === "FAIL")
          .filter((name) => !isWindows || !name.endsWith("_hook"))
          .sort(),
      ).toEqual([
        "document_references",
        ...(isWindows ? [] : ["git_hook"]),
        "git_reachability",
        "logs",
        "post_commit_ingestion",
        ...(isWindows ? [] : ["pre_push_hook"]),
        "staged_l3_decisions",
        "worktree_divergence",
      ]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] names a database file that is damaged",
    async () => {
      await sandbox.setup({ initGit: true, files: { "a.ts": "" } });
      fs.mkdirSync(path.join(sandbox.dir, ".docuvia"));
      fs.writeFileSync(path.join(sandbox.dir, ".docuvia/local.db"), "damaged");
      expect((await check()).sqlite_integrity).toBe("FAIL");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

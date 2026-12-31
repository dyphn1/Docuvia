import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { TestSandbox } from "../../support/sandbox.js";
import { resolve } from "path";
import { execFileSync } from "child_process";
import { existsSync, writeFileSync, chmodSync, readFileSync, rmSync } from "fs";
import { GitConstants } from "@workspace/contracts";
import { REAL_SUBPROCESS_TEST_TIMEOUT_MS } from "../../support/integration-env.js";

describe("Command: docuvia uninstall", () => {
  let sandbox: TestSandbox;

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({
      initGit: true,
      files: {
        "src/index.ts":
          "export function hello(): string {\n  return 'world';\n}\n",
      },
    });

    // Create an init state first
    await sandbox.runCli(["init"]);

    // Simulate generic markdown file modifications that uninstall should clean up
    const dummyMarkdown =
      "<!-- docuvia:start -->\nSome content\n<!-- docuvia:end -->\nOther user content";
    writeFileSync(resolve(sandbox.dir, "CLAUDE.md"), dummyMarkdown);
  }, REAL_SUBPROCESS_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await sandbox.teardown();
  }, REAL_SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "should securely reverse integrations, create .bak files, and wipe the database",
    async () => {
      const result = await sandbox.runCli(["uninstall"]);

      // Success
      expect(result.exitCode).toBe(0);

      // Database must be wiped
      const dbPath = resolve(sandbox.dir, ".docuvia/local.db");
      expect(existsSync(dbPath), "Local database file should be deleted").toBe(
        false,
      );

      // .bak file should be created for CLAUDE.md
      expect(existsSync(resolve(sandbox.dir, "CLAUDE.md.bak"))).toBe(true);

      // CLAUDE.md should not contain the markers
      const claudeMd = require("fs").readFileSync(
        resolve(sandbox.dir, "CLAUDE.md"),
        "utf8",
      );
      expect(claudeMd).not.toContain("<!-- docuvia:start -->");
      expect(claudeMd).toContain("Other user content");
    },
    REAL_SUBPROCESS_TEST_TIMEOUT_MS,
  );

  /**
   * Real end-to-end (real `IGitProvider`/`GitLocalProvider`, real filesystem -- no mocks) coverage
   * for the plan's §3 "Gating tests" requirement for T1 (phase1-decision-integration.md §10a,
   * `implement_slice5-doctor-reliability.md` §3): `uninstall` after a real `init` leaves zero
   * Docuvia content in both the post-commit and pre-push hook files it installed.
   */
  it(
    "removes the post-commit and pre-push hook files real init installed",
    async () => {
      const postCommitPath = resolve(
        sandbox.dir,
        ".git",
        "hooks",
        GitConstants.POST_COMMIT_HOOK_NAME,
      );
      const prePushPath = resolve(
        sandbox.dir,
        ".git",
        "hooks",
        GitConstants.PRE_PUSH_HOOK_NAME,
      );

      // `init` (already run in beforeEach) really did install both hooks with Docuvia content --
      // sanity-check the precondition before asserting uninstall removed it.
      expect(readFileSync(postCommitPath, "utf8")).toContain(
        GitConstants.POST_COMMIT_HOOK_MARKER,
      );
      expect(readFileSync(prePushPath, "utf8")).toContain(
        GitConstants.PRE_PUSH_HOOK_MARKER,
      );

      const result = await sandbox.runCli(["uninstall"]);
      expect(result.exitCode).toBe(0);

      // Nothing else was in them, so no empty files stay behind (#642).
      expect(existsSync(postCommitPath)).toBe(false);
      expect(existsSync(prePushPath)).toBe(false);
    },
    REAL_SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "keeps the user's own lines in a hook file",
    async () => {
      const hook = resolve(
        sandbox.dir,
        ".git",
        "hooks",
        GitConstants.PRE_PUSH_HOOK_NAME,
      );
      const own = "#!/bin/sh\necho mine\n";
      writeFileSync(hook, own + readFileSync(hook, "utf8"));
      await sandbox.runCli(["uninstall"]);
      expect(readFileSync(hook, "utf8")).toBe(own);
    },
    REAL_SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "removes the whole .docuvia/ directory and deletes the hidden docuvia-knowledge branch",
    async () => {
      const docuviaDir = resolve(sandbox.dir, ".docuvia");
      expect(
        existsSync(docuviaDir),
        "precondition: init created .docuvia/",
      ).toBe(true);
      const branchList = execFileSync(
        "git",
        ["branch", "--list", GitConstants.KNOWLEDGE_ROOT],
        { cwd: sandbox.dir, encoding: "utf8" },
      );
      expect(
        branchList,
        "precondition: init created the docuvia-knowledge branch",
      ).toContain(GitConstants.KNOWLEDGE_ROOT);

      const result = await sandbox.runCli(["uninstall"]);
      expect(result.exitCode).toBe(0);

      expect(existsSync(docuviaDir)).toBe(false);
      const branchListAfter = execFileSync(
        "git",
        ["branch", "--list", GitConstants.KNOWLEDGE_ROOT],
        { cwd: sandbox.dir, encoding: "utf8" },
      );
      expect(branchListAfter.trim()).toBe("");
    },
    REAL_SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "keeps the .docuvia/ directory and the knowledge branch when --keep-db is given",
    async () => {
      const docuviaDir = resolve(sandbox.dir, ".docuvia");

      const result = await sandbox.runCli(["uninstall", "--keep-db"]);
      expect(result.exitCode).toBe(0);

      expect(existsSync(docuviaDir)).toBe(true);
      const branchList = execFileSync(
        "git",
        ["branch", "--list", GitConstants.KNOWLEDGE_ROOT],
        { cwd: sandbox.dir, encoding: "utf8" },
      );
      expect(branchList).toContain(GitConstants.KNOWLEDGE_ROOT);
    },
    REAL_SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] --keep-decisions: a later init brings the decisions back",
    async () => {
      const payload = resolve(sandbox.dir, ".git", "decisions.json");
      const decision = {
        title: "Keep the greeting short",
        content: "It is read aloud.",
        nodeType: "decision",
        confidence: 0.9,
      };
      writeFileSync(payload, JSON.stringify({ decisions: [decision] }));
      await sandbox.runGit(["add", "src"]);
      await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "seed"]);
      await sandbox.runCli(["analyze"]);
      const file = `--decisions-file=${payload}`;
      await sandbox.runCli([
        "analyze",
        "src/index.ts",
        "--agent-authored",
        file,
      ]);
      await sandbox.runCli([
        "analyze",
        "src/index.ts",
        "--agent-authored",
        "--stage",
        file,
      ]);
      const staged = resolve(sandbox.dir, ".docuvia/pending-l3-decisions.json");
      const waiting = readFileSync(staged, "utf8");

      const result = await sandbox.runCli(["uninstall", "--keep-decisions"]);
      expect(result.exitCode).toBe(0);
      expect(existsSync(resolve(sandbox.dir, ".docuvia/local.db"))).toBe(false);
      expect(readFileSync(staged, "utf8")).toBe(waiting);

      await sandbox.runCli(["init", "--platform="]);
      const found = await sandbox.runCli(["query", "greeting short"]);
      expect(found.stdout).toContain(decision.title);

      // Deleting the folder by hand is the documented way to start over (#694).
      rmSync(resolve(sandbox.dir, ".docuvia"), { recursive: true });
      await sandbox.runCli(["analyze"]);
      const again = await sandbox.runCli(["query", "greeting short"]);
      expect(again.stdout).toContain(decision.title);
      rmSync(resolve(sandbox.dir, ".docuvia"), { recursive: true });
      await sandbox.runCli(["init", "--platform="]);
      const cards = await sandbox.runGit([
        "ls-tree",
        "-r",
        "--name-only",
        GitConstants.KNOWLEDGE_ROOT,
        "knowledge/_l3/",
      ]);
      expect(cards.stdout.trim().split("\n")).toHaveLength(1);
    },
    REAL_SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] --keep-decisions: also those of a file that is gone, and staged ones that cannot be read",
    async () => {
      const payload = resolve(sandbox.dir, ".git", "decisions.json");
      const decision = {
        title: "Keep the greeting short",
        content: "It is read aloud.",
        nodeType: "decision",
        confidence: 0.9,
      };
      writeFileSync(payload, JSON.stringify({ decisions: [decision] }));
      const source = resolve(sandbox.dir, "src/index.ts");
      const code = readFileSync(source, "utf8");
      writeFileSync(resolve(sandbox.dir, "src/other.ts"), "export {};\n");
      await sandbox.runGit(["add", "src"]);
      await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "seed"]);
      await sandbox.runCli(["analyze"]);
      const file = `--decisions-file=${payload}`;
      const record = (target: string, ...flags: string[]) =>
        sandbox.runCli(["analyze", target, "--agent-authored", ...flags, file]);
      await record("src/index.ts");
      // For another file: a waiting decision is given up when its own file is deleted.
      await record("src/other.ts", "--stage");
      const staged = resolve(sandbox.dir, ".docuvia/pending-l3-decisions.json");
      const waiting = readFileSync(staged, "utf8");

      rmSync(source);
      await sandbox.runGit([
        // The hook would analyze in the background, in the folder that is removed below.
        "-c",
        "core.hooksPath=no-hooks",
        "commit",
        "-qam",
        "gone",
        "--no-verify",
      ]);
      await sandbox.runCli(["analyze", "--force"]);
      chmodSync(staged, 0o000);
      await sandbox.runCli(["uninstall", "--keep-decisions"]);
      chmodSync(staged, 0o600);
      expect(readFileSync(staged, "utf8")).toBe(waiting);

      // Neither a graph built without the file nor the next snapshot may drop it.
      await sandbox.runCli(["init", "--platform="]);
      await sandbox.runCli(["analyze", "--force"]);
      const card = await sandbox.runGit([
        "grep",
        "-l",
        decision.title,
        GitConstants.KNOWLEDGE_ROOT,
        "--",
        "knowledge/_l3/",
      ]);
      expect(card.stdout.trim().split("\n")).toHaveLength(1);

      writeFileSync(source, code);
      await sandbox.runGit(["add", "src"]);
      await sandbox.runGit([
        // The hook would analyze in the background, in the folder that is removed below.
        "-c",
        "core.hooksPath=no-hooks",
        "commit",
        "-qm",
        "back",
        "--no-verify",
      ]);
      rmSync(resolve(sandbox.dir, ".docuvia"), { recursive: true });
      await sandbox.runCli(["init", "--platform="]);
      rmSync(resolve(sandbox.dir, ".docuvia"), { recursive: true });
      await sandbox.runCli(["init", "--platform="]);
      const found = await sandbox.runCli(["query", "greeting short"]);
      expect(found.stdout).toContain(decision.title);
    },
    REAL_SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

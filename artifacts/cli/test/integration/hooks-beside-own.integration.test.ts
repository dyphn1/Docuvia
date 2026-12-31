import fs from "node:fs";
import path from "node:path";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitConstants } from "@workspace/contracts";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../support/sandbox.js";

const SHARING_STEPS = [
  "hooks check tier-b-c-prepush",
  "analyze --escalate-to-lsp --fallback-ast",
  "snapshot",
  "sync-knowledge",
];

/** TDD-SOURCE: #818, #831 and #832. The project had its own hooks before `init`; they are started by
 *  a real commit and a real push. */
describe("Docuvia next to the hooks of the project", () => {
  let sandbox: TestSandbox;
  let calls: string;

  const at = (file: string) => path.join(sandbox.dir, file);
  const hookFile = (name: string) => at(`.git/hooks/${name}`);
  const readHook = (name: string) => fs.readFileSync(hookFile(name), "utf8");
  const writeHook = (name: string, text: string) =>
    fs.writeFileSync(hookFile(name), text, { mode: 0o755 });
  const init = () => sandbox.runDistCli(["init", "--platform="]);
  const ran = () => fs.readFileSync(calls, "utf8").split("\n").filter(Boolean);
  const git = (...args: string[]) =>
    execa("git", args, {
      cwd: sandbox.dir,
      reject: false,
      all: true,
      env: { DOCUVIA_TEST_CALLS: calls.replaceAll("\\", "/") },
    });
  const push = () => git("push", "origin", "HEAD:main");
  const isPushed = async () =>
    (await git("ls-remote", "origin", "main")).stdout !== "";
  const doctor = async (...flags: string[]) => {
    const result = await sandbox.runDistCli(["doctor", ...flags], {
      reject: false,
    });
    return result.stdout + result.stderr;
  };

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({
      initGit: true,
      files: { "a.ts": "export const a = 1;\n", ".git/calls": "" },
    });
    calls = at(".git/calls");
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-qm", "initial"]);
    await sandbox.runGit(["init", "-q", "--bare", ".git/remote"]);
    await sandbox.runGit(["remote", "add", "origin", ".git/remote"]);
    fs.mkdirSync(at("node_modules/.bin"), { recursive: true });
    fs.writeFileSync(
      at("node_modules/.bin/docuvia"),
      `#!/bin/sh\necho "$*" >> "$DOCUVIA_TEST_CALLS"\n`,
      { mode: 0o755 },
    );
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it.each([
    ["exits with 0", "echo own-check\nexit 0\n", 0],
    ["has no exit", "echo own-check\n", 0],
    ["ends with a failed check", "echo own-check\nfalse\n", 1],
    ["exits with 3", "echo own-check\nexit 3\n", 1],
    ["stops at a failed check", "set -e\necho own-check\nfalse\ntrue\n", 1],
    ["is in another folder", "echo own-check\ncd .git\n", 0],
  ])(
    "[state-diff] a pre-push hook that %s decides about the push, and Docuvia shares only after it",
    async (_name, body, exitCode) => {
      writeHook("pre-push", `#!/bin/sh\n${body}`);
      await init();

      const result = await push();

      expect(result.exitCode).toBe(exitCode);
      expect(result.all).toContain("own-check");
      expect(await isPushed()).toBe(exitCode === 0);
      expect(ran()).toEqual(exitCode === 0 ? SHARING_STEPS : []);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each(["exit 0", "exec true", "false"])(
    "[state-diff] a commit updates the graph when the hook of the project says: %s",
    async (body) => {
      writeHook("post-commit", `#!/bin/sh\n${body}\n`);
      await init();
      await git("commit", "-q", "--allow-empty", "-m", "next");
      await vi.waitFor(
        () => expect(ran()).toEqual(["analyze", "analyze --flush-staged-l3"]),
        10_000,
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each(["init", "doctor --fix"])(
    "[state-transition] doctor reports hooks that an earlier version put at the end, and %s repairs them",
    async (repair) => {
      const own = "#!/bin/sh\necho own-check\nexit 0\n";
      const blocks = {
        "post-commit": GitConstants.POST_COMMIT_HOOK_CONTENT,
        "post-merge": GitConstants.POST_MERGE_HOOK_CONTENT,
        "pre-push": GitConstants.APPENDED_PRE_PUSH_HOOK_CONTENT,
      };
      await init();
      for (const [name, block] of Object.entries(blocks))
        writeHook(name, own + block);
      const before = await doctor();
      expect(before).toMatch(/ git_hook[^\n]*FAIL/);
      expect(before).toMatch(/pre_push_hook[^\n]*FAIL/);

      await sandbox.runDistCli(repair.split(" "), { reject: false });
      // One repair at a time is reported; the second run reaches the merge hook.
      await sandbox.runDistCli(repair.split(" "), { reject: false });

      const after = await doctor();
      expect(after).toMatch(/ git_hook[^\n]*PASS/);
      expect(after).toMatch(/pre_push_hook[^\n]*PASS/);
      for (const name of Object.keys(blocks)) {
        expect(readHook(name)).toMatch(/^#!\/bin\/sh\n# Docuvia /);
        expect(readHook(name).split("# Docuvia ")).toHaveLength(2);
      }
      await sandbox.runDistCli(["uninstall", "--keep-db"]);
      for (const name of Object.keys(blocks)) expect(readHook(name)).toBe(own);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] leaves a hook in another language alone, says so, and restores a broken one",
    async () => {
      const own = `#!/usr/bin/env node\nconsole.log("own-check");\n`;
      writeHook("pre-push", own);
      writeHook("post-commit", own);

      const { stdout, stderr } = await init();

      expect(readHook("pre-push")).toBe(own);
      expect(readHook("post-commit")).toBe(own);
      expect(stdout + stderr).toContain("pre-push hook is not a shell script");
      expect(stdout + stderr).not.toContain('"level"');
      expect(await doctor()).toMatch(/ git_hook[^\n]*FAIL/);
      expect((await push()).exitCode).toBe(0);

      writeHook("pre-push", own + GitConstants.APPENDED_PRE_PUSH_HOOK_CONTENT);
      expect((await push()).exitCode).toBe(1);
      expect(await doctor()).toMatch(/pre_push_hook[^\n]*FAIL/);
      await init();
      expect(readHook("pre-push")).toBe(own);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each([
    ["exec", "exec true\n"],
    ["its own EXIT trap", "trap 'echo mine' EXIT\n"],
  ])(
    "[error-handling] doctor fails for a pre-push hook with %s once sharing is on",
    async (_name, body) => {
      writeHook("pre-push", `#!/bin/sh\n${body}`);
      await init();
      expect(await doctor()).toMatch(/pre_push_hook[^\n]*PASS/);
      await sandbox.runDistCli(["hooks", "enable", "tier-b-c-prepush"]);
      expect(await doctor()).toMatch(/pre_push_hook[^\n]*FAIL/);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

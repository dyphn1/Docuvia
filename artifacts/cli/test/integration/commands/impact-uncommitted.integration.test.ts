import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../../support/sandbox.js";

// TDD-SOURCE: issue #523 uncommitted changes affect the answer

const FILES: Record<string, string> = {
  "src/target.ts": "export function run() {\n  return 1;\n}\n",
  "src/caller.ts":
    'import { run } from "./target.js";\nexport function go() {\n  return run();\n}\n',
  "src/far.ts":
    'import { go } from "./caller.js";\nexport function top() {\n  return go();\n}\n',
  "src/worker.ts": "export function work() {\n  return 1;\n}\n",
  "src/launcher.ts":
    'import { Worker } from "node:worker_threads";\nexport function launch() {\n  return new Worker("./worker.ts");\n}\n',
  "src/a#b.ts":
    'import { run } from "./target.js";\nexport function odd() {\n  return run();\n}\n',
  "src/guess.ts": "export function guess(x: any) {\n  return x.lonely();\n}\n",
  "src/lonely.ts": "export function lonely() {\n  return 1;\n}\n",
};

const CALLERS = ["src/a#b.ts", "src/caller.ts"];

interface Impact {
  blastRadius: Array<{ name: string }>;
  dirtyWorktree?: { changedFiles: number; relevantFiles: string[] };
  lowerBoundReasons?: Array<{ code: string; message: string }>;
}

describe("uncommitted changes in impact and status (#523)", () => {
  const sandbox = new TestSandbox();
  const write = async (file: string, content: string) => {
    await mkdir(dirname(resolve(sandbox.dir, file)), { recursive: true });
    await writeFile(resolve(sandbox.dir, file), content, "utf-8");
  };
  const edit = (file: string) => write(file, `${FILES[file]}// edited\n`);

  async function impact(target: string, ...flags: string[]): Promise<Impact> {
    const { stdout } = await sandbox.runCli([
      "impact",
      target,
      "--format=json",
      ...flags,
    ]);
    return JSON.parse(stdout) as Impact;
  }
  const isDirtyReason = (result: Impact) =>
    (result.lowerBoundReasons ?? []).some(
      ({ code }) => code === "dirty-worktree",
    );

  beforeAll(async () => {
    await sandbox.setup({ initGit: true });
    for (const [file, content] of Object.entries(FILES)) {
      await write(file, content);
    }
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "files"]);
    await sandbox.runCli(["init", "--platform="]);
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await sandbox.runGit(["reset", "-q", "--hard"]);
    await rm(resolve(sandbox.dir, "src/new.ts"), { force: true });
    await rm(resolve(sandbox.dir, "go"), { force: true });
    await rm(resolve(sandbox.dir, "many"), { recursive: true, force: true });
  });
  afterAll(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy] a clean tree reports nothing, and Docuvia's own files do not count",
    async () => {
      const result = await impact("src/target.ts");
      expect(result.blastRadius.map(({ name }) => name).sort()).toEqual(
        CALLERS,
      );
      expect(result).not.toHaveProperty("dirtyWorktree");
      expect(isDirtyReason(result)).toBe(false);
      const { stdout } = await sandbox.runCli(["status"]);
      expect(stdout).not.toContain("Uncommitted Files");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each([
    ["the target", "src/target.ts", "src/target.ts"],
    ["a direct dependent", "src/target.ts", "src/caller.ts"],
    ["the file of a dependent symbol", "run", "src/caller.ts"],
    ["a file whose path contains #", "run", "src/a#b.ts"],
    ["the file that starts the symbol's file", "work", "src/launcher.ts"],
  ])(
    "[state-diff] an edit to %s makes the result a lower bound",
    async (_label, target, file) => {
      await edit(file);
      const result = await impact(target);
      expect(result.dirtyWorktree).toEqual({
        changedFiles: 1,
        relevantFiles: [file],
      });
      expect(isDirtyReason(result)).toBe(true);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] staged, deleted and renamed files count",
    async () => {
      await edit("src/caller.ts");
      await sandbox.runGit(["add", "-A", "src"]);
      expect(isDirtyReason(await impact("src/target.ts"))).toBe(true);
      await sandbox.runGit(["reset", "-q", "--hard"]);

      await rm(resolve(sandbox.dir, "src/caller.ts"));
      expect(isDirtyReason(await impact("src/target.ts"))).toBe(true);
      await sandbox.runGit(["reset", "-q", "--hard"]);

      await sandbox.runGit(["mv", "src/caller.ts", "src/new.ts"]);
      const renamed = await impact("src/target.ts");
      expect(renamed.dirtyWorktree?.relevantFiles).toEqual(["src/caller.ts"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] unrelated and untracked files are reported without lowering the result",
    async () => {
      await edit("src/far.ts");
      await write("src/new.ts", 'import { run } from "./target.js";\nrun();\n');
      const result = await impact("src/target.ts");
      expect(result.dirtyWorktree).toEqual({
        changedFiles: 2,
        relevantFiles: [],
      });
      expect(isDirtyReason(result)).toBe(false);
      const { stdout } = await sandbox.runCli(["status"]);
      expect(stdout).toMatch(/Uncommitted Files\s*│\s*2\b/);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] a file named like a dependent, or a guessed dependent, does not count",
    async () => {
      await write("go", "not the caller\n");
      await edit("src/guess.ts");
      expect((await impact("run")).dirtyWorktree?.relevantFiles).toEqual([]);
      const guessed = await impact("lonely");
      expect(guessed.blastRadius).toContainEqual(
        expect.objectContaining({ name: "src/guess.ts" }),
      );
      expect(guessed.dirtyWorktree?.relevantFiles).toEqual([]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] --ignore-uncommitted turns the check off",
    async () => {
      await edit("src/target.ts");
      const result = await impact("src/target.ts", "--ignore-uncommitted");
      expect(result).not.toHaveProperty("dirtyWorktree");
      expect(isDirtyReason(result)).toBe(false);
      const { stdout } = await sandbox.runCli([
        "status",
        "--ignore-uncommitted",
      ]);
      expect(stdout).not.toContain("Uncommitted Files");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] impact still answers when git cannot read its index",
    async () => {
      const index = resolve(sandbox.dir, ".git/index");
      const original = await readFile(index);
      await writeFile(index, "broken");
      try {
        const result = await impact("src/target.ts");
        expect(result.blastRadius.map(({ name }) => name).sort()).toEqual(
          CALLERS,
        );
        expect(result).not.toHaveProperty("dirtyWorktree");
      } finally {
        await writeFile(index, original);
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress] a relevant file is found among many changed files",
    async () => {
      await Promise.all(
        Array.from({ length: 500 }, (_, i) =>
          write(`many/f${i}.ts`, `export const v${i} = ${i};\n`),
        ),
      );
      await edit("src/caller.ts");
      expect((await impact("src/target.ts")).dirtyWorktree).toEqual({
        changedFiles: 501,
        relevantFiles: ["src/caller.ts"],
      });
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

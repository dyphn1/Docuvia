import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
  "src/load.ts": "export function load() {\n  return 1;\n}\n",
  "src/reload.ts": "export function reload() {\n  return 2;\n}\n",
  "src/boot.ts":
    'import { load } from "./load.js";\nexport function boot() {\n  return load();\n}\n',
  "src/lonely.ts": "export function lonely() {\n  return 1;\n}\n",
};

const CALLERS = ["src/a#b.ts", "src/caller.ts"];

interface Impact {
  blastRadius: Array<{ name: string }>;
  dirtyWorktree?: {
    changedFiles: number;
    relevantFiles: string[];
    included?: true;
  };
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
    await rm(resolve(sandbox.dir, "src/呼叫.ts"), { force: true });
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

  const names = (result: Impact) =>
    result.blastRadius.map(({ name }) => name).sort();
  const NEW_CALLER =
    'import { run } from "./target.js";\nexport function fresh() {\n  return run();\n}\n';

  it(
    "[happy] new functions and callers on disk are part of the answer",
    async () => {
      await write("src/new.ts", NEW_CALLER);
      await write(
        "src/far.ts",
        `${FILES["src/far.ts"]}export function later() {\n  return top();\n}\n`,
      );
      const result = await impact("src/target.ts");
      expect(names(result)).toEqual([...CALLERS, "src/new.ts"]);
      expect(result.dirtyWorktree).toEqual({
        changedFiles: 2,
        relevantFiles: [],
        included: true,
      });
      expect(isDirtyReason(result)).toBe(false);
      expect(names(await impact("later"))).toEqual(["src/far.ts"]);
      const { stdout } = await sandbox.runCli(["query", "fresh"]);
      expect(stdout).toContain("src/new.ts");
      expect((await sandbox.runCli(["status"])).stdout).toMatch(
        /Uncommitted Files\s*│\s*2\b/,
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] the answer follows each edit and goes back when it is undone",
    async () => {
      const clean = names(await impact("src/target.ts"));
      await write("src/caller.ts", "export function go() {\n  return 1;\n}\n");
      expect(names(await impact("src/target.ts"))).toEqual(["src/a#b.ts"]);
      await write("src/caller.ts", `${FILES["src/caller.ts"]}// kept\n`);
      expect(names(await impact("src/target.ts"))).toEqual(clean);
      await sandbox.runGit(["mv", "src/caller.ts", "src/new.ts"]);
      expect(names(await impact("src/target.ts"))).toEqual([
        "src/a#b.ts",
        "src/new.ts",
      ]);
      await sandbox.runGit(["reset", "-q", "--hard"]);
      const again = await impact("src/target.ts");
      expect(names(again)).toEqual(clean);
      expect(again).not.toHaveProperty("dirtyWorktree");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] a deleted target still shows the callers it breaks",
    async () => {
      await rm(resolve(sandbox.dir, "src/target.ts"));
      const result = await impact("src/target.ts");
      expect(names(result)).toEqual(CALLERS);
      expect(result.dirtyWorktree?.relevantFiles).toEqual(["src/target.ts"]);
      expect(isDirtyReason(result)).toBe(true);

      // Not the callers of `reload`, which merely contains the name.
      await rm(resolve(sandbox.dir, "src/load.ts"));
      expect(names(await impact("load"))).toEqual(["boot", "src/load.ts"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] unusual names, files written again and files too large are handled",
    async () => {
      await write("src/呼叫.ts", NEW_CALLER);
      await sandbox.runGit(["rm", "-q", "src/caller.ts"]);
      await write("src/caller.ts", FILES["src/caller.ts"]!);
      expect(names(await impact("src/target.ts"))).toEqual([
        ...CALLERS,
        "src/呼叫.ts",
      ]);
      await write("src/呼叫.ts", NEW_CALLER + " ".repeat(600_000));
      expect(names(await impact("src/target.ts"))).toEqual(CALLERS);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] a changed call is not proven while a new file is too large to be read",
    async () => {
      const isProven = async () =>
        JSON.stringify(await impact("load")).includes(
          '"resolutionClass":"proven"',
        );
      await edit("src/boot.ts");
      expect(await isProven()).toBe(true);
      await write("src/new.ts", FILES["src/load.ts"] + " ".repeat(600_000));
      expect(await isProven()).toBe(false);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] the shared graph and its copies stay clean",
    async () => {
      const directory = resolve(sandbox.dir, ".docuvia/worktree");
      const databases = async () =>
        (await readdir(directory)).filter((file) => file.endsWith(".db"));
      await rm(directory, { recursive: true, force: true });
      await write("src/new.ts", NEW_CALLER);
      await impact("src/target.ts");
      const [first] = await databases();
      await impact("run");
      expect(await databases()).toEqual([first]);
      await write("src/new.ts", `${NEW_CALLER}// more\n`);
      await impact("run");
      await write("src/new.ts", `${NEW_CALLER}// even more\n`);
      await impact("run");
      // The newest and the one before it.
      const copies = await databases();
      expect(copies).toHaveLength(2);
      expect(copies).not.toContain(first);
      expect(names(await impact("run", "--ignore-uncommitted"))).not.toContain(
        "fresh",
      );
      const { stdout } = await sandbox.runGit(["status", "--porcelain"]);
      expect(stdout.trim()).toBe("?? src/new.ts");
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

  it.each([
    [500, { relevantFiles: [], included: true }],
    [1100, { relevantFiles: ["src/caller.ts"] }],
  ])(
    "[stress] with %i new files the answer says whether they are included",
    async (count, expected) => {
      await Promise.all(
        Array.from({ length: count }, (_, i) =>
          write(`many/f${i}.ts`, `export const v${i} = ${i};\n`),
        ),
      );
      await edit("src/caller.ts");
      const result = await impact("src/target.ts");
      expect(names(result)).toEqual(CALLERS);
      expect(result.dirtyWorktree).toEqual({
        changedFiles: count + 1,
        ...expected,
      });
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../support/sandbox.js";

// TDD-SOURCE: issue #626 support a superproject with submodules

const GIT = ["-c", "protocol.file.allow=always"];
const AUTH = "libs/core/pkg/auth.go";
const DEEP = "libs/core/vendor/deep/deep.go";

describe("a superproject with submodules (#626)", () => {
  let root: TestSandbox;
  const app = () => resolve(root.dir, "app");
  const git = (directory: string, ...args: string[]) =>
    execa("git", [...GIT, ...args], { cwd: resolve(root.dir, directory) });
  async function write(file: string, content: string) {
    await mkdir(dirname(resolve(root.dir, file)), { recursive: true });
    await writeFile(resolve(root.dir, file), content, "utf-8");
  }
  async function commit(directory: string, message = "change") {
    await git(directory, "add", "-A");
    await git(directory, "commit", "-q", "--no-verify", "-m", message);
  }
  async function repo(directory: string, files: Record<string, string>) {
    await mkdir(resolve(root.dir, directory), { recursive: true });
    await git(directory, "init", "-q", "-b", "main");
    await git(directory, "config", "user.name", "t");
    await git(directory, "config", "user.email", "t@t");
    for (const [file, content] of Object.entries(files)) {
      await write(`${directory}/${file}`, content);
    }
  }
  const cli = (...args: string[]) => root.runCli(args, { cwd: app() });
  async function json<T>(...args: string[]): Promise<T> {
    return JSON.parse((await cli(...args, "--format=json")).stdout) as T;
  }
  const impact = (target: string) =>
    json<{
      blastRadius: Array<{ name: string }>;
      dirtyWorktree?: { relevantFiles: string[] };
      missingSubmodules?: string[];
      lowerBoundReasons?: Array<{ code: string }>;
    } | null>("impact", target);
  const names = async (target: string) =>
    (await impact(target))?.blastRadius.map(({ name }) => name).sort();
  const changed = async (...args: string[]) =>
    (
      await json<{ filesChanged: Array<{ file: string; status: string }> }>(
        "review",
        ...args,
      )
    ).filesChanged.filter(({ file }) => !file.includes(".docuvia/"));

  beforeEach(async () => {
    root = new TestSandbox();
    await root.setup();
    await repo("deep", {
      "deep.go": "package deep\n\nfunc DeepestCall() {}\n",
    });
    await commit("deep");
    await repo("core", {
      "pkg/auth.go":
        "package auth\n\nfunc VerifyTokenStrict(t string) bool {\n\treturn helperOnly(t)\n}\n\nfunc helperOnly(t string) bool {\n\treturn true\n}\n",
    });
    await git("core", "submodule", "-q", "add", "../deep", "vendor/deep");
    await commit("core");
    await repo("app", {
      "cmd/main.go":
        'package main\n\nimport "example.com/core/pkg/auth"\n\nfunc main() {\n\tauth.VerifyTokenStrict("x")\n}\n',
    });
    await git("app", "submodule", "-q", "add", "../core", "libs/core");
    await git("app", "submodule", "-q", "update", "--init", "--recursive");
    for (const directory of ["app/libs/core", "app/libs/core/vendor/deep"]) {
      await git(directory, "config", "user.name", "t");
      await git(directory, "config", "user.email", "t@t");
    }
    await commit("app");
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => root.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy] one graph holds every submodule and links across them",
    async () => {
      await cli("init", "--platform=");
      expect(await names("VerifyTokenStrict")).toEqual(["cmd/main.go", AUTH]);
      expect(await names("DeepestCall")).toEqual([DEEP]);
      const { stdout } = await cli("status");
      expect(stdout).not.toContain("Uncommitted Files");
      expect(stdout).not.toContain("Submodules Not Checked Out");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] edits, commits and pointer updates inside submodules are followed",
    async () => {
      await cli("init", "--platform=");
      await write(`app/${AUTH}`, "package auth\n\nfunc RenamedCheck() {}\n");
      await write("app/libs/core/pkg/extra.go", "package auth\n");
      expect(await changed()).toEqual([
        { file: AUTH, status: "modified" },
        { file: "libs/core/pkg/extra.go", status: "added" },
      ]);
      expect(
        (await impact("VerifyTokenStrict"))?.dirtyWorktree?.relevantFiles,
      ).toEqual([AUTH]);

      await commit("app/libs/core");
      expect(await changed()).toHaveLength(2);
      await commit("app", "update core");
      expect(await changed("HEAD~1", "--head=HEAD")).toEqual([
        { file: AUTH, status: "modified" },
        { file: "libs/core/pkg/extra.go", status: "added" },
      ]);
      await cli("analyze");
      expect(await impact("VerifyTokenStrict")).toBeNull();
      expect(await names("RenamedCheck")).toEqual([AUTH]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] a change two levels down reaches the top",
    async () => {
      await cli("init", "--platform=");
      await write(`app/${DEEP}`, "package deep\n\nfunc DeeperCall() {}\n");
      await commit("app/libs/core/vendor/deep");
      await commit("app/libs/core");
      await commit("app");
      await cli("analyze");
      expect(await names("DeeperCall")).toEqual([DEEP]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] submodules that are not checked out are named, not treated as empty",
    async () => {
      await git("app", "submodule", "-q", "deinit", "-f", "libs/core");
      const init = await cli("init", "--platform=");
      expect(init.stderr).toContain("not checked out: libs/core");
      expect((await cli("status")).stdout).toMatch(
        /Submodules Not Checked Out\s*│\s*libs\/core/,
      );
      const result = await impact("main");
      expect(result?.missingSubmodules).toEqual(["libs/core"]);
      expect(result?.lowerBoundReasons?.map(({ code }) => code)).toContain(
        "missing-submodules",
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] a pointer to a commit that was never fetched stays visible as a change",
    async () => {
      await cli("init", "--platform=");
      await git(
        "app",
        "update-index",
        "--cacheinfo",
        `160000,${"1".repeat(40)},libs/core`,
      );
      await git("app", "commit", "-q", "--no-verify", "-m", "bad pointer");
      expect(await changed("HEAD~1", "--head=HEAD")).toEqual([
        { file: "libs/core", status: "modified" },
      ]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress] a submodule with many files is read completely",
    async () => {
      await rm(resolve(app(), "libs/core/pkg"), { recursive: true });
      await Promise.all(
        Array.from({ length: 400 }, (_, i) =>
          write(
            `app/libs/core/many/f${i}.go`,
            `package many\n\nfunc Many${i}() {}\n`,
          ),
        ),
      );
      await commit("app/libs/core");
      await commit("app");
      await cli("init", "--platform=");
      expect(await names("Many399")).toEqual(["libs/core/many/f399.go"]);
      const { stdout } = await cli("status");
      expect(stdout).toMatch(/Tier B Coverage\s*│\s*0 \/ 402/);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

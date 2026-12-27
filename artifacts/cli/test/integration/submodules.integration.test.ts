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
    ).filesChanged
      .filter(({ file }) => !file.includes(".docuvia/"))
      .sort((a, b) => a.file.localeCompare(b.file));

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

  // TDD-SOURCE: issue #639 a version change inside a submodule was not listed as a decision
  it(
    "[happy] review lists the decisions of a submodule before and after its pointer moves",
    async () => {
      const module = (version: string) =>
        `module example.com/core\n\ngo ${version}\n`;
      const crate = (version: string) =>
        `[package]\nname = "engine"\nversion = "0.1.0"\nedition = "2021"\nrust-version = "${version}"\n`;
      await write("app/libs/core/go.mod", module("1.22"));
      await write("app/libs/core/engine/Cargo.toml", crate("1.70"));
      await commit("app/libs/core");
      await commit("app");
      await git("app", "tag", "before");
      await cli("init", "--platform=");
      const decisions = async (...args: string[]) =>
        (
          await json<{
            brief: {
              decisions: Array<{
                question: string;
                evidence: Array<{ file: string }>;
              }>;
            };
          }>("review", ...args)
        ).brief.decisions.map(
          ({ question, evidence }) => `${evidence[0].file}: ${question}`,
        );
      const expected = [
        "libs/core/engine/Cargo.toml: Require Rust 1.80 or newer for engine, up from 1.70?",
        "libs/core/go.mod: Require Go 1.25 or newer for example.com/core, up from 1.22?",
      ];

      await write("app/libs/core/go.mod", module("1.25"));
      await write("app/libs/core/engine/Cargo.toml", crate("1.80"));
      await commit("app/libs/core");
      expect(await decisions("before")).toEqual(expected);

      await commit("app");
      expect(await decisions("before", "--head", "HEAD")).toEqual(expected);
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
      expect(await names("RenamedCheck")).toEqual([AUTH]);

      // Work goes on in the submodule for several commits before the superproject records it.
      await commit("app/libs/core");
      await write(
        "app/libs/core/pkg/extra.go",
        "package auth\n\nfunc second() {\n\tRenamedCheck()\n}\n",
      );
      await commit("app/libs/core");
      expect(await names("RenamedCheck")).toEqual([AUTH, "second"].sort());
      expect((await impact("RenamedCheck"))?.dirtyWorktree).toEqual({
        changedFiles: 2,
        relevantFiles: [],
        included: true,
      });
      expect(await changed()).toHaveLength(2);
      await commit("app", "update core");
      expect(await changed("HEAD~1", "--head=HEAD")).toEqual([
        { file: AUTH, status: "modified" },
        { file: "libs/core/pkg/extra.go", status: "added" },
      ]);
      await cli("analyze");
      // Renamed in the submodule; the superproject still calls the old name.
      expect(await impact("VerifyTokenStrict")).toMatchObject({
        targetUndefined: true,
        blastRadius: [{ name: "cmd/main.go", edgeSource: "lsp-fallback" }],
      });
      expect(await names("RenamedCheck")).toEqual([AUTH, "second"].sort());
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
    "[invalid-input] a pointer to a commit that was never fetched is not low risk and is retried",
    async () => {
      await cli("init", "--platform=");
      const point = async (commit: string, message: string) => {
        await git(
          "app",
          "update-index",
          "--cacheinfo",
          `160000,${commit},libs/core`,
        );
        await git("app", "commit", "-q", "--no-verify", "-m", message);
      };
      await point("1".repeat(40), "bad pointer");
      const review = await json<{ riskLevel: string; analysis: string }>(
        "review",
        "HEAD~1",
        "--head=HEAD",
      );
      expect(review.riskLevel).toBe("UNKNOWN");
      expect(review.analysis).toContain("could not be read: libs/core");
      const failed = await root.runCli(["analyze"], {
        cwd: app(),
        reject: false,
      });
      expect(failed.exitCode).toBe(1);
      expect(failed.stderr).toContain("git submodule update");

      await write(`app/${AUTH}`, "package auth\n\nfunc FixedCheck() {}\n");
      await commit("app/libs/core");
      const { stdout } = await git("app/libs/core", "rev-parse", "HEAD");
      await point(stdout, "good pointer");
      await cli("analyze");
      expect(await names("FixedCheck")).toEqual([AUTH]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] moving, removing and adding a submodule updates its files in the graph",
    async () => {
      await cli("init", "--platform=");
      await git("app", "mv", "libs/core", "libs/moved");
      await commit("app", "move");
      await cli("analyze");
      const moved = AUTH.replace("core", "moved");
      expect(await names("helperOnly")).toEqual(["VerifyTokenStrict", moved]);

      // Removed from the index while its files are still there.
      await git("app", "rm", "-q", "--cached", "libs/moved");
      await git("app", "rm", "-q", "--cached", ".gitmodules");
      expect(await names("helperOnly")).toEqual(["VerifyTokenStrict", moved]);
      await git("app", "reset", "-q", "--hard");

      await git("app", "rm", "-q", "-f", "libs/moved");
      await commit("app", "remove");
      await cli("analyze");
      expect(await impact("helperOnly")).toBeNull();

      await repo("extra", { "x.go": "package x\n\nfunc ExtraCall() {}\n" });
      await commit("extra");
      await git("app", "submodule", "-q", "add", "../extra", "libs/extra");
      await commit("app", "add");
      expect(await changed("HEAD~1", "--head=HEAD")).toEqual([
        { file: ".gitmodules", status: expect.any(String) },
        { file: "libs/extra/x.go", status: "added" },
      ]);
      await cli("analyze");
      expect(await names("ExtraCall")).toEqual(["libs/extra/x.go"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] neither an ignore setting nor a hook's git variables hide a change",
    async () => {
      await cli("init", "--platform=");
      await git("app", "config", "submodule.libs/core.ignore", "all");
      await write(`app/${AUTH}`, "package auth\n\nfunc HookCheck() {}\n");
      expect(await changed()).toEqual([{ file: AUTH, status: "modified" }]);
      await commit("app/libs/core");
      await git("app", "add", "-f", "libs/core");
      await git("app", "commit", "-q", "--no-verify", "-m", "pointer");
      await root.runCli(["analyze"], {
        cwd: app(),
        env: { GIT_DIR: ".git", GIT_INDEX_FILE: ".git/index", GIT_PREFIX: "" },
      });
      expect(await names("HookCheck")).toEqual([AUTH]);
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

import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../support/sandbox.js";

// TDD-SOURCE: an independent check of 1.38.3 against its list of features

const FILES: Record<string, string> = {
  "A.cs": "class A { public static void Go() {} }\n",
  "B.cs": "class B : A { void Run() { A.Go(); } }\n",
  "B.java": "class B extends A { }\n",
  "b.rb": "class B < A\nend\n",
  "lib.rs":
    "pub fn hello() {}\npub fn one() { hello(); }\npub fn two() { hello(); }\npub fn three() { hello(); }\n",
};

describe("what a check of the feature list found in 1.38.3", () => {
  const sandbox = new TestSandbox();
  const at = (file: string) => resolve(sandbox.dir, file);
  const run = async (...args: string[]) => {
    const { exitCode, stdout, stderr } = await sandbox
      .runCli(args)
      .catch((error: Awaited<ReturnType<typeof sandbox.runCli>>) => error);
    return { exitCode, text: `${stdout}\n${stderr}`, stdout };
  };

  beforeEach(async () => {
    await sandbox.setup({ initGit: true, files: FILES });
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "files"]);
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[invalid-input] init on an existing graph does not advise deleting the decisions with it",
    async () => {
      await run("init", "--platform=");
      const { text } = await run("init", "--platform=");
      expect(text).toContain("docuvia analyze --force");
      expect(text).not.toContain("delete .docuvia");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issue #784 only the first init said so
  it(
    "[state-diff] init on an existing graph counts the source files that are not committed",
    async () => {
      expect((await run("init", "--platform=")).text).not.toContain(
        "uncommitted",
      );
      await writeFile(at("lib.rs"), "pub fn hello() { }\n");
      await writeFile(at("notes.txt"), "no source file\n");
      const { text, exitCode } = await run("init", "--platform=");
      expect(text).toContain("1 source file has uncommitted changes");
      expect(exitCode).toBe(0);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] an empty graph is neither shared nor taken for an up-to-date one",
    async () => {
      expect((await run("snapshot")).text).toContain("Nothing was saved");
      await run("hydrate");
      await run("analyze");
      expect((await run("query", "hello")).text).toContain("lib.rs");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] uninstall keeps files in .docuvia that Docuvia did not create",
    async () => {
      await run("init", "--platform=");
      await writeFile(at(".docuvia/notes.txt"), "mine\n");
      expect((await run("uninstall")).text).toContain("notes.txt");
      expect(existsSync(at(".docuvia/notes.txt"))).toBe(true);
      expect(existsSync(at(".docuvia/local.db"))).toBe(false);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] a base class is looked for in the same language only",
    async () => {
      await run("init", "--platform=");
      const { stdout } = await run("impact", "A.cs", "--format=json");
      const { blastRadius } = JSON.parse(stdout) as {
        blastRadius: Array<{ name: string }>;
      };
      expect(blastRadius.map(({ name }) => name)).toEqual(["B.cs"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] query --limit limits the callers and says how many are left out",
    async () => {
      await run("init", "--platform=");
      const callers = (text: string) => text.match(/<caller name=/g)?.length;
      const prompt = ["query", "hello", "--format=prompt"];
      expect(callers((await run(...prompt)).stdout)).toBe(3);
      const limited = (await run(...prompt, "--limit=1")).stdout;
      expect(callers(limited)).toBe(1);
      expect(limited).toContain('<incoming omitted="2">');
      expect((await run("query", "hello", "--limit=2")).text).toContain(
        "1 more left out",
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.skipIf(process.platform === "win32")(
    "[error-handling] doctor reports a hook that Git ignores, and --fix repairs it",
    async () => {
      await run("init", "--platform=");
      const bin = at("node_modules/.bin/docuvia");
      await mkdir(resolve(bin, ".."), { recursive: true });
      await writeFile(bin, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      const hook = at(".git/hooks/post-commit");
      const doctor = ["doctor", "--skip-llm", "--skip-lsp"];
      await chmod(hook, 0o644);
      expect((await run(...doctor)).text).toContain("Git ignores the hook");
      await run(...doctor, "--fix");
      expect((await stat(hook)).mode & 0o111).toBe(0o111);
      expect((await run(...doctor)).text).not.toContain("Git ignores the hook");
    },
    SUBPROCESS_TEST_TIMEOUT_MS * 2,
  );

  it(
    "[happy] doctor explains an empty project and does not send the user back to init",
    async () => {
      await sandbox.runGit(["rm", "-q", ...Object.keys(FILES)]);
      await writeFile(at("README.md"), "text\n");
      await sandbox.runGit(["add", "-A"]);
      await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "text"]);
      await run("init", "--platform=");
      const { text } = await run("doctor", "--skip-llm", "--skip-lsp");
      expect(text).toMatch(/no\s+source file|found no source/);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress] 200 callers are limited, and 200 classes of another language are not linked",
    async () => {
      const numbers = Array.from({ length: 200 }, (_, at) => at);
      await writeFile(
        at("many.rs"),
        `pub fn target() {}\n${numbers.map((n) => `pub fn c${n}() { target(); }`).join("\n")}\n`,
      );
      await writeFile(
        at("Many.java"),
        `${numbers.map((n) => `class C${n} extends A { }`).join("\n")}\n`,
      );
      await sandbox.runGit(["add", "-A"]);
      await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "many"]);
      await run("init", "--platform=");
      const query = ["query", "target", "--format=prompt", "--limit=5"];
      expect((await run(...query)).stdout).toContain(
        '<incoming omitted="195">',
      );
      const { stdout } = await run("impact", "A.cs", "--format=json");
      expect(stdout).not.toContain("Many.java");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] a base class is not guessed when the code says that it is another one",
    async () => {
      const files = {
        "core/Base.cs": "namespace Core { public class Base { } }",
        "sub/Helper.cs": "class Helper { public void Base() { } }",
        "sub/Child.cs": "using Core;\nclass Child : Base { }",
        "one/Part.cs": "partial class Part { void One() { } }",
        "two/Part.cs": "partial class Part : Part { }",
        "lib/outside.ts": "export class Outside {}",
        "app/child.ts":
          'import { Outside } from "a-package";\nexport class Child extends Outside {}',
        "src/pkg/inside.py": "class Inside: pass",
        "src/pkg/__init__.py": "",
        "app/child.py":
          "from pkg.inside import Inside\nclass Child(Inside): pass",
        "php/PBase.php": "<?php\nnamespace Foo;\nclass PBase {}",
        "app/PChild.php":
          "<?php\nuse Foo\\PBase;\nclass PChild extends PBase {}",
      };
      for (const [file, text] of Object.entries(files)) {
        await mkdir(resolve(at(file), ".."), { recursive: true });
        await writeFile(at(file), `${text}\n`);
      }
      await sandbox.runGit(["add", "-A"]);
      await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "bases"]);
      await run("init", "--platform=");
      const dependents = async (file: string) => {
        const { stdout } = await run("impact", file, "--format=json");
        const { blastRadius } = JSON.parse(stdout) as {
          blastRadius?: Array<{ name: string }>;
        };
        return (blastRadius ?? []).map(({ name }) => name);
      };
      expect(await dependents("sub/Helper.cs")).toEqual([]);
      expect(await dependents("one/Part.cs")).toEqual([]);
      expect(await dependents("lib/outside.ts")).toEqual([]);
      expect(await dependents("core/Base.cs")).toEqual(["sub/Child.cs"]);
      expect(await dependents("src/pkg/inside.py")).toEqual(["app/child.py"]);
      expect(await dependents("php/PBase.php")).toEqual(["app/PChild.php"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] a project without source files is up to date until some are added",
    async () => {
      await sandbox.runGit(["rm", "-q", ...Object.keys(FILES)]);
      await writeFile(at("README.md"), "text\n");
      const commit = async () => {
        await sandbox.runGit(["add", "-A"]);
        await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "step"]);
      };
      await commit();
      await run("init", "--platform=");
      expect((await run("analyze")).text).toContain("Already up to date");
      await writeFile(at("new.go"), "package m\nfunc Fresh() {}\n");
      await commit();
      await run("analyze");
      expect((await run("query", "Fresh")).text).toContain("new.go");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[happy] the reminder after a commit follows DOCUVIA_TIER_B_COMMIT_CAP",
    async () => {
      await run("init", "--platform=");
      await writeFile(at("lib.rs"), "pub fn changed() {}\n");
      await sandbox.runGit(["commit", "-qam", "change", "--no-verify"]);
      const env = { DOCUVIA_TIER_B_COMMIT_CAP: "1" };
      await sandbox.runCli(["analyze"], { env });
      await sandbox.runCli(["analyze"], { env });
      expect(await readFile(at(".docuvia/logs/analyze.log"), "utf8")).toContain(
        "tier_b_cap_nudge",
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../support/sandbox.js";

// TDD-SOURCE: Go and Rust callers in other files are confirmed through packages and modules

const FILES: Record<string, string> = {
  "svc/go.mod": "module example.com/svc\n\ngo 1.22\n",
  "svc/auth/auth.go":
    "package auth\n\nfunc Verify() {}\n\nfunc helper() {}\n\ntype T struct{}\n\nfunc (t T) Close() {}\n\nfunc closes(t T) {\n\tt.Close()\n}\n",
  "svc/auth/same.go": "package auth\n\nfunc samePackage() {\n\thelper()\n}\n",
  "svc/other/auth/auth.go": "package auth\n\nfunc Verify() {}\n",
  "svc/cmd/main.go":
    'package main\n\nimport (\n\t"fmt"\n\tau "example.com/svc/auth"\n)\n\nfunc main() {\n\tau.Verify()\n\tfmt.Println()\n}\n',
  "svc/cmd/closer.go":
    "package main\n\nfunc closeIt(x interface{ Close() }) {\n\tx.Close()\n}\n",
  "lib/go.mod": "module example.com/lib/v2\n",
  "lib/lib.go": "package lib\n\nfunc Versioned() {}\n",
  "svc/cmd/v2.go":
    'package main\n\nimport "example.com/lib/v2"\n\nfunc useV2() {\n\tlib.Versioned()\n}\n',
  "svc/auth/closes.go": "package auth\n\nfunc other() {}\n",
  "engine/Cargo.toml": '[package]\nname = "my-engine"\nversion = "0.1.0"\n',
  "engine/src/lib.rs":
    "pub mod grammar;\npub mod util;\nuse crate::util::imported;\npub fn run() { grammar::paths::vis_path(); imported(); }\n",
  "engine/src/util.rs":
    "pub struct Maker;\nimpl Maker { pub fn build() {} }\npub fn imported() {}\npub fn new() { let v = Vec::new(); }\n",
  "engine/src/grammar/mod.rs":
    "pub mod paths;\nuse super::util::Maker;\npub fn top() { paths::vis_path(); Maker::build(); }\n",
  "engine/src/grammar/paths.rs": "pub fn vis_path() {}\n",
  "tool/Cargo.toml": '[package]\nname = "tool"\nversion = "0.1.0"\n',
  "tool/src/main.rs": "fn main() { my_engine::grammar::paths::vis_path(); }\n",
};

describe("Go and Rust callers in other files", () => {
  const sandbox = new TestSandbox();
  async function impact(target: string) {
    const { stdout } = await sandbox.runCli([
      "impact",
      target,
      "--format=json",
    ]);
    return JSON.parse(stdout) as {
      blastRadius: Array<{ name: string }>;
      targetUndefined?: true;
      matchedName?: string;
      riskLevel: string;
    };
  }
  async function callers(target: string) {
    const { stdout } = await sandbox.runCli([
      "impact",
      target,
      "--format=json",
    ]);
    const { blastRadius } = JSON.parse(stdout) as {
      blastRadius: Array<{ name: string; edgeSource?: string }>;
    };
    const names = (confirmed: boolean) =>
      blastRadius
        .filter(({ edgeSource }) => (edgeSource === undefined) === confirmed)
        .map(({ name }) => name)
        .sort();
    return { confirmed: names(true), possible: names(false) };
  }

  beforeEach(async () => {
    await sandbox.setup({ initGit: true, files: FILES });
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "files"]);
    await sandbox.runCli(["init", "--platform="]);
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy] imports, packages and module paths confirm the caller",
    async () => {
      const goFile = await callers("svc/auth/auth.go");
      expect(goFile.confirmed).toContain("svc/cmd/main.go");
      expect((await callers("svc/other/auth/auth.go")).confirmed).toEqual([]);
      expect(await callers("vis_path")).toEqual({
        confirmed: ["engine/src/grammar/paths.rs", "main", "run", "top"],
        possible: [],
      });
      expect((await callers("Versioned")).confirmed).toContain("useV2");
      expect((await callers("build")).confirmed).toContain("top");
      expect((await callers("imported")).confirmed).toContain("run");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] updating one file keeps its calls into files that did not change",
    async () => {
      const targets = ["helper", "vis_path", "build", "svc/auth/auth.go"];
      const before = await Promise.all(targets.map(callers));
      expect(before[0]?.confirmed).toContain("samePackage");
      for (const file of [
        "svc/auth/same.go",
        "svc/cmd/main.go",
        "engine/src/grammar/mod.rs",
      ]) {
        await appendFile(resolve(sandbox.dir, file), "// edited\n");
      }
      await sandbox.runGit(["commit", "-qam", "edit", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      expect(await Promise.all(targets.map(callers))).toEqual(before);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] other same-named callers stay listed as possible next to a confirmed one",
    async () => {
      const { confirmed, possible } = await callers("Close");
      expect(confirmed).toContain("closes");
      expect(possible).toEqual(["svc/cmd/closer.go"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] a standard library type is not taken for a function of the same file",
    async () => {
      expect((await callers("engine/src/util.rs")).confirmed).not.toContain(
        "new",
      );
      expect((await callers("new")).confirmed).toEqual(["engine/src/util.rs"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] without a readable manifest nothing is confirmed by guessing",
    async () => {
      await writeFile(resolve(sandbox.dir, "svc/go.mod"), "not a manifest\n");
      await rm(resolve(sandbox.dir, "engine/Cargo.toml"));
      await sandbox.runCli(["analyze", "--force"]);
      const { confirmed } = await callers("svc/auth/auth.go");
      expect(confirmed).not.toContain("svc/cmd/main.go");
      const paths = await callers("vis_path");
      expect(paths.confirmed).not.toContain("main");
      expect(paths.possible).toContain("tool/src/main.rs");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress] 300 callers in other packages are all confirmed",
    async () => {
      await mkdir(resolve(sandbox.dir, "svc/many"));
      await Promise.all(
        Array.from({ length: 300 }, (_, i) =>
          writeFile(
            resolve(sandbox.dir, `svc/many/f${i}.go`),
            `package many\n\nimport "example.com/svc/other/auth"\n\nfunc Many${i}() {\n\tauth.Verify()\n}\n`,
          ),
        ),
      );
      await sandbox.runGit(["add", "-A"]);
      await sandbox.runGit(["commit", "-qm", "many", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      const { confirmed } = await callers("svc/other/auth/auth.go");
      expect(confirmed.filter((n) => n.startsWith("svc/many/"))).toHaveLength(
        300,
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] after a rename, the files that still use the old name are listed",
    async () => {
      const file = resolve(sandbox.dir, "svc/auth/auth.go");
      await writeFile(
        file,
        "package auth\n\nfunc Check() {}\n\nfunc helper() {}\n\nfunc BenchmarkVerify() {}\n\ntype T struct{}\n\nfunc (t T) Close() {}\n",
      );
      await rm(resolve(sandbox.dir, "svc/other"), { recursive: true });
      await rm(resolve(sandbox.dir, ".git/hooks/post-commit"), { force: true });
      await sandbox.runGit(["commit", "-qam", "rename", "--no-verify"]);
      // As when Docuvia is not installed globally: the commit does not update the graph.
      const before = await sandbox.runCli(["impact", "Check", "--format=json"]);
      const human = await sandbox.runCli(["impact", "Check"]);
      expect(human.stderr).toContain("⚠ The graph is older than HEAD");
      expect(before.stdout.trim()).toBe("null");
      expect(before.stderr).toContain("older than HEAD");
      await sandbox.runCli(["analyze"]);
      const old = await impact("Verify");
      expect(old).toMatchObject({
        targetUndefined: true,
        riskLevel: "UNKNOWN",
      });
      expect(old.blastRadius.map(({ name }) => name)).toEqual([
        "svc/cmd/main.go",
      ]);
      expect(JSON.stringify(old)).not.toContain("BenchmarkVerify");
      // Defined as a member, so it is not a name that nothing defines.
      const member = await impact("x.Close");
      expect(member === null || !member.targetUndefined).toBe(true);
      expect((await impact("enchmarkVer")).matchedName).toBe("BenchmarkVerify");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] review does not call a Rust or Go change low risk without knowing its callers",
    async () => {
      const review = async (file: string) => {
        await appendFile(resolve(sandbox.dir, file), "\n");
        const { stdout } = await sandbox.runCli(["review", "--format=json"]);
        await sandbox.runGit(["checkout", "-q", "--", file]);
        return JSON.parse(stdout) as { riskLevel: string; analysis: string };
      };
      const unknown = await review("svc/cmd/closer.go");
      expect(unknown.riskLevel).toBe("UNKNOWN");
      expect(unknown.analysis).toContain("does not mean there are none");
      expect((await review("svc/go.mod")).riskLevel).toBe("LOW");
      await sandbox.runGit(["mv", "svc/cmd/closer.go", "svc/cmd/closer.txt"]);
      const { stdout } = await sandbox.runCli(["review", "--format=json"]);
      expect(JSON.parse(stdout).riskLevel).toBe("UNKNOWN");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] an update finds callers that did not change after a move or rename (#710)",
    async () => {
      const read = (file: string) => FILES[file];
      const move = async (from: string, to: string, name: string) => {
        await sandbox.runGit(["mv", from, to]);
        await sandbox.runGit(["commit", "-q", "--no-verify", "-m", name]);
        await sandbox.runCli(["analyze"]);
      };

      // The file of a Go package is renamed; its callers name the package only.
      await move("svc/auth/auth.go", "svc/auth/verify.go", "rename");
      expect((await callers("svc/auth/verify.go")).confirmed).toEqual([
        "svc/auth/same.go",
        "svc/cmd/main.go",
      ]);

      // One function moves to another file of the package, and both files change.
      const [head, ...rest] =
        read("svc/auth/auth.go").split("func helper() {}\n");
      await writeFile(resolve(sandbox.dir, "svc/auth/verify.go"), head + rest);
      await writeFile(
        resolve(sandbox.dir, "svc/auth/closes.go"),
        `${read("svc/auth/closes.go")}\nfunc helper() {}\n`,
      );
      await sandbox.runGit(["commit", "-qam", "move", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      expect((await callers("svc/auth/closes.go")).confirmed).toEqual([
        "svc/auth/same.go",
      ]);
      expect((await callers("svc/auth/verify.go")).confirmed).toEqual([
        "svc/cmd/main.go",
      ]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS * 2,
  );

  it(
    "[happy] a method call leads to the method of the variable's type (#713, #718)",
    async () => {
      const files = {
        "svc/auth/tree.go":
          "package auth\n\ntype Leaf struct{}\n\nfunc (l *Leaf) Drop() {}\n",
        "svc/auth/user.go":
          "package auth\n\ntype Box struct{ leaf *Leaf }\n\nfunc (b *Box) Drop() {\n\tb.leaf.Drop()\n}\n",
        "svc/cmd/shadow.go":
          'package main\n\nimport "example.com/svc/auth"\n\ntype local struct{}\n\nfunc (l local) Verify() {}\n\nfunc shadow() {\n\tauth := local{}\n\tauth.Verify()\n}\n\nfunc typed(l *auth.Leaf) {\n\tl.Drop()\n}\n',
        "engine/src/walk.rs":
          "use crate::build::Builder;\npub struct Walk;\nimpl Walk {\n    pub fn add(&self) {\n        let b = Builder::new();\n        b.add();\n    }\n}\n",
        "engine/src/build.rs":
          "pub struct Builder;\nimpl Builder {\n    pub fn new() -> Self { Builder }\n    pub fn add(&self) {}\n}\n",
      };
      for (const [file, text] of Object.entries(files)) {
        await writeFile(resolve(sandbox.dir, file), text);
      }
      await sandbox.runGit(["add", "-A"]);
      await sandbox.runGit(["commit", "-qm", "types", "--no-verify"]);
      await sandbox.runCli(["analyze"]);

      const byFile = async (target: string) =>
        (await callers(target)).confirmed;
      expect(await byFile("svc/auth/tree.go")).toEqual([
        "svc/auth/user.go",
        "svc/cmd/shadow.go",
      ]);
      expect(await byFile("svc/auth/auth.go")).not.toContain(
        "svc/cmd/shadow.go",
      );
      expect(await byFile("engine/src/build.rs")).toEqual([
        "engine/src/walk.rs",
      ]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] an update finds calls of a new function and of names that a module passes on (#710, #715, #724)",
    async () => {
      const commit = async (files: Record<string, string>) => {
        for (const [file, text] of Object.entries(files)) {
          await writeFile(resolve(sandbox.dir, file), text);
        }
        await sandbox.runGit(["add", "-A"]);
        await sandbox.runGit(["commit", "-qm", "step", "--no-verify"]);
        await sandbox.runCli(["analyze"]);
      };
      const confirmed = async (file: string) => (await callers(file)).confirmed;
      const lib = (passedOn: string) =>
        `mod a;\nmod b;\nmod user;\n${passedOn}\npub fn own() { f(); }\n`;

      await commit({
        "svc/auth/early.go": "package auth\n\nfunc early() {\n\tLater()\n}\n",
        "engine/src/a.rs": "pub fn f() {}\npub struct Kind;\n",
        "engine/src/b.rs": "pub fn f() {}\n",
        "engine/src/user.rs":
          "use crate::a::Kind;\npub fn u() { crate::f(); Other::Kind(1); }\n",
        "engine/src/lib.rs": lib("pub use a::f;"),
      });
      expect(await confirmed("engine/src/a.rs")).toEqual([
        "engine/src/lib.rs",
        "engine/src/user.rs",
      ]);
      expect(await confirmed("Kind")).toEqual([
        "engine/src/a.rs",
        "engine/src/user.rs",
      ]);

      // Neither the caller in Go nor user.rs changes from here on.
      await commit({
        "svc/auth/later.go": "package auth\n\nfunc Later() {}\n",
        "engine/src/lib.rs": lib("pub use b::f;"),
      });
      expect(await confirmed("svc/auth/later.go")).toEqual([
        "svc/auth/early.go",
      ]);
      expect(await confirmed("engine/src/b.rs")).toEqual([
        "engine/src/lib.rs",
        "engine/src/user.rs",
      ]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS * 2,
  );

  it(
    "[state-diff] TypeScript aliases and chains of Python modules lead to the new place after an update",
    async () => {
      const commit = async (files: Record<string, string>) => {
        for (const [file, text] of Object.entries(files)) {
          await mkdir(resolve(sandbox.dir, file, ".."), { recursive: true });
          await writeFile(resolve(sandbox.dir, file), text);
        }
        await sandbox.runGit(["add", "-A"]);
        await sandbox.runGit(["commit", "-qm", "step", "--no-verify"]);
        await sandbox.runCli(["analyze"]);
      };
      const users = async (file: string) =>
        (await callers(file)).confirmed.filter((name) => /use|main/.test(name));

      await commit({
        "ts/a.ts": "export function hit() {}\n",
        "ts/b.ts": "export function hit() {}\n",
        "ts/bar.ts": 'export { hit as alias } from "./a";\n',
        "ts/use.ts":
          'import { alias } from "./bar";\nexport function use() { alias(); }\n',
        "pkg/a.py": "def ping():\n    pass\n",
        "pkg/b.py": "def ping():\n    pass\n",
        "pkg/mid.py": "from .a import ping\n",
        "pkg/__init__.py": "from .mid import ping\n",
        "main.py": "from pkg import ping\n\ndef run():\n    ping()\n",
      });
      const inA = [["ts/use.ts"], ["main.py"], [], []];
      const inB = [[], [], ["ts/use.ts"], ["main.py"]];
      const now = async () => [
        await users("ts/a.ts"),
        await users("pkg/a.py"),
        await users("ts/b.ts"),
        await users("pkg/b.py"),
      ];
      expect(await now()).toEqual(inA);
      for (const [place, expected] of [
        ["b", inB],
        ["a", inA],
      ] as const) {
        await commit({
          "ts/bar.ts": `export { hit as alias } from "./${place}";\n`,
          "pkg/mid.py": `from .${place} import ping\n`,
        });
        expect(await now()).toEqual(expected);
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS * 2,
  );

  it(
    "[error-handling] after an update that stopped halfway, the next one finds the callers again",
    async () => {
      const db = new Database(resolve(sandbox.dir, ".docuvia/local.db"));
      // As when the process ends after the first files are written: their links are gone.
      db.prepare("DELETE FROM node_links WHERE link_type = 'calls'").run();
      db.prepare(
        "INSERT OR REPLACE INTO docuvia_meta (key, value) VALUES ('updateStarted', 'true')",
      ).run();
      db.close();
      await appendFile(resolve(sandbox.dir, "svc/auth/auth.go"), "\n");
      await sandbox.runGit(["commit", "-qam", "touch", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      expect((await callers("svc/auth/auth.go")).confirmed).toEqual([
        "svc/auth/same.go",
        "svc/cmd/main.go",
      ]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

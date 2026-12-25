import { rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../../support/sandbox.js";

// TDD-SOURCE: issue #618 analyze --force does nothing while HEAD is unchanged

const CALLER = (name: string) =>
  `import { run } from "./target.js";\nexport function ${name}() {\n  return run();\n}\n`;
const FILES: Record<string, string> = {
  "src/target.ts": "export function run() {\n  return 1;\n}\n",
  "src/caller.ts": CALLER("go"),
};
const DECISION = {
  decisions: [
    {
      title: "Run returns one",
      content: "Callers rely on the constant.",
      nodeType: "decision",
      confidence: 0.9,
    },
  ],
};

describe("analyze --force (#618)", () => {
  let sandbox: TestSandbox;
  const dbPath = () => resolve(sandbox.dir, ".docuvia/local.db");

  async function dependents(): Promise<string[]> {
    const { stdout } = await sandbox.runCli([
      "impact",
      "src/target.ts",
      "--format=json",
    ]);
    const { blastRadius } = JSON.parse(stdout) as {
      blastRadius: Array<{ name: string }>;
    };
    return blastRadius.map(({ name }) => name).sort();
  }

  /** Leaves the graph incomplete while its recorded commit still equals HEAD. */
  function dropFromGraph(file: string) {
    const db = new Database(dbPath());
    try {
      db.prepare("DELETE FROM l2_nodes WHERE node_key LIKE ?").run(`${file}%`);
    } finally {
      db.close();
    }
  }

  async function start(files: Record<string, string>) {
    await sandbox.setup({ initGit: true, files });
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "files"]);
    await sandbox.runCli(["init", "--platform="]);
  }

  beforeEach(() => {
    sandbox = new TestSandbox();
  });
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy] rebuilds an incomplete graph at the same commit and keeps its decisions",
    async () => {
      await start(FILES);
      await sandbox.runCli(["analyze", "src/target.ts", "--agent-authored"], {
        input: JSON.stringify(DECISION),
      });
      dropFromGraph("src/caller.ts");

      await sandbox.runCli(["analyze"]);
      expect(await dependents()).toEqual([]);

      await sandbox.runCli(["analyze", "--force"]);
      expect(await dependents()).toEqual(["src/caller.ts"]);
      const db = sandbox.getDb();
      try {
        expect(
          db
            .prepare(
              "SELECT n.node_key AS file, d.title FROM l3_nodes d JOIN l2_nodes n ON n.id = d.l2_node_id",
            )
            .all(),
        ).toEqual([{ file: "src/target.ts", title: "Run returns one" }]);
      } finally {
        db.close();
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] Docuvia's own files are not reported as uncommitted changes",
    async () => {
      await start(FILES);
      const clean = await sandbox.runCli(["analyze"]);
      expect(clean.stderr).toContain("Already up to date.");
      expect(clean.stderr).not.toContain("uncommitted");
      await writeFile(resolve(sandbox.dir, "src/new.ts"), "export {};\n");
      const dirty = await sandbox.runCli(["analyze"]);
      expect(dirty.stderr).toContain("uncommitted");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] drops a file that a new commit removed",
    async () => {
      await start(FILES);
      await rm(resolve(sandbox.dir, "src/caller.ts"));
      await sandbox.runGit(["commit", "-qam", "remove", "--no-verify"]);
      await sandbox.runCli(["analyze", "--force"]);
      expect(await dependents()).toEqual([]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] fills an empty graph and drops a deleted file that has no file record",
    async () => {
      await start(FILES);
      dropFromGraph("src/");
      const db = new Database(dbPath());
      db.prepare(
        "INSERT INTO l2_nodes (project_id, name, path_patterns, node_key) SELECT id, 'gone.ts', '[\"gone.ts\"]', 'gone.ts' FROM projects",
      ).run();
      db.close();
      await sandbox.runCli(["analyze", "--force"]);
      expect(await dependents()).toEqual(["src/caller.ts"]);
      const after = sandbox.getDb();
      const names = after
        .prepare("SELECT name FROM l2_nodes WHERE name LIKE '%.ts' ORDER BY 1")
        .pluck()
        .all();
      after.close();
      expect(names).toEqual(["src/caller.ts", "src/target.ts"]);

      dropFromGraph("src/");
      await sandbox.runCli(["analyze", "--force"]);
      expect(await dependents()).toEqual(["src/caller.ts"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] a file that does not parse does not stop the rebuild",
    async () => {
      await start({ ...FILES, "src/broken.ts": "export function (((\n" });
      dropFromGraph("src/caller.ts");
      await sandbox.runCli(["analyze", "--force"]);
      expect(await dependents()).toEqual(["src/caller.ts"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] a damaged database is an error, not a silent success",
    async () => {
      await start(FILES);
      for (const suffix of ["-wal", "-shm"]) {
        await rm(dbPath() + suffix, { force: true });
      }
      await writeFile(dbPath(), "not a database");
      const { exitCode } = await sandbox.runCli(["analyze", "--force"], {
        reject: false,
      });
      expect(exitCode).toBe(1);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress] rebuilds every one of many files",
    async () => {
      const many = Array.from({ length: 150 }, (_, i) => `src/u${i}.ts`).sort();
      await start({
        "src/target.ts": FILES["src/target.ts"]!,
        ...Object.fromEntries(many.map((file, i) => [file, CALLER(`f${i}`)])),
      });
      dropFromGraph("src/u");
      await sandbox.runCli(["analyze", "--force"]);
      expect(await dependents()).toEqual(many);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

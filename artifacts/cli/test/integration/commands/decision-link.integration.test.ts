import { appendFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../../support/sandbox.js";

// TDD-SOURCE: issue #620 editing a file detaches the decisions recorded about it

const FILES = {
  "src/target.ts": "export function run() {\n  return 1;\n}\n",
  "src/caller.ts":
    'import { run } from "./target.js";\nexport function go() {\n  return run();\n}\n',
};
const decision = (title: string) => ({
  title,
  content: `${title}.`,
  nodeType: "decision",
  confidence: 0.9,
});

describe("a decision stays linked to its file (#620)", () => {
  let sandbox: TestSandbox;

  function sql<T>(run: (db: Database.Database) => T): T {
    const db = new Database(resolve(sandbox.dir, ".docuvia/local.db"));
    try {
      return run(db);
    } finally {
      db.close();
    }
  }
  /** Decision titles by the file they are linked to; detached ones are absent. */
  const linked = () =>
    sql((db) =>
      db
        .prepare(
          "SELECT n.node_key AS file, d.title FROM l3_nodes d JOIN l2_nodes n ON n.id = d.l2_node_id ORDER BY d.id",
        )
        .all(),
    );
  const record = (file: string, ...titles: string[]) =>
    sandbox.runCli(["analyze", file, "--agent-authored"], {
      input: JSON.stringify({ decisions: titles.map(decision) }),
    });
  async function commitEdit(file: string) {
    await appendFile(resolve(sandbox.dir, file), "// edited\n");
    await sandbox.runGit(["commit", "-qam", "edit", "--no-verify"]);
  }
  const doctor = () =>
    sandbox.runCli(["doctor", "--skip-lsp", "--skip-llm"], { reject: false });

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({ initGit: true, files: FILES });
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-q", "--no-verify", "-m", "files"]);
    await sandbox.runCli(["init", "--platform="]);
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  // TDD-SOURCE: issue #780 a restored decision did not say who wrote it, when and how sure
  it(
    "[state-transition] a decision from the knowledge branch says who wrote it",
    async () => {
      await record("src/target.ts", "Always one");
      const { stdout: head } = await sandbox.runGit(["rev-parse", "HEAD"]);
      await sandbox.runCli(["snapshot"]);
      const restore = async () => {
        await sandbox.runCli(["clean"]);
        await sandbox.runCli(["hydrate"]);
        const { stdout, stderr } = await sandbox.runCli([
          "query",
          "Always one",
        ]);
        const { stdout: prompt } = await sandbox.runCli([
          "query",
          "Always one",
          "--format=prompt",
        ]);
        return { text: stdout + stderr, prompt };
      };
      const expected = `source=git-import, authored-by=agent-authored, confidence=0.9, commit=${head.slice(0, 7)}`;
      const { text, prompt } = await restore();
      expect(text).toContain(expected);
      expect(prompt).toContain(
        'source="git-import" authored_by="agent-authored"',
      );

      // Shared again by somebody who only imported it, it still says so.
      await sandbox.runCli(["snapshot"]);
      expect((await restore()).text).toContain(expected);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issue #767 a decision about a deleted file looked like any other
  it(
    "[state-diff] query and doctor name a decision whose file was deleted, and doctor does not fail for it",
    async () => {
      await record("src/target.ts", "Always one");
      expect(
        (await sandbox.runCli(["query", "Always one"])).stdout,
      ).not.toContain("no longer in the graph");
      await sandbox.runGit(["rm", "-q", "src/target.ts"]);
      await sandbox.runGit(["commit", "-qm", "remove", "--no-verify"]);
      await sandbox.runCli(["analyze"]);

      const { stdout, stderr } = await sandbox.runCli(["query", "Always one"]);
      expect(stdout + stderr).toContain("its file is no longer in the graph");
      const report = await sandbox.runCli(
        ["doctor", "--skip-lsp", "--skip-llm"],
        { reject: false },
      );
      expect(report.stdout + report.stderr).toMatch(
        /detached_decisions[^\n]*PASS[\s\S]{0,1500}Always[\s│]+one/,
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issue #783 a caller that was read again got another kind of hash than from `init`
  it.each([false, true])(
    "[data-consistency] an update stores the same file hashes as a new graph (caller staged: %s)",
    async (isStaged) => {
      const hashes = () =>
        sql((db) =>
          db
            .prepare(
              "SELECT file_path, content_hash FROM project_files ORDER BY file_path",
            )
            .all(),
        );
      // Where docuvia is on the PATH, the hook would do the update before this test does.
      await rm(resolve(sandbox.dir, ".git/hooks/post-commit"));
      await commitEdit("src/target.ts");
      if (isStaged) {
        await appendFile(resolve(sandbox.dir, "src/caller.ts"), "// staged\n");
        await sandbox.runGit(["add", "-A"]);
      }
      const { stdout, stderr } = await sandbox.runCli(["analyze"]);
      expect(stdout + stderr).toContain("Re-parsed 2 file(s)");
      const updated = hashes();
      await sandbox.runCli(["clean"]);
      await sandbox.runCli(["init", "--platform="]);
      expect(updated).toEqual(hashes());
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issue #644 query found a decision by its words, but not by the code it is about
  it(
    "[happy] query shows the decisions recorded about a file and what it defines, and no others",
    async () => {
      await record("src/target.ts", "Constant on purpose");
      await record("src/caller.ts", "Unrelated wording");
      const titles = async (target: string) =>
        JSON.parse(
          (await sandbox.runCli(["query", target, "--format=json"])).stdout,
        ).l3.map(({ title }: { title: string }) => title);

      expect(await titles("src/target.ts")).toEqual(["Constant on purpose"]);
      expect(await titles("run")).toEqual(["Constant on purpose"]);
      // It was recorded on the file, and only part of a name is not a match.
      const prompt = async (target: string) =>
        (await sandbox.runCli(["query", target, "--format=prompt"])).stdout;
      expect(await prompt("run")).toContain('recorded_on="src/target.ts"');
      expect(await prompt("ru")).not.toMatch(/match_type="exact"|l3_decision/);
      expect(await titles("src/caller.ts")).toEqual(["Unrelated wording"]);

      sql((db) => db.exec("UPDATE l3_nodes SET validity_status = 'garbage'"));
      expect(await titles("src/target.ts")).toEqual([]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[happy] an edited file keeps its decision in the graph, impact and the shared snapshot",
    async () => {
      await record("src/caller.ts", "Go returns run");
      await commitEdit("src/caller.ts");
      await sandbox.runCli(["analyze"]);
      expect(linked()).toEqual([
        { file: "src/caller.ts", title: "Go returns run" },
      ]);
      const { stdout } = await sandbox.runCli([
        "impact",
        "src/target.ts",
        "--format=json",
      ]);
      expect(stdout).toContain("Go returns run");
      await sandbox.runCli(["snapshot"]);
      const cards = await sandbox.runGit([
        "grep",
        "-l",
        "Go returns run",
        "docuvia-knowledge",
      ]);
      expect(cards.stdout.split("\n")).toHaveLength(1);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] doctor reports decisions detached by an older version, and a rebuild repairs one copy of each",
    async () => {
      await record("src/target.ts", "Run returns one");
      sql((db) => {
        db.exec("UPDATE l3_nodes SET l2_node_id = 9999");
        db.exec(
          "INSERT INTO l3_nodes (l2_node_id, title, content, content_hash, source, source_files) SELECT 9998, title, content, content_hash, 'git-import', source_files FROM l3_nodes",
        );
      });
      expect((await doctor()).stdout).toContain("1 decision(s) lost the link");
      await sandbox.runCli(["analyze", "--force"]);
      expect(linked()).toEqual([
        { file: "src/target.ts", title: "Run returns one" },
      ]);
      expect((await doctor()).stdout).not.toContain("lost the link");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] a decision without a readable source file comes back from its saved copy, and is left as it is without one",
    async () => {
      await record("src/target.ts", "Broken", "Missing", "Unknown");
      sql((db) => {
        const set = db.prepare(
          "UPDATE l3_nodes SET l2_node_id = 9999, source_files = ? WHERE title = ?",
        );
        set.run("not json", "Broken");
        set.run(null, "Missing");
        set.run('["src/other.ts"]', "Unknown");
      });
      await sandbox.runGit(["branch", "saved", "docuvia-knowledge"]);
      await sandbox.runGit(["branch", "-D", "docuvia-knowledge"]);
      await sandbox.runCli(["analyze", "--force"]);
      expect(linked()).toEqual([]);
      await sandbox.runGit(["branch", "-f", "docuvia-knowledge", "saved"]);
      await sandbox.runCli(["analyze", "--force"]);
      expect(linked()).toEqual(
        ["Broken", "Missing", "Unknown"].map((title) => ({
          file: "src/target.ts",
          title,
        })),
      );
      const { total } = sql((db) =>
        db.prepare("SELECT COUNT(*) AS total FROM l3_nodes").get(),
      ) as { total: number };
      expect(total).toBe(3);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] a decision comes back with its file after the file was removed and restored",
    async () => {
      await record("src/caller.ts", "Go returns run");
      await rm(resolve(sandbox.dir, "src/caller.ts"));
      await sandbox.runGit(["commit", "-qam", "remove", "--no-verify"]);
      await sandbox.runCli(["analyze"]);
      expect(linked()).toEqual([]);
      await sandbox.runGit(["revert", "--no-edit", "HEAD"]);
      await sandbox.runCli(["analyze"]);
      expect(linked()).toEqual([
        { file: "src/caller.ts", title: "Go returns run" },
      ]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress] many decisions on two files survive repeated edits",
    async () => {
      const titles = Array.from({ length: 200 }, (_, i) => `Decision ${i}`);
      await record("src/target.ts", ...titles.slice(0, 100));
      await record("src/caller.ts", ...titles.slice(100));
      const before = linked();
      expect(before).toHaveLength(200);
      for (const file of ["src/target.ts", "src/caller.ts", "src/target.ts"]) {
        await commitEdit(file);
        await sandbox.runCli(["analyze"]);
      }
      expect(linked()).toEqual(before);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

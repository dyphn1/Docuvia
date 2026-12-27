import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { TestSandbox, buildDistCli } from "../support/sandbox.js";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";

/**
 * Regression suite for a class of bug that every *other* integration test in this project is
 * structurally blind to: every other test drives the CLI via `tsx` from TypeScript source
 * (`TestSandbox.runCli()`), whose loader silently works around problems that only exist in the
 * bundled `dist/cli.js` that real users (and `bin: { docuvia: "./dist/cli.js" }`) actually run.
 *
 * Concretely, this once let three packaging bugs ship invisibly:
 *  - `tsup`'s injected shebang banner duplicated the one already in `src/cli.ts`, so
 *    `node dist/cli.js` failed with a `SyntaxError` before executing a single line.
 *  - The AST worker pool's `path.resolve(__dirname, "./ast-worker.js")` lookup, the
 *    `web-tree-sitter` runtime wasm, the `tree-sitter-wasms` grammar files, and
 *    `lib/schema`'s SQL migrations are all resolved relative to wherever the running file's
 *    `__dirname` happens to be — an assumption bundling breaks, since it moves code away from its
 *    source layout. `tsx` (running straight from source) never disturbs any of these paths, so
 *    none of the `tsx`-based tests could ever have caught it.
 *
 * Every test below runs against a freshly-built, suite-owned compiled CLI artifact via plain
 * `node` (`TestSandbox.runDistCli()`) so a regression in any of the above fails here, not in a
 * user's terminal.
 */
describe("dist/cli.js (compiled build, run via plain `node` — not tsx)", () => {
  let distBuild: Awaited<ReturnType<typeof buildDistCli>>;

  beforeAll(async () => {
    distBuild = await buildDistCli();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (distBuild) await distBuild.cleanup();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  let sandbox: TestSandbox;

  beforeEach(async () => {
    sandbox = new TestSandbox(distBuild.cliPath);
    await sandbox.setup({
      initGit: true,
      files: {
        // Two bare, truly-unbound function expressions in the same file: resolveCallableName()
        // gives both the literal name "anonymous", so this also doubles as an in-situ regression
        // check for the node_key collision fix (persist-ast-graph.ts's uniqueNodeKey()) — the
        // very same symptom that surfaced here first, as a real `init` crash, before it was
        // isolated into a unit test.
        "src/handlers.ts": [
          "export function run(): void {",
          '  [1, 2, 3].forEach(function () { console.log("a"); });',
          '  [4, 5, 6].forEach(function () { console.log("b"); });',
          "}",
        ].join("\n"),
      },
    });
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await sandbox.teardown();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  it("[happy][state-diff] ships the pinned Q1 certification resource in the published dist files", () => {
    const resourcePath = resolve(
      distBuild.outputDir,
      "q1-named-import-candidate-certification.json",
    );
    const resource = readFileSync(resourcePath);
    const hash = createHash("sha256").update(resource).digest("hex");
    const packageJson = JSON.parse(
      readFileSync(resolve(__dirname, "../../package.json"), "utf8"),
    ) as { files?: string[] };

    expect(hash).toBe(
      "c81a6de05c1cd954f33238f160ac45cbcf0368fee1efec6fa693f67c825e651f",
    );
    expect(packageJson.files).toContain("dist");
  });

  it(
    "[invalid-input] warns on a Node version that is too old, on stderr only",
    async () => {
      const pretend = encodeURIComponent(
        'Object.defineProperty(process.versions, "node", { value: "20.20.2" })',
      );
      const old = await sandbox.runDistCli(["--version"], {
        env: { NODE_OPTIONS: `--import=data:text/javascript,${pretend}` },
      });
      const current = await sandbox.runDistCli(["--version"]);

      expect(old.stderr).toContain(
        "needs Node.js 22 or newer; this is 20.20.2",
      );
      expect(old.stdout).toBe(current.stdout);
      expect(current.stderr).not.toContain("needs Node.js");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[happy][state-diff] loads the packaged Q1 certification in the bundled CLI and records its trusted status",
    async () => {
      const init = await sandbox.runDistCli(["init"]);
      expect(init.exitCode).toBe(0);
      const batch = await sandbox.runDistCli([
        "analyze",
        "--escalate-to-lsp",
        "--fallback-ast",
      ]);
      expect(batch.exitCode).toBe(0);

      const logPath = resolve(sandbox.dir, ".docuvia/logs/analyze.log");
      expect(existsSync(logPath)).toBe(true);
      const lines = readFileSync(logPath, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      const certificationEvents = lines.filter(
        (line) => line.event === "analyze.tierB.call_resolution_certification",
      );

      expect(certificationEvents).toHaveLength(1);
      expect(certificationEvents[0]).toMatchObject({
        certificationStatus: "trusted",
        certifiedRuleSignatures: ["q1:named-import:v1"],
        artifactSha256:
          "c81a6de05c1cd954f33238f160ac45cbcf0368fee1efec6fa693f67c825e651f",
      });
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[happy] persists a strict Q1 named-import proof beside an exported value through the compiled CLI",
    async () => {
      const sourceDir = join(sandbox.dir, "src");
      await mkdir(sourceDir, { recursive: true });
      await writeFile(
        join(sourceDir, "target.ts"),
        "export function namedTarget(): void {}\n",
        "utf-8",
      );
      await writeFile(
        join(sourceDir, "constants.ts"),
        'export const SpecFormat = { JSON: "json" } as const;\n',
        "utf-8",
      );
      await writeFile(
        join(sourceDir, "caller.ts"),
        'import { namedTarget as runTarget } from "./target";\nrunTarget();\n',
        "utf-8",
      );

      const initResult = await sandbox.runDistCli(["init"]);
      expect(initResult.exitCode).toBe(0);

      const db = sandbox.getDb();
      try {
        const q1Rows = db
          .prepare(
            "SELECT COUNT(*) as count FROM call_site_resolutions WHERE resolution_class = 'proven' AND rule_signature = ?",
          )
          .get("q1:named-import:v1") as { count: number };
        expect(q1Rows.count).toBe(1);
      } finally {
        db.close();
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "boots and runs a basic command without crashing (regression: duplicated shebang / bundling made node dist/cli.js unrunnable)",
    async () => {
      const result = await sandbox.runDistCli(["status"]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("Docuvia Status");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "init populates a real, non-empty knowledge graph via the compiled build (regression: AST worker crash-loop / missing wasm+migrations+grammar assets under bundling)",
    async () => {
      const initResult = await sandbox.runDistCli(["init"]);
      expect(initResult.exitCode).toBe(0);

      const db = sandbox.getDb();
      try {
        const { count: l2NodeCount } = db
          .prepare("SELECT COUNT(*) as count FROM l2_nodes")
          .get() as { count: number };
        // 1 file node + 2 "anonymous" function nodes at minimum. If AST parsing silently failed
        // (worker crash swallowed as a per-file failure, or a missing wasm/grammar asset made it
        // fall back to regex-only extraction that finds no functions), this would be 0 or 1.
        expect(l2NodeCount).toBeGreaterThanOrEqual(3);

        // Both "anonymous" callbacks must have landed under distinct node_keys — this is the
        // dist-build-level counterpart to persist-ast-graph.unit.test.ts's collision regression
        // test: the UNIQUE(project_id, node_key) constraint used to throw here and crash `init`.
        const anonymousRows = db
          .prepare("SELECT node_key FROM l2_nodes WHERE name = 'anonymous'")
          .all() as { node_key: string }[];
        expect(anonymousRows).toHaveLength(2);
        expect(new Set(anonymousRows.map((r) => r.node_key)).size).toBe(2);
      } finally {
        db.close();
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "regression: running status immediately after init does not wipe the graph init just built (ensureHydrated() used to force a destructive re-hydrate from the still-empty knowledge branch)",
    async () => {
      await sandbox.runDistCli(["init"]);

      const nodeCountBeforeStatus = (
        sandbox
          .getDb()
          .prepare("SELECT COUNT(*) as count FROM l2_nodes")
          .get() as {
          count: number;
        }
      ).count;
      expect(nodeCountBeforeStatus).toBeGreaterThanOrEqual(1);

      const statusResult = await sandbox.runDistCli(["status"]);
      expect(statusResult.exitCode).toBe(0);

      const nodeCountAfterStatus = (
        sandbox
          .getDb()
          .prepare("SELECT COUNT(*) as count FROM l2_nodes")
          .get() as {
          count: number;
        }
      ).count;
      expect(nodeCountAfterStatus).toBe(nodeCountBeforeStatus);
      // Status now renders a bordered "Metric | Value" table (not a "Metric: value" line), so match
      // the row tolerant of column padding rather than an exact substring.
      expect(statusResult.stdout).toMatch(
        new RegExp(`L2 Nodes\\s*\\│\\s*${nodeCountBeforeStatus}\\s*\\│`),
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "query and impact return real results against the compiled build's graph, not just an empty-graph no-op",
    async () => {
      await sandbox.runDistCli(["init"]);

      const queryResult = await sandbox.runDistCli(["query", "run"]);
      expect(queryResult.exitCode).toBe(0);
      expect(queryResult.stdout).not.toContain("No matching module found");

      const impactResult = await sandbox.runDistCli(["impact", "run"]);
      expect(impactResult.exitCode).toBe(0);
      expect(impactResult.stdout).not.toContain("No matching node found");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // Regression test for a crash reproduced manually by launching several `node dist/cli.js init`
  // processes at the same instant against the same workspace: all of them open GraphStore before
  // any has recorded a migration, all attempt
  // `INSERT INTO schema_migrations (filename) VALUES (...)` for the same file
  // (lib/schema/src/sqlite/migration-runner.ts), and every loser's `UNIQUE(filename)` violation
  // surfaces all the way up as an unhandled "Initialization failed: Failed to apply migrations"
  // with `process.exit(1)`. Reproduces here (not via tsx — see this file's module comment)
  // because plain `node` starts fast enough for the processes to land inside the same race
  // window. Two terminals racing `init` is a realistic scenario (a double-clicked setup script,
  // an IDE-triggered hook overlapping a manual run), not a contrived one.
  //
  // The race itself is inherently timing-dependent (OS process-scheduling jitter), so a single
  // 4-way race only lands inside the window some of the time. Running several independent
  // rounds, each in its own fresh workspace, drives the odds of missing a real regression here
  // down close to zero without asserting anything timing-specific — every round must still exit
  // 0 for every process.
  it(
    "does not crash when several init processes race against the compiled build in the same workspace",
    async () => {
      const ROUNDS = 5;
      const PROCESSES_PER_ROUND = 4;

      for (let round = 0; round < ROUNDS; round++) {
        const roundSandbox = new TestSandbox(distBuild.cliPath);
        await roundSandbox.setup({
          initGit: true,
          files: {
            "src/index.ts":
              "export function hello(): string {\n  return 'world';\n}\n",
          },
        });

        try {
          const results = await Promise.allSettled(
            Array.from({ length: PROCESSES_PER_ROUND }, () =>
              roundSandbox.runDistCli(["init"]),
            ),
          );

          const exitCodes = results.map((r) =>
            r.status === "fulfilled"
              ? r.value.exitCode
              : ((r.reason as { exitCode?: number }).exitCode ?? "unknown"),
          );

          const failureDetails = results
            .filter(
              (r) =>
                r.status === "rejected" ||
                (r.status === "fulfilled" && r.value.exitCode !== 0),
            )
            .map((r) =>
              r.status === "rejected"
                ? {
                    exitCode: (r.reason as { exitCode?: number }).exitCode,
                    message: (r.reason as Error).message,
                    stderr: (r.reason as { stderr?: string }).stderr,
                    stdout: (r.reason as { stdout?: string }).stdout,
                  }
                : {
                    exitCode: r.value.exitCode,
                    stderr: r.value.stderr,
                    stdout: r.value.stdout,
                  },
            );

          expect(
            exitCodes.every((code) => code === 0),
            `round ${round}: expected every concurrent init run to exit 0, got: ${JSON.stringify(exitCodes)}. Failures: ${JSON.stringify(failureDetails, null, 2)}`,
          ).toBe(true);

          // The race must not have left the database unusable for a normal run to build on.
          const { count } = roundSandbox
            .getDb()
            .prepare("SELECT COUNT(*) as count FROM projects")
            .get() as { count: number };
          expect(count).toBe(1);
        } finally {
          await roundSandbox.teardown();
        }
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

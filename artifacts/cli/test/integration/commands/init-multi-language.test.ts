import { describe, it, expect, afterEach } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../../support/sandbox.js";

const C = "void helper_X(void) {}\nvoid caller_X(void) { helper_X(); }\n";
const JS = "function helper_X() {}\nfunction caller_X() { helper_X(); }\n";
const CLASS =
  "class T_X {\n  static void helper_X() {}\n  static void caller_X() { helper_X(); }\n}\n";
/** A function that calls another one of its file. The extensions are written out here, because a list
 *  taken from the product would lose an entry together with it. */
const SOURCES: [extensions: string, source: string][] = [
  [".ts .tsx .mts .cts", JS],
  [".js .jsx .mjs .cjs", JS],
  [".py", "def helper_X():\n    pass\n\ndef caller_X():\n    helper_X()\n"],
  [
    ".go",
    "package main\n\nfunc helper_X() {}\nfunc caller_X() { helper_X() }\n",
  ],
  [".rs", "fn helper_X() {}\nfn caller_X() { helper_X(); }\n"],
  [".c .h", C],
  [".cpp .cxx .cc .hpp .hxx .hh .cu .cuh", C],
  [".java", CLASS],
  [".cs", CLASS],
  [
    ".php .phtml .php3 .php4 .php5 .phps",
    "<?php\nfunction helper_X() {}\nfunction caller_X() { helper_X(); }\n",
  ],
  [
    ".rb .rake .gemspec",
    "def helper_X()\nend\n\ndef caller_X()\n  helper_X()\nend\n",
  ],
];

describe("Command: docuvia init — every language and file extension", () => {
  const sandbox = new TestSandbox();
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy] links the calls in a file of each extension, and leaves other files out",
    async () => {
      const extensions = SOURCES.flatMap(([each]) => each.split(" "));
      await sandbox.setup({
        initGit: true,
        files: {
          "src/run.sh": "helper_sh() { :; }\nhelper_sh\n",
          ...Object.fromEntries(
            SOURCES.flatMap(([each, source]) =>
              each
                .split(" ")
                .map((extension) => [
                  `src/file${extension}`,
                  source.replaceAll("_X", extension.replace(".", "_")),
                ]),
            ),
          ),
        },
      });
      expect((await sandbox.runCli(["init", "--platform="])).exitCode).toBe(0);

      const db = sandbox.getDb();
      try {
        const calls = db
          .prepare(
            `SELECT s.name AS caller, t.name AS callee FROM node_links l
             JOIN l2_nodes s ON s.id = l.source_node_id
             JOIN l2_nodes t ON t.id = l.target_node_id
             WHERE l.link_type = 'calls' ORDER BY callee`,
          )
          .all() as { caller: string; callee: string }[];
        expect(
          calls.map(({ caller, callee }) => `${caller} -> ${callee}`),
        ).toEqual(
          extensions
            .map((extension) => extension.replace(".", "_"))
            .sort()
            .map((each) => `caller${each} -> helper${each}`),
        );
        const files = db
          .prepare("SELECT count(*) AS n FROM project_files")
          .get() as { n: number };
        expect(files.n).toBe(extensions.length);
      } finally {
        db.close();
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

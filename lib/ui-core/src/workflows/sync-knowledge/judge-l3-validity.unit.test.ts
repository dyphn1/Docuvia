import { describe, expect, it, vi } from "vitest";
import type {
  ChangedFileEntry,
  IAstProcessor,
  IGraphStore,
  L3NodeRow,
  ValidityStatus,
} from "@workspace/contracts";
import { lineFingerprints } from "../../utils/line-fingerprints.js";
import { runL3ValidityPass } from "./judge-l3-validity.js";

const WRITER = "writer-sha";
const FILE = "src/auth.ts";
const BEFORE = ["import a from 'a';", "import b from 'b';"];
const REGION = [
  "function issueToken(user) {",
  "  return sign(user.id, SECRET);",
  "}",
];

const text = (...parts: string[][]) => parts.flat().join("\n");
const ANCHOR = { path: FILE, startRow: 2, endRow: 4 };
const WITH_LINES = {
  ...ANCHOR,
  lines: lineFingerprints(REGION),
  functions: ["issueToken(user)"],
};

/** Stands in for tree-sitter: `function name(parameters) {` up to a closing brace in column 0. */
const parser: IAstProcessor = {
  processFiles: async (_root, [{ file, code }]) => {
    const rows = code.split("\n");
    const functions = rows.flatMap((row, startLine) => {
      const match = /^function (\w+)(\(.*?\)) \{/.exec(row);
      if (!match) return [];
      const endLine = rows.indexOf("}", startLine);
      return [{ name: match[1], parameters: match[2], startLine, endLine }];
    });
    return {
      parsed: [
        {
          file,
          hash: "",
          data: { imports: [], exports: [], functions, classes: [], calls: [] },
        },
      ],
      failures: [],
    };
  },
};

interface Setup {
  anchors?: object[] | null;
  status?: ValidityStatus;
  /** File contents by `ref:path`. */
  files?: Record<string, string>;
  changes?: ChangedFileEntry[];
  cursor?: string;
}

function setup({
  anchors = [WITH_LINES],
  status = "active",
  files = {},
  changes = [{ file: FILE, status: "modified" }],
  cursor = "previous-sha",
}: Setup) {
  const row = {
    id: 1,
    commit_hash: WRITER,
    source_commits: null,
    initial_source_commits: null,
    validity_status: status,
    anchor_ranges: anchors && JSON.stringify(anchors),
  } as unknown as L3NodeRow;
  const updateValidityStatus = vi.fn();
  const set = vi.fn();
  const store = {
    meta: { get: () => cursor || undefined, set },
    l3: { getAllAnchored: () => [row], updateValidityStatus },
  } as unknown as IGraphStore;
  const git = {
    getHeadSha: async () => "head-sha",
    getChangedFilesSince: async () => changes,
    readFileAtRef: async (_cwd: string, ref: string, path: string) =>
      files[`${ref}:${path}`],
  };
  const run = () =>
    runL3ValidityPass({ workspaceRoot: "/ws", store, git, parser });
  return { run, updateValidityStatus, set };
}

async function verdict(options: Setup): Promise<string> {
  const { run, updateValidityStatus } = setup(options);
  await run();
  const [call] = updateValidityStatus.mock.calls;
  return call ? call[1] : `still ${options.status ?? "active"}`;
}

describe("runL3ValidityPass()", () => {
  const HEAD_FILE = `HEAD:${FILE}`;
  const REWRITTEN = text(BEFORE, ["function issueSession() {", "  store();"]);
  const SHIFTED = text(
    Array.from({ length: 10 }, (_, i) => `const added${i} = ${i};`),
    BEFORE,
    REGION,
  );

  describe("[happy] the four cases of #587", () => {
    it.each([
      ["unchanged code", text(BEFORE, REGION), "still active"],
      ["code that only moved down", SHIFTED, "still active"],
      ["rewritten code", REWRITTEN, "garbage"],
    ])("%s", async (_, head, expected) => {
      expect(await verdict({ files: { [HEAD_FILE]: head } })).toBe(expected);
    });

    it("a rewritten commit sha changes nothing", async () => {
      // The writing commit is gone from the repository; only HEAD can be read.
      expect(
        await verdict({
          status: "pending",
          files: { [HEAD_FILE]: text(BEFORE, REGION) },
        }),
      ).toBe("active");
    });
  });

  describe("[happy] same name and parameters, same feature (#612)", () => {
    const body = Array.from(
      { length: 40 },
      (_, i) => `  const old${i} = ${i};`,
    );
    const long = (name: string, lines: string[]) =>
      text([`function ${name} {`], lines, ["}"]);
    const inside = {
      path: FILE,
      startRow: 5,
      endRow: 8,
      lines: lineFingerprints(body.slice(4, 8)),
      functions: ["issueToken(user)"],
    };
    const rewritten = ["  return delegate(user);"];

    it.each([
      ["a rewritten body keeps it", "issueToken(user)", "still active"],
      ["other parameters end it", "issueToken(user, scope)", "garbage"],
      ["another name ends it", "issueSession(user)", "garbage"],
    ])("%s", async (_, name, expected) => {
      expect(
        await verdict({
          anchors: [inside],
          files: { [HEAD_FILE]: long(name, rewritten) },
        }),
      ).toBe(expected);
    });

    it("reads the function back from the commit for older rows", async () => {
      const older = { path: FILE, startRow: 5, endRow: 8 };
      const files = {
        [`${WRITER}:${FILE}`]: long("issueToken(user)", body),
        [HEAD_FILE]: long("issueToken(user)", rewritten),
      };
      expect(await verdict({ anchors: [older], files })).toBe("still active");
      expect(
        await verdict({ anchors: [older], files, status: "garbage" }),
      ).toBe("active");
    });
  });

  it("[state-diff] brings back a decision that was wrongly discarded, even on an unchanged file", async () => {
    expect(
      await verdict({
        status: "garbage",
        changes: [],
        files: { [HEAD_FILE]: SHIFTED },
      }),
    ).toBe("active");
    expect(
      await verdict({
        status: "garbage",
        changes: [],
        files: { [HEAD_FILE]: REWRITTEN },
      }),
    ).toBe("still garbage");
  });

  it("[state-diff] reads rows without fingerprints back from their own commit", async () => {
    const original = { [`${WRITER}:${FILE}`]: text(BEFORE, REGION) };
    expect(
      await verdict({
        anchors: [ANCHOR],
        files: { ...original, [HEAD_FILE]: REWRITTEN },
      }),
    ).toBe("garbage");
    expect(
      await verdict({
        anchors: [ANCHOR],
        status: "garbage",
        files: { ...original, [HEAD_FILE]: SHIFTED },
      }),
    ).toBe("active");
  });

  it("[state-diff] follows a renamed file", async () => {
    expect(
      await verdict({
        changes: [{ file: "src/token.ts", status: "renamed", oldFile: FILE }],
        files: { "HEAD:src/token.ts": REWRITTEN },
      }),
    ).toBe("garbage");
  });

  it("[boundary] one rewritten hunk does not discard a decision that mostly stands", async () => {
    const other = { path: FILE, startRow: 0, endRow: 0, lines: ["gone"] };
    expect(
      await verdict({
        anchors: [WITH_LINES, other],
        files: { [HEAD_FILE]: text(BEFORE, REGION) },
      }),
    ).toBe("still active");
  });

  it("[boundary] a change inside a string is a change", async () => {
    const lines = lineFingerprints(['return "a  b";']);
    expect(
      await verdict({
        anchors: [{ ...ANCHOR, lines, functions: [] }],
        files: { [HEAD_FILE]: 'return "a b";' },
      }),
    ).toBe("garbage");
  });

  it.each([
    ["the original commit is gone", [ANCHOR], { [HEAD_FILE]: REWRITTEN }],
    ["the file no longer exists", [WITH_LINES], {}],
    [
      "the region only had trivial lines",
      [{ ...ANCHOR, lines: [] }],
      { [HEAD_FILE]: REWRITTEN },
    ],
  ])(
    "[error-handling] never discards or revives a decision when %s",
    async (_, anchors, files) => {
      expect(await verdict({ anchors, files })).toBe("still active");
      expect(await verdict({ anchors, files, status: "garbage" })).toBe(
        "still garbage",
      );
    },
  );

  it("[invalid-input] skips drafts, unreadable anchors and untouched files", async () => {
    const files = { [HEAD_FILE]: REWRITTEN };
    expect(await verdict({ files, status: "draft" })).toBe("still draft");
    expect(await verdict({ files, anchors: [] })).toBe("still active");
    expect(
      await verdict({
        files,
        changes: [{ file: "src/other.ts", status: "modified" }],
      }),
    ).toBe("still active");
  });

  it("[state-diff] the first run only records where it starts", async () => {
    const { run, updateValidityStatus, set } = setup({
      cursor: "",
      files: { [HEAD_FILE]: REWRITTEN },
    });
    expect(await run()).toEqual({
      activated: 0,
      superseded: 0,
      baseline: true,
    });
    expect(updateValidityStatus).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith("l3ValidityJudgedSha", "head-sha");
  });

  it("[boundary] does nothing when HEAD was already judged", async () => {
    const { run, updateValidityStatus } = setup({
      cursor: "head-sha",
      files: { [HEAD_FILE]: REWRITTEN },
    });
    expect((await run()).superseded).toBe(0);
    expect(updateValidityStatus).not.toHaveBeenCalled();
  });
});

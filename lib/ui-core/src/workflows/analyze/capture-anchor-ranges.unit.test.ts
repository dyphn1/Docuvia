import { describe, it, expect, vi } from "vitest";
import type { IAstProcessor, IGitProvider } from "@workspace/contracts";
import { lineFingerprints } from "../../utils/line-fingerprints.js";
import { captureAnchorRanges } from "./capture-anchor-ranges.js";

function makeGit(
  rangesByFile: Record<string, Array<{ startRow: number; endRow: number }>>,
  content?: string,
): IGitProvider {
  return {
    getChangedLineRanges: vi
      .fn()
      .mockImplementation(
        (_cwd: string, _fromRef: string, _toRef: string, filePath: string) =>
          rangesByFile[filePath] ?? [],
      ),
    readFileAtRef: vi.fn().mockResolvedValue(content),
  } as unknown as IGitProvider;
}

const parser: IAstProcessor = {
  processFiles: async (_root, [{ file }]) => ({
    parsed: [
      {
        file,
        hash: "",
        data: {
          imports: [],
          exports: [],
          classes: [],
          calls: [],
          functions: [
            { name: "first", parameters: "()", startLine: 0, endLine: 0 },
            {
              name: "second",
              containerName: "Auth",
              parameters: "(a,b)",
              startLine: 1,
              endLine: 2,
            },
          ],
        },
      },
    ],
    failures: [],
  }),
};

const SHA = "abc1234abc1234abc1234abc1234abc1234abc1234";

describe("captureAnchorRanges()", () => {
  it("maps each file's diff hunks to {path,startRow,endRow} anchors", async () => {
    const git = makeGit({
      "src/auth.ts": [
        { startRow: 9, endRow: 14 },
        { startRow: 40, endRow: 40 },
      ],
    });

    const anchors = await captureAnchorRanges({
      git,
      parser,
      workspaceRoot: "/ws",
      commitSha: SHA,
      sourceFiles: ["src/auth.ts"],
    });

    expect(anchors).toEqual([
      { path: "src/auth.ts", startRow: 9, endRow: 14 },
      { path: "src/auth.ts", startRow: 40, endRow: 40 },
    ]);
    // Diff is parent..commit -- the hunk the *writing* commit introduced.
    expect(git.getChangedLineRanges).toHaveBeenCalledWith(
      "/ws",
      `${SHA}^`,
      SHA,
      "src/auth.ts",
    );
  });

  it("returns null when there is no commit to diff against (unknown region, not an empty confirmed one)", async () => {
    const anchors = await captureAnchorRanges({
      git: makeGit({}),
      parser,
      workspaceRoot: "/ws",
      commitSha: null,
      sourceFiles: ["src/auth.ts"],
    });

    expect(anchors).toBeNull();
  });

  it("degrades a file git yields no hunks for to 'no anchor', keeping the other files' ranges", async () => {
    const anchors = await captureAnchorRanges({
      git: makeGit({ "src/a.ts": [{ startRow: 0, endRow: 3 }] }),
      parser,
      workspaceRoot: "/ws",
      commitSha: SHA,
      sourceFiles: ["src/a.ts", "src/deleted-by-commit.ts"],
    });

    expect(anchors).toEqual([{ path: "src/a.ts", startRow: 0, endRow: 3 }]);
  });

  it("passes node_key paths through byte-identically -- the caller owns normalization, so anchor path == diff pathspec == source_files entry", async () => {
    const git = makeGit({ "src/win.ts": [{ startRow: 1, endRow: 2 }] });

    await captureAnchorRanges({
      git,
      parser,
      workspaceRoot: "/ws",
      commitSha: SHA,
      sourceFiles: ["src/win.ts"],
    });

    expect(git.getChangedLineRanges).toHaveBeenCalledWith(
      "/ws",
      `${SHA}^`,
      SHA,
      "src/win.ts",
    );
  });

  it("records what the lines say, so that they can be found again after they move", async () => {
    const lines = ["function first() {}", "}", "  const answer = 42;"];
    const [anchor] =
      (await captureAnchorRanges({
        git: makeGit(
          { "src/a.ts": [{ startRow: 1, endRow: 2 }] },
          lines.join("\n"),
        ),
        parser,
        workspaceRoot: "/ws",
        commitSha: SHA,
        sourceFiles: ["src/a.ts"],
      })) ?? [];

    expect(anchor.lines).toEqual(lineFingerprints(["const answer = 42;"]));
    expect(anchor.functions).toEqual(["Auth.second(a,b)"]);
  });
});

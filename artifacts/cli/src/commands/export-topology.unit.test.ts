import { runInNewContext } from "node:vm";
import { renderTopologyHtml } from "./topology-html-template.js";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { describe, it, expect, afterEach } from "vitest";
import { DOCUVIA_DIR_NAME } from "@workspace/contracts";
import { resolveOutDir } from "./export-topology.js";

const tempDirs: string[] = [];

function makeWorkspaceRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-export-out-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => fs.promises.rm(dir, { recursive: true, force: true })),
  );
});

describe("resolveOutDir()", () => {
  it("[boundary] compares Windows drives and rejects siblings and other drives", () => {
    const root = "D:\\work\\repo";
    const out = "d:\\work\\repo\\out";
    expect(resolveOutDir(out, root, path.win32)).toBe(out);
    expect(resolveOutDir("out", root, path.win32)).toBe(
      path.win32.join(root, "out"),
    );
    for (const outside of ["d:\\work\\repo2", "E:\\work\\repo"]) {
      expect(() => resolveOutDir(outside, root, path.win32)).toThrow(
        /escapes workspace root/,
      );
    }
  });

  it("resolves a normal relative --out against the workspace root", () => {
    const root = makeWorkspaceRoot();

    expect(resolveOutDir("out/graphs", root)).toBe(
      path.join(root, "out", "graphs"),
    );
  });

  it("defaults to .docuvia directly under the workspace root when --out is omitted", () => {
    const root = makeWorkspaceRoot();

    expect(resolveOutDir(undefined, root)).toBe(
      path.join(root, DOCUVIA_DIR_NAME),
    );
  });

  it("throws FS_PATH_TRAVERSAL when the resolved path escapes the workspace root", () => {
    const root = makeWorkspaceRoot();

    expect(() => resolveOutDir("../../elsewhere", root)).toThrowError(
      /escapes workspace root/,
    );
    expect(() =>
      resolveOutDir(path.join(os.tmpdir(), "outside"), root),
    ).toThrowError(/escapes workspace root/);
  });
});

it("[boundary] reports the number of hidden neighbours and matches", () => {
  const html = renderTopologyHtml({
    topologyVersion: 1,
    generatedAt: "",
    workspaceRoot: "",
    collapsed: false,
    nodes: [],
    links: [],
    groups: [],
    stats: { nodeCount: 0, linkCount: 0, groupCount: 0, foldedLinkCount: 0 },
  });
  const element = () => ({
    appendChild() {},
    addEventListener() {},
    append: (text: string) => {
      notices.push(text);
    },
  });
  const notices: string[] = [];
  const nodes = Array.from({ length: 28 }, (_, id) => ({ id, label: "match" }));
  const panels = html.slice(
    html.indexOf("function renderInfo()"),
    html.indexOf("var legendItems"),
  );
  runInNewContext(panels + "\nrenderInfo();", {
    selected: nodes[0],
    nodes,
    nodeById: nodes,
    GRAPH: { groups: [] },
    blast: null,
    incoming: {},
    outgoing: { 0: nodes.map(({ id }) => ({ target: id })) },
    document: {
      createElement: element,
      getElementById: () => ({
        ...element(),
        value: "match",
        addEventListener: (_: string, callback: () => void) => callback(),
      }),
    },
  });
  expect(notices).toEqual(["8 more results", "3 more neighbours"]);
});

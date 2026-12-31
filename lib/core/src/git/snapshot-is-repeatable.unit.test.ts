import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SnapshotRenderInput } from "@workspace/contracts";
import { SnapshotRendererService } from "./snapshot-renderer.service.js";

// TDD-SOURCE: two snapshots of one graph had 191 different files, because symbols that share a
// file were written at the same time

type Rows = Pick<SnapshotRenderInput, "l2Rows" | "linkRows">;

/** A file with `symbols` that all have the name `run`, as in several impl blocks. */
function graphWith(symbols: number, name = "run"): Rows {
  const row = (id: number, name: string, key: string) =>
    ({
      id,
      name,
      type: "module",
      path_patterns: '["src/a.rs"]',
      node_key: key,
    }) as Rows["l2Rows"][number];
  const ids = Array.from({ length: symbols }, (_, n) => n + 2);
  return {
    l2Rows: [
      row(1, "src/a.rs", "src/a.rs"),
      ...ids.map((id) => row(id, name, `src/a.rs#${name}@L${id}`)),
    ],
    linkRows: ids.map(
      (id) =>
        ({
          source_node_id: 1,
          target_node_id: id,
          link_type: "contains",
        }) as Rows["linkRows"][number],
    ),
  };
}

describe("a snapshot of the same graph is the same", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "docuvia-repeat-"));
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  const render = async (name: string, rows: Rows) => {
    const outDir = path.join(dir, name);
    const result = await new SnapshotRendererService().render({
      outDir,
      ...rows,
    });
    const read = (file: string) => fs.readFile(path.join(outDir, file), "utf8");
    return { result, read };
  };

  it("[state-diff] the last of several symbols with one file gets it, in any order of the rows", async () => {
    const rows = graphWith(9);
    const reversed = { ...rows, l2Rows: [...rows.l2Rows].reverse() };
    const files = await Promise.all([render("a", rows), render("b", reversed)]);
    const [a, b] = await Promise.all(
      files.map(({ read }) => read("knowledge/src/a/run.md")),
    );
    expect(a).toBe(b);
    expect(a).toContain("src/a.rs#run@L9");
    expect(files[0].result.markdownFilesWritten).toBe(2);
  });

  it("[stress] every line is there when they are written in several parts", async () => {
    const { result, read } = await render("many", graphWith(2500));
    const lines = (await read("graph/nodes.jsonl")).trimEnd().split("\n");
    expect(lines.length).toBe(2501);
    expect(lines.map((line) => JSON.parse(line).id)).toEqual(
      [...lines.map((line) => JSON.parse(line).id as string)].sort((x, y) =>
        x.localeCompare(y),
      ),
    );
    expect(result.edgesWritten).toBe(2500);
  });

  it("[state-diff] shares the node classification between JSON and markdown", async () => {
    const rows = graphWith(2);
    let reads = 0;
    for (const row of rows.l2Rows) {
      const pattern = row.path_patterns;
      Object.defineProperty(row, "path_patterns", {
        get() {
          reads++;
          return pattern;
        },
      });
    }
    const { read } = await render("shared", rows);
    expect(await read("knowledge/src/a/run.md")).toContain("src/a.rs#run@L3");
    expect(reads).toBe(rows.l2Rows.length);
  });

  it("[boundary] exactly one part, and a graph without links", async () => {
    const { read } = await render("part", graphWith(999));
    expect((await read("graph/nodes.jsonl")).split("\n").length).toBe(1001);
    const alone = await render("alone", graphWith(0));
    await expect(alone.read("graph/edges.jsonl")).rejects.toThrow("ENOENT");
  });

  it("[error-handling][invalid-input] a folder that cannot be written is reported", async () => {
    await fs.writeFile(path.join(dir, "taken"), "a file");
    await expect(render("taken", graphWith(1))).rejects.toThrow(
      /ENOTDIR|EEXIST/,
    );
  });

  it("[happy] a symbol with an unusual name has its own file", async () => {
    const { read } = await render("odd", graphWith(1, "operator<<"));
    expect(await read("knowledge/src/a/operator__.md")).toContain("operator<<");
  });
});

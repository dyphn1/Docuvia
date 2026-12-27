import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SnapshotRenderInput } from "@workspace/contracts";
import { carryOverDecisions } from "./carry-over-decisions.js";
import { SnapshotRendererService } from "./snapshot-renderer.service.js";

// TDD-SOURCE: an independent review of 1.39.5, a snapshot was saved without the files that failed

const CARD = "knowledge/_l3/abc.md";
const card = (content: string) =>
  `---\n${JSON.stringify({ content_hash: "abc", l2_path: "knowledge/gone.md" })}\n---\n\n${content}\n`;

describe("a snapshot is complete or not saved", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "docuvia-complete-"));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const gitWith = (content: string | undefined, cards = [CARD]) => ({
    getBranchTipSha: async () => "tip",
    listFilesAtRef: async () => cards,
    readFileAtRef: async () => content,
  });
  const render = (name = "a.rs") =>
    new SnapshotRendererService().render({
      outDir: dir,
      l2Rows: [
        {
          id: 1,
          name,
          type: "module",
          path_patterns: JSON.stringify([name]),
          node_key: name,
        },
      ] as unknown as SnapshotRenderInput["l2Rows"],
      linkRows: [],
    });
  const failWith = (code: string) => {
    const write = fs.writeFile;
    vi.spyOn(fs, "writeFile").mockImplementation(async (file, ...rest) => {
      if (String(file).endsWith("a.rs.md")) {
        throw Object.assign(new Error(code), { code });
      }
      return write(file, ...rest);
    });
  };

  it("[error-handling] a decision that is listed but cannot be read stops the snapshot", async () => {
    await expect(
      carryOverDecisions(gitWith(undefined), dir, "branch", dir),
    ).rejects.toThrow(/cannot be read \(knowledge\/_l3\/abc\.md\)/);
  });

  it("[happy] a decision about a file that is gone is kept as it is", async () => {
    await carryOverDecisions(gitWith(card("Why")), dir, "branch", dir);
    expect(await fs.readFile(path.join(dir, CARD), "utf8")).toBe(card("Why"));
  });

  it("[invalid-input] a file that is no decision, even an empty one, is left out", async () => {
    await carryOverDecisions(gitWith(""), dir, "branch", dir);
    await expect(fs.access(path.join(dir, CARD))).rejects.toThrow("ENOENT");
  });

  it.each(["ENOSPC", "EIO"])(
    "[stress] a disk that fails with %s stops the snapshot",
    async (code) => {
      failWith(code);
      await expect(render()).rejects.toThrow(code);
    },
  );

  it("[boundary] a name that the system refuses costs only its own file", async () => {
    failWith("ENAMETOOLONG");
    const { errors, nodesWritten } = await render();
    expect(errors.length).toBe(1);
    expect(nodesWritten).toBe(1);
  });

  it("[state-diff] without a failure the file is there", async () => {
    const { errors, markdownFilesWritten } = await render();
    expect([errors, markdownFilesWritten]).toEqual([[], 1]);
  });
});

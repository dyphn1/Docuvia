import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { docuviaApi } from "@workspace/ui-core";
import { exportTopologyCommand } from "../../../src/commands/export-topology.js";
import { ui } from "../../../src/ui/wizard.js";

vi.mock("@workspace/ui-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@workspace/ui-core")>()),
  docuviaApi: { exportTopology: vi.fn() },
}));

const spinnerSucceed = vi.fn();
const spinnerFail = vi.fn();

vi.mock("../../../src/ui/wizard.js", () => ({
  ui: {
    header: vi.fn(),
    info: vi.fn(),
    spinner: vi.fn(() => ({
      text: "",
      start: vi.fn().mockReturnThis(),
      succeed: spinnerSucceed,
      fail: spinnerFail,
    })),
  },
}));

const mockExportTopology = vi.mocked(docuviaApi.exportTopology);

const sampleGraph = {
  topologyVersion: 1,
  generatedAt: "2026-01-01T00:00:00.000Z",
  workspaceRoot: "/workspace/demo",
  collapsed: false,
  nodes: [],
  links: [],
  groups: [],
  stats: { nodeCount: 0, linkCount: 0, groupCount: 0, foldedLinkCount: 0 },
};

describe("exportTopologyCommand", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "docuvia-export-topology-cli-"),
    );
    mockExportTopology.mockReset();
    spinnerSucceed.mockReset();
    spinnerFail.mockReset();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it("writes topology.json and topology.html under .docuvia by default", async () => {
    mockExportTopology.mockResolvedValue(sampleGraph);

    await exportTopologyCommand({}, tmpDir);

    const jsonPath = path.join(tmpDir, ".docuvia", "topology.json");
    const htmlPath = path.join(tmpDir, ".docuvia", "topology.html");
    expect(fs.existsSync(jsonPath)).toBe(true);
    expect(fs.existsSync(htmlPath)).toBe(true);
    expect(JSON.parse(fs.readFileSync(jsonPath, "utf8"))).toEqual(sampleGraph);
    expect(fs.readFileSync(htmlPath, "utf8")).toContain("<!DOCTYPE html>");
    expect(ui.header).toHaveBeenCalled();
    expect(spinnerSucceed).toHaveBeenCalled();
    expect(ui.info).toHaveBeenCalledWith(
      expect.stringContaining("Nodes: 0, Links: 0, Groups: 0"),
    );
    expect(ui.info).toHaveBeenCalledWith(
      expect.stringContaining("HTML viewer"),
    );
  });

  it("[boundary] refuses a linked default output folder", async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-other-"));
    try {
      fs.symlinkSync(
        outside,
        path.join(tmpDir, ".docuvia"),
        process.platform === "win32" ? "junction" : "dir",
      );
      mockExportTopology.mockResolvedValue(sampleGraph);
      await exportTopologyCommand({}, tmpDir);
      expect(spinnerFail).toHaveBeenCalled();
      expect(fs.readdirSync(outside)).toEqual([]);
    } finally {
      process.exitCode = undefined;
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  // Windows needs a special right to create links to files.
  it.skipIf(process.platform === "win32").each([
    ["a folder", "maps", "maps"],
    ["a file", "maps/topology.json", "maps"],
    ["a file that does not exist", "maps/topology.html", "maps"],
  ])(
    "[error-handling] writes nothing through a link to %s outside",
    async (kind, link, out) => {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-other-"));
      try {
        const file = path.join(outside, "file");
        if (kind === "a file") fs.writeFileSync(file, "mine");
        fs.mkdirSync(path.dirname(path.join(tmpDir, link)), {
          recursive: true,
        });
        fs.symlinkSync(
          kind === "a folder" ? outside : file,
          path.join(tmpDir, link),
        );
        const before = fs.readdirSync(outside);
        mockExportTopology.mockResolvedValue(sampleGraph);

        await exportTopologyCommand({ out }, tmpDir);

        expect(spinnerFail).toHaveBeenCalled();
        expect(process.exitCode).toBe(1);
        expect(fs.readdirSync(outside)).toEqual(before);
        if (kind === "a file") {
          expect(fs.readFileSync(file, "utf8")).toBe("mine");
        }
      } finally {
        process.exitCode = undefined;
        fs.rmSync(outside, { recursive: true, force: true });
      }
    },
  );

  it("calls spinner.fail when docuviaApi.exportTopology() throws", async () => {
    mockExportTopology.mockRejectedValue(new Error("boom"));

    await exportTopologyCommand({}, tmpDir);

    expect(spinnerFail).toHaveBeenCalledWith(expect.stringContaining("boom"));
    expect(process.exitCode).toBe(1);
  });
});

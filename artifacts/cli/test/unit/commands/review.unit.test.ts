import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { docuviaMemory, MemoryKeys } from "@workspace/contracts";
import { docuviaApi } from "@workspace/ui-core";
import { reviewCommand } from "../../../src/commands/review.js";
import { ui } from "../../../src/ui/wizard.js";

vi.mock("@workspace/ui-core", () => ({
  docuviaApi: { review: vi.fn() },
}));

const spinnerSucceed = vi.fn();
const spinnerFail = vi.fn();

vi.mock("../../../src/ui/wizard.js", () => ({
  ui: {
    header: vi.fn(),
    section: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    spinner: vi.fn(() => ({
      text: "",
      start: vi.fn().mockReturnThis(),
      succeed: spinnerSucceed,
      fail: spinnerFail,
    })),
  },
}));

const mockReview = vi.mocked(docuviaApi.review);

const EMPTY_BRIEF = {
  versions: { baseSha: null, headSha: null, graphSha: null },
  decisions: [],
  unverified: [],
};

describe("reviewCommand", () => {
  beforeEach(() => {
    mockReview.mockReset();
    spinnerSucceed.mockReset();
    spinnerFail.mockReset();
    vi.mocked(ui.warn).mockReset();
    vi.mocked(ui.error).mockReset();
    vi.mocked(ui.log).mockReset();
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("prints the risk level and analysis summary on success", async () => {
    mockReview.mockResolvedValue({
      baseRef: "main",
      filesChanged: [{ file: "src/a.ts", status: "modified" }],
      unconfirmedCount: 0,
      brief: EMPTY_BRIEF,
      affectedNodes: [],
      riskLevel: "LOW",
      analysis: "Base: main\nFiles changed: 1\nRisk level: LOW",
    });

    await reviewCommand("main");

    expect(mockReview).toHaveBeenCalled();
    expect(spinnerSucceed).toHaveBeenCalled();
    const output = vi.mocked(ui.log).mock.calls.flat().join("\n");
    expect(output.match(/Files changed: 1/g)).toHaveLength(1);
    expect(output.match(/Risk level: LOW/g)).toHaveLength(1);
  });

  it("[boundary] prints the whole summary on stdout when the risk is high", async () => {
    const analysis = "Base: main\nFiles changed: 1\nRisk level: CRITICAL";
    mockReview.mockResolvedValue({
      baseRef: "main",
      filesChanged: [{ file: "src/a.ts", status: "modified" }],
      unconfirmedCount: 0,
      brief: EMPTY_BRIEF,
      affectedNodes: [
        {
          file: "src/a.ts",
          impactedBy: [{ name: "src/b.ts", type: "module" }],
        },
      ],
      riskLevel: "CRITICAL",
      analysis,
    });

    await reviewCommand("main");

    expect(ui.log).toHaveBeenCalledWith(analysis);
    expect(ui.error).not.toHaveBeenCalled();
  });

  it("prints L3 'why' data for an impacted node that carries it", async () => {
    mockReview.mockResolvedValue({
      baseRef: "main",
      filesChanged: [{ file: "src/a.ts", status: "modified" }],
      unconfirmedCount: 0,
      brief: { ...EMPTY_BRIEF, unverified: ["graph is old"] },
      affectedNodes: [
        {
          file: "src/a.ts",
          impactedBy: [
            {
              name: "caller",
              type: "module",
              why: [{ title: "why caller exists", content: "because reasons" }],
            },
          ],
        },
      ],
      riskLevel: "MEDIUM",
      analysis: "Base: main\nFiles changed: 1\nRisk level: MEDIUM",
    });

    await reviewCommand("main");

    const output = vi.mocked(ui.log).mock.calls.flat().join("\n");
    expect(output).toMatch(/MEDIUM[\s\S]*1 confirmed dependent/);
    expect(output.indexOf("graph is old")).toBeGreaterThan(
      output.indexOf("because reasons"),
    );
    expect(ui.log).toHaveBeenCalledWith(
      expect.stringContaining("why caller exists"),
    );
    expect(ui.log).toHaveBeenCalledWith(
      expect.stringContaining("because reasons"),
    );
  });

  it("prints the structured result as JSON and skips the banner/spinner when format is 'json'", async () => {
    const result = {
      baseRef: "main",
      filesChanged: [{ file: "src/a.ts", status: "modified" }],
      unconfirmedCount: 0,
      brief: EMPTY_BRIEF,
      affectedNodes: [],
      riskLevel: "LOW",
      analysis: "Base: main\nFiles changed: 1\nRisk level: LOW",
    };
    mockReview.mockResolvedValue(result);

    await reviewCommand("main", { format: "json" });

    expect(vi.mocked(ui.spinner)).not.toHaveBeenCalled();
    expect(ui.header).not.toHaveBeenCalled();
    expect(ui.log).toHaveBeenCalledWith(JSON.stringify(result, null, 2));
  });

  it("[invalid-input] prints the request and quoted lines without terminal control codes", async () => {
    const clear = "\u001b[2J";
    const evidence = [
      { file: "a.sql", line: 1, side: "head" as const, text: clear },
    ];
    mockReview.mockResolvedValue({
      baseRef: "main",
      filesChanged: [],
      unconfirmedCount: 0,
      affectedNodes: [],
      riskLevel: "LOW",
      analysis: "Base: main\nFiles changed: 0\nRisk level: LOW",
      brief: {
        ...EMPTY_BRIEF,
        asked: [`Keep it ${clear}`],
        decisions: [
          {
            kind: "migration",
            question: clear,
            affected: clear,
            evidence,
            outdated: evidence,
            unmentioned: [`zod${clear}`],
          },
        ],
      },
    });

    await reviewCommand("main", { request: "text" });

    const printed = vi.mocked(ui.log).mock.calls.flat().join("\n");
    expect(printed).not.toContain("\u001b");
    expect(printed).toContain("does not mention: zod\\x1b[2J");
    expect(printed).toContain("Keep it \\x1b[2J");
  });

  it("reports failures via stderr (ui.error) rather than stdout when --format=json", async () => {
    mockReview.mockRejectedValue(new Error("boom"));

    await reviewCommand("main", { format: "json" });

    expect(ui.error).toHaveBeenCalledWith(expect.stringContaining("boom"));
    expect(vi.mocked(ui.spinner)).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it("shows why it failed and deletes the memory scope even on failure", async () => {
    mockReview.mockRejectedValue(
      new Error('Local database not found. Please run "docuvia init".'),
    );
    const deleteScopeSpy = vi.spyOn(docuviaMemory, "deleteScope");

    await reviewCommand();

    expect(spinnerFail).toHaveBeenCalledWith(
      expect.stringContaining("docuvia init"),
    );
    expect(deleteScopeSpy).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
  });

  it("prints the decisions with their quoted lines before the risk level", async () => {
    mockReview.mockResolvedValue({
      baseRef: "main",
      filesChanged: [],
      unconfirmedCount: 0,
      affectedNodes: [],
      riskLevel: "LOW",
      analysis: "Base: main\nFiles changed: 0\nRisk level: LOW",
      brief: {
        ...EMPTY_BRIEF,
        decisions: [
          {
            kind: "runtime-range",
            question: "Stop supporting Node 20?",
            affected: "Node 20 users",
            evidence: [
              { file: "package.json", line: 3, side: "head", text: ">=22" },
            ],
            outdated: [
              { file: "README.md", line: 9, side: "head", text: "Node 20+" },
            ],
          },
        ],
        unverified: ["the graph is old"],
      },
    });

    await reviewCommand("main");

    const printed = vi.mocked(ui.log).mock.calls.map(([line]) => line);
    expect(printed.slice(1, 5)).toEqual([
      "Stop supporting Node 20?",
      "  Node 20 users",
      "  package.json:3 (head) >=22",
      "  Still says otherwise: README.md:9 Node 20+",
    ]);
    expect(printed.join("\n")).toMatch(
      /Risk level: LOW[\s\S]*the graph is old/,
    );
  });
});

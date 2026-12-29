import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import process from "process";
import { docuviaMemory, MemoryKeys } from "@workspace/contracts";
import { docuviaApi } from "@workspace/ui-core";
import { syncKnowledgeCommand } from "../../../src/commands/sync-knowledge.js";
import { ui } from "../../../src/ui/wizard.js";

vi.mock("@workspace/ui-core", () => ({
  docuviaApi: { syncKnowledge: vi.fn() },
}));

const spinnerSucceed = vi.fn();
const spinnerFail = vi.fn();
const spinnerWarn = vi.fn();

vi.mock("../../../src/ui/wizard.js", () => ({
  ui: {
    header: vi.fn(),
    spinner: vi.fn(() => ({
      text: "",
      start: vi.fn().mockReturnThis(),
      succeed: spinnerSucceed,
      fail: spinnerFail,
      warn: spinnerWarn,
    })),
  },
}));

const mockSyncKnowledge = vi.mocked(docuviaApi.syncKnowledge);

describe("syncKnowledgeCommand", () => {
  let exitSpy: any;

  beforeEach(() => {
    exitSpy = vi.spyOn(process, "exit").mockImplementation(((code: number) => {
      throw new Error(`Exit ${code}`);
    }) as any);
    mockSyncKnowledge.mockReset();
    spinnerSucceed.mockReset();
    spinnerFail.mockReset();
    spinnerWarn.mockReset();
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("warns instead of succeeding when there's no remote to reconcile with", async () => {
    mockSyncKnowledge.mockResolvedValue({ status: "no-remote" });

    await syncKnowledgeCommand();

    expect(spinnerWarn).toHaveBeenCalled();
    expect(spinnerSucceed).not.toHaveBeenCalled();
  });

  it("reports success for a merge result", async () => {
    mockSyncKnowledge.mockResolvedValue({
      status: "merged",
      branchTipSha: "merge-sha",
    });

    await syncKnowledgeCommand();

    expect(mockSyncKnowledge).toHaveBeenCalled();
    expect(ui.header).toHaveBeenCalled();
    expect(spinnerSucceed).toHaveBeenCalledWith(
      expect.stringContaining("Merged"),
    );
  });

  it("reports success for an up-to-date result", async () => {
    mockSyncKnowledge.mockResolvedValue({
      status: "up-to-date",
      branchTipSha: "sha-1",
    });

    await syncKnowledgeCommand();

    expect(spinnerSucceed).toHaveBeenCalledWith(
      expect.stringContaining("up to date"),
    );
  });

  it("reports success for a fast-forwarded-local result", async () => {
    mockSyncKnowledge.mockResolvedValue({
      status: "fast-forwarded-local",
      branchTipSha: "sha-2",
    });

    await syncKnowledgeCommand();

    expect(spinnerSucceed).toHaveBeenCalled();
    expect(spinnerFail).not.toHaveBeenCalled();
  });

  it("reports success for a pushed-local result", async () => {
    mockSyncKnowledge.mockResolvedValue({
      status: "pushed-local",
      branchTipSha: "sha-3",
    });

    await syncKnowledgeCommand();

    expect(spinnerSucceed).toHaveBeenCalled();
    expect(spinnerFail).not.toHaveBeenCalled();
  });

  // TDD-SOURCE: issue #762 a push that failed ended with "Pushed" and exit code 0
  it.each(["pushed-local", "merged"] as const)(
    "[error-handling] fails when the push of a %s result failed",
    async (status) => {
      mockSyncKnowledge.mockResolvedValue({
        status,
        branchTipSha: "sha-3",
        pushError: "pre-receive hook declined",
      });

      await syncKnowledgeCommand();

      expect(spinnerFail).toHaveBeenCalledWith(
        expect.stringContaining("pre-receive hook declined"),
      );
      expect(spinnerSucceed).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    },
  );

  it("calls spinner.fail and still deletes the memory scope when docuviaApi.syncKnowledge() throws", async () => {
    mockSyncKnowledge.mockRejectedValue(new Error("lock timeout"));
    const deleteScopeSpy = vi.spyOn(docuviaMemory, "deleteScope");

    await syncKnowledgeCommand();

    expect(spinnerFail).toHaveBeenCalledWith(
      expect.stringContaining("lock timeout"),
    );
    // Regression guard: process.exit() terminates the process before a pending `finally` runs,
    // which would silently skip docuviaMemory.deleteScope() — see docs/cli-test-analysis/
    // README.md's "Bugs found during verification" #1. Must use process.exitCode instead.
    expect(exitSpy).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(deleteScopeSpy).toHaveBeenCalledTimes(1);
  });
});

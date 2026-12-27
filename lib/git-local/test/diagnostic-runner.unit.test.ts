import { describe, it, expect, vi, beforeEach } from "vitest";
import { GitDiagnosticRunner } from "../src/diagnostic-runner.js";
import { DiagnosticStatus } from "@workspace/contracts";
import * as child_process from "child_process";

vi.mock("child_process", () => {
  return {
    exec: vi.fn(),
  };
});

describe("GitDiagnosticRunner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns PASS when git ls-remote succeeds", async () => {
    vi.mocked(child_process.exec).mockImplementation(((
      cmd: string,
      opts: any,
      cb: any,
    ) => {
      cb(null, { stdout: "origin\n", stderr: "" });
    }) as any);

    const runner = new GitDiagnosticRunner();
    const result = await runner.checkHealth("/test");
    expect(result["git_reachability"]).toEqual({
      status: DiagnosticStatus.PASS,
      message: "Git remote is reachable",
    });
  });

  it("[boundary] passes without a network call when no origin is configured (#649)", async () => {
    vi.mocked(child_process.exec).mockImplementation(((
      cmd: string,
      opts: any,
      cb: any,
    ) => {
      if (cmd === "git remote") cb(null, { stdout: "upstream\n", stderr: "" });
      else cb(new Error("'origin' does not appear to be a git repository"));
    }) as any);

    const result = await new GitDiagnosticRunner().checkHealth("/test");

    expect(result["git_reachability"].status).toBe(DiagnosticStatus.PASS);
    expect(result["git_reachability"].message).toContain(
      "No remote named origin",
    );
    expect(child_process.exec).toHaveBeenCalledTimes(1);
  });

  it("[error-handling] still fails when a configured origin cannot be reached", async () => {
    vi.mocked(child_process.exec).mockImplementation(((
      cmd: string,
      opts: any,
      cb: any,
    ) => {
      if (cmd === "git remote") cb(null, { stdout: "origin\n", stderr: "" });
      else cb(new Error("Could not read from remote repository"));
    }) as any);

    await expect(
      new GitDiagnosticRunner().checkHealth("/test"),
    ).rejects.toThrow(/Git remote reachability check failed/);
  });

  it("throws DocuviaError for timeout (err.killed)", async () => {
    vi.mocked(child_process.exec).mockImplementation(((
      cmd: string,
      opts: any,
      cb: any,
    ) => {
      const err = new Error("timeout") as any;
      err.killed = true;
      cb(err);
    }) as any);

    const runner = new GitDiagnosticRunner();
    await expect(runner.checkHealth("/test")).rejects.toThrow(
      /Git remote reachability check failed/,
    );
  });

  it("throws DocuviaError for general git error", async () => {
    vi.mocked(child_process.exec).mockImplementation(((
      cmd: string,
      opts: any,
      cb: any,
    ) => {
      cb(new Error("fatal: not a git repo"));
    }) as any);

    const runner = new GitDiagnosticRunner();
    await expect(runner.checkHealth("/test")).rejects.toThrow(
      /Git remote reachability check failed/,
    );
  });
});

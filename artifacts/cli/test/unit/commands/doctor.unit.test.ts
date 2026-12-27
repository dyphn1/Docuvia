import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import process from "process";
import { ui } from "../../../src/ui/wizard.js";
import { doctorCommand } from "../../../src/commands/doctor.js";
import { docuviaApi } from "@workspace/ui-core";
import * as fs from "fs/promises";
import { UI_MESSAGES } from "../../../src/constants/ui-messages.js";

vi.mock("fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs/promises")>();
  return {
    ...actual,
    stat: vi.fn(),
  };
});

vi.mock("../../../src/ui/wizard.js", () => ({
  ui: {
    header: vi.fn(),
    section: vi.fn(),
    table: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
  },
}));

vi.mock("@workspace/ui-core", () => ({
  docuviaApi: {
    doctor: vi.fn(),
  },
}));

const ENV_BASE_URL = "AI_DOCUVIA_INTEGRATIONS_OPENAI_BASE_URL";
const ENV_API_KEY = "AI_DOCUVIA_INTEGRATIONS_OPENAI_API_KEY";
const ENV_MODEL = "AI_DOCUVIA_MODEL";
const ENV_FAST_MODEL = "AI_DOCUVIA_FAST_MODEL";

describe("doctorCommand", () => {
  let originalBaseUrl: string | undefined;
  let originalApiKey: string | undefined;
  let originalModel: string | undefined;
  let originalFastModel: string | undefined;

  beforeEach(() => {
    process.exitCode = undefined;
    vi.clearAllMocks();

    vi.mocked(fs.stat).mockResolvedValue({ size: 100 } as any);

    // Isolate every test in this file from whatever the real ambient environment happens to have
    // set for these vars (T7's env-var read-through would otherwise leak real values into
    // unrelated tests' exact-object assertions).
    originalBaseUrl = process.env[ENV_BASE_URL];
    originalApiKey = process.env[ENV_API_KEY];
    originalModel = process.env[ENV_MODEL];
    originalFastModel = process.env[ENV_FAST_MODEL];
    delete process.env[ENV_BASE_URL];
    delete process.env[ENV_API_KEY];
    delete process.env[ENV_MODEL];
    delete process.env[ENV_FAST_MODEL];
  });

  afterEach(() => {
    vi.clearAllMocks();
    if (originalBaseUrl === undefined) delete process.env[ENV_BASE_URL];
    else process.env[ENV_BASE_URL] = originalBaseUrl;
    if (originalApiKey === undefined) delete process.env[ENV_API_KEY];
    else process.env[ENV_API_KEY] = originalApiKey;
    if (originalModel === undefined) delete process.env[ENV_MODEL];
    else process.env[ENV_MODEL] = originalModel;
    if (originalFastModel === undefined) delete process.env[ENV_FAST_MODEL];
    else process.env[ENV_FAST_MODEL] = originalFastModel;
  });

  it("should run diagnostics and succeed when all checks pass", async () => {
    vi.mocked(docuviaApi.doctor).mockResolvedValue({
      allPassed: true,
      diagnostics: {
        sqlite_integrity: { status: "pass", message: "DB pass" },
        git_reachability: { status: "pass", message: "Git pass" },
        logs: { status: "pass", message: "Logs pass" },
      },
    });

    await doctorCommand(process.cwd());

    expect(docuviaApi.doctor).toHaveBeenCalled();
    // One section + table per category the diagnostics fall into.
    expect(ui.section).toHaveBeenCalledWith(
      UI_MESSAGES.DOCTOR_CATEGORY_DATABASE,
    );
    expect(ui.section).toHaveBeenCalledWith(UI_MESSAGES.DOCTOR_CATEGORY_GIT);
    expect(ui.section).toHaveBeenCalledWith(UI_MESSAGES.DOCTOR_CATEGORY_LOGS);
    expect(ui.table).toHaveBeenCalledWith(
      expect.anything(),
      expect.arrayContaining([["sqlite_integrity", "✓ PASS", "DB pass", ""]]),
    );
    expect(ui.table).toHaveBeenCalledWith(
      expect.anything(),
      expect.arrayContaining([["git_reachability", "✓ PASS", "Git pass", ""]]),
    );
    expect(ui.success).toHaveBeenCalledWith(
      expect.stringContaining("3/3 checks passed"),
    );
    expect(process.exitCode).toBeUndefined();
  });

  it("should fail when docuviaApi.doctor returns failures", async () => {
    vi.mocked(docuviaApi.doctor).mockResolvedValue({
      allPassed: false,
      diagnostics: {
        sqlite_integrity: { status: "pass", message: "DB pass" },
        git_reachability: {
          status: "fail",
          message: "Git timeout",
          suggestion: "Check DNS",
        },
        logs: { status: "pass", message: "Logs pass" },
      },
    });

    await doctorCommand(process.cwd());

    expect(ui.table).toHaveBeenCalledWith(
      expect.anything(),
      expect.arrayContaining([
        ["git_reachability", "✗ FAIL", "Git timeout", "Check DNS"],
      ]),
    );
    expect(ui.error).toHaveBeenCalledWith(
      expect.stringContaining("2/3 checks passed"),
    );
    expect(ui.info).not.toHaveBeenCalledWith(UI_MESSAGES.DOCTOR_FIX_HINT);
    expect(process.exitCode).toBe(1);
  });

  it("[positive] offers --fix only when a failed check can be repaired by it (#689)", async () => {
    vi.mocked(docuviaApi.doctor).mockResolvedValue({
      allPassed: false,
      diagnostics: {
        git_hook: {
          status: "fail",
          message: "old hook",
          suggestion: "run `docuvia doctor --fix` to upgrade the hook",
        },
      },
    });
    await doctorCommand(process.cwd());
    expect(ui.info).toHaveBeenCalledWith(UI_MESSAGES.DOCTOR_FIX_HINT);
  });

  it("should catch and report thrown errors from docuviaApi", async () => {
    vi.mocked(docuviaApi.doctor).mockRejectedValue(
      new Error("Workflow crashed"),
    );

    await doctorCommand(process.cwd());

    expect(ui.error).toHaveBeenCalledWith(
      expect.stringContaining("Doctor failed: Workflow crashed"),
    );
    expect(process.exitCode).toBe(1);
  });
});

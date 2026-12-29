import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import { TestSandbox } from "../support/sandbox.js";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";

const packageJson = JSON.parse(
  readFileSync(resolve(__dirname, "../../package.json"), "utf-8"),
) as { version: string };

describe("docuvia --help / -h / --version / -v", () => {
  let sandbox: TestSandbox;

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({ initGit: true });
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await sandbox.teardown();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "prints usage and exits 0 for --help",
    async () => {
      const result = await sandbox.runCli(["--help"]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("Usage:");
      expect(result.stdout).toContain("docuvia init");
      expect(result.stdout).toContain("docuvia doctor");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "prints usage and exits 0 for -h",
    async () => {
      const result = await sandbox.runCli(["-h"]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("Usage:");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "prints the installed version and exits 0 for --version",
    async () => {
      const result = await sandbox.runCli(["--version"]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout.trim()).toBe(packageJson.version);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "prints the installed version and exits 0 for -v",
    async () => {
      const result = await sandbox.runCli(["-v"]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout.trim()).toBe(packageJson.version);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "prints that command's flags and exits 0 for `docuvia <command> --help`, without running the command",
    async () => {
      const result = await sandbox.runCli(["status", "--help"]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("docuvia status");
      expect(result.stdout).not.toContain("Docuvia Status");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "prints usage and exits 0 without any argument",
    async () => {
      const result = await sandbox.runCli([]);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("Usage:");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "still exits 1 with usage for a genuinely unknown command",
    async () => {
      // Every object has a member of the second and third name.
      for (const command of ["not-a-real-command", "toString", "__proto__"]) {
        const result = await sandbox.runCli([command], { reject: false });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("Unknown command");
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

describe("docuvia --interactive / -i (IFCE-004 opt-in)", () => {
  let sandbox: TestSandbox;

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({ initGit: true });
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await sandbox.teardown();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "fails fast (does not hang) instead of launching the wizard when -i has no usable TTY behind it",
    async () => {
      const result = await sandbox.runCli(["-i"], { reject: false });

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("--interactive requires a real terminal");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "warns and still completes non-interactively when a command's -i has no usable TTY behind it (regression: must not hang)",
    async () => {
      const result = await sandbox.runCli(["query", "hello", "-i"], {
        reject: false,
      });

      expect(result.stderr).toContain("--interactive was requested");
      expect(result.stderr).toContain("continuing non-interactively");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issue #771 `init -i` wrote every integration when nobody could choose
  it(
    "[error-handling] init -i writes nothing when nobody can be asked",
    async () => {
      const result = await sandbox.runCli(["init", "-i"], { reject: false });

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("Nothing was written");
      for (const file of [".docuvia", ".claude", ".cursor", "AGENTS.md"]) {
        expect(existsSync(resolve(sandbox.dir, file))).toBe(false);
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each(["clean", "uninstall"])(
    "[error-handling] %s -i deletes nothing when nobody can be asked",
    async (command) => {
      await sandbox.runCli(["init", "--platform="]);
      const result = await sandbox.runCli([command, "-i"], { reject: false });

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("Nothing was deleted");
      expect(existsSync(resolve(sandbox.dir, ".docuvia/local.db"))).toBe(true);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "never prompts and completes normally without -i, even though this suite's execa child has no TTY either",
    async () => {
      const result = await sandbox.runCli(["status"]);

      expect(result.exitCode).toBe(0);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

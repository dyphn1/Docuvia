import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinoBackedLogger } from "../../../src/logging/create-logger.js";

// TDD-SOURCE: #817, a warning in the middle of `init` was one line of JSON
describe("what a warning looks like on the terminal", () => {
  let written: string;
  beforeEach(() => {
    written = "";
    vi.stubEnv("LOG_LEVEL", "");
    vi.stubEnv("DOCUVIA_PRETTY_LOGS", "");
    vi.spyOn(process.stderr, "write").mockImplementation((text) => {
      written += String(text);
      return true;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("[happy] is a sentence with its cause, and progress stays off the terminal", () => {
    const logger = createPinoBackedLogger();
    logger.info("Reading files");
    logger.debug("Details");
    logger.warn("The snapshot was not packed", { error: "disk full", n: 1 });
    expect(written).toBe("Warning: The snapshot was not packed (disk full)\n");
  });

  it("[error-handling] an error names its cause without a stack", () => {
    createPinoBackedLogger().error("It stopped", {
      error: new Error("no access"),
    });
    expect(written).toBe("Error: It stopped (no access)\n");
  });

  it("[invalid-input] a level that does not exist is named, and logging goes on", () => {
    vi.stubEnv("LOG_LEVEL", "loud");
    createPinoBackedLogger();
    expect(written).toContain('Ignoring LOG_LEVEL="loud"');
  });
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { probeDocuviaResolvable } from "./git-hook-resolvability.js";

// TDD-SOURCE: issue #764 `init` and `doctor` did not look on the PATH, where the hook looks
describe("probeDocuviaResolvable()", () => {
  let dir: string;
  const putDocuvia = (folder: string) => {
    const full = path.join(dir, folder);
    fs.mkdirSync(full, { recursive: true });
    fs.writeFileSync(path.join(full, "docuvia"), "#!/bin/sh\n", {
      mode: 0o755,
    });
    // Only this folder, so that `npx` is not there either.
    vi.stubEnv("PATH", full);
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-resolvable-"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("[happy] finds a docuvia on the PATH", async () => {
    putDocuvia("tool");
    expect(await probeDocuviaResolvable(dir)).toBe(true);
  });

  it("[boundary] not for a hook that only asks npx", async () => {
    putDocuvia("tool");
    expect(await probeDocuviaResolvable(dir, { onPath: false })).toBe(false);
  });

  it("[boundary] ignores a folder that npx puts on the PATH for the running command", async () => {
    putDocuvia("_npx/1a2b/node_modules/.bin");
    expect(await probeDocuviaResolvable(dir)).toBe(false);
  });

  it("[error-handling] answers no when not even npx is there", async () => {
    vi.stubEnv("PATH", dir);
    expect(await probeDocuviaResolvable(dir)).toBe(false);
  });

  it("[invalid-input] a folder with that name is no program", async () => {
    vi.stubEnv("PATH", dir);
    fs.mkdirSync(path.join(dir, "docuvia"));
    expect(await probeDocuviaResolvable(dir)).toBe(false);
  });

  // Windows has no such permission.
  it.skipIf(process.platform === "win32")(
    "[state-diff] a docuvia in the project counts once it is executable",
    async () => {
      putDocuvia("node_modules/.bin");
      const file = path.join(dir, "node_modules/.bin/docuvia");
      fs.chmodSync(file, 0o644);
      expect(await probeDocuviaResolvable(dir)).toBe(false);
      fs.chmodSync(file, 0o755);
      expect(await probeDocuviaResolvable(dir)).toBe(true);
    },
  );
});

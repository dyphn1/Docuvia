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
});

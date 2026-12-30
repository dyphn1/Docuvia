import { describe, expect, it, vi } from "vitest";
import type { ILogger } from "@workspace/contracts";
import { warnIfNewerSnapshot } from "./snapshot-version.js";

// TDD-SOURCE: STOR-006 (#799)

describe("warnIfNewerSnapshot()", () => {
  const isNewer = (metadata: unknown) =>
    warnIfNewerSnapshot(metadata, { warn: vi.fn() } as unknown as ILogger);

  it("[happy][boundary] knows its own version and older ones, and no later one", () => {
    const withCalls = (version: number) => ({
      snapshotVersion: 1,
      capabilities: { callResolutions: { version } },
    });
    expect([1, 2, 3].map((version) => isNewer(withCalls(version)))).toEqual([
      false,
      false,
      true,
    ]);
    expect(isNewer({ snapshotVersion: 2 })).toBe(true);
  });

  it("[state-diff] a section that this version does not know is newer", () => {
    const capabilities = { somethingNew: { version: 1 } };
    expect(isNewer({ snapshotVersion: 1, capabilities })).toBe(true);
  });

  it("[invalid-input][error-handling] broken metadata is not newer", () => {
    for (const broken of [
      undefined,
      null,
      "text",
      { snapshotVersion: "2" },
      { snapshotVersion: 1, capabilities: [{ version: 2 }] },
      { snapshotVersion: 1, capabilities: { callResolutions: null } },
    ]) {
      expect(isNewer(broken)).toBe(false);
    }
  });
});

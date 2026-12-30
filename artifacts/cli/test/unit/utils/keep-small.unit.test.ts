import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const MEMORY_LIMITS = new URL(
  "../../../src/utils/run-with-memory-limits.ts",
  import.meta.url,
).href;

/** In MB. Without the setting it was 16 to 63; with it up to 2.5, and once 8.25 during the
 *  full test run, when Node had just made the space smaller before the first look. */
const REAL_GROWTH = 12;

/** How much the space for short-lived data grows, in MB, while a program creates and drops data. */
function growth(setUp: string): number {
  const script = `
    import v8 from "node:v8";
    const { keepSmallWhileRunning } = await import(${JSON.stringify(MEMORY_LIMITS)});
    const size = () =>
      v8.getHeapSpaceStatistics().find((s) => s.space_name === "new_space").space_size / 1048576;
    const work = (count) => {
      let kept = [];
      for (let i = 0; i < count; i++) {
        kept.push({ data: new Array(20).fill(i) });
        if (kept.length > 60_000) kept = [];
      }
    };
    ${setUp}
    const before = size();
    work(1_500_000);
    console.log("MB=" + (size() - before));`;
  const { stdout, stderr } = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script],
    {
      encoding: "utf8",
      cwd: fileURLToPath(new URL("../../..", import.meta.url)),
    },
  );
  const grown = /MB=(-?[\d.]+)/.exec(stdout)?.[1];
  if (!grown) throw new Error(stderr);
  return Number(grown);
}

// TDD-SOURCE: the MCP server grew from 58 to 167 MB over 70 queries
describe("keepSmallWhileRunning", () => {
  it("[happy][stress] the space for short-lived data does not grow", () => {
    expect(growth("keepSmallWhileRunning();")).toBeLessThan(REAL_GROWTH);
  });

  it("[state-diff] without it, that space grows", () => {
    expect(growth("")).toBeGreaterThanOrEqual(REAL_GROWTH);
  });

  it("[boundary] calling it twice changes nothing", () => {
    expect(
      growth("keepSmallWhileRunning(); keepSmallWhileRunning();"),
    ).toBeLessThan(REAL_GROWTH);
  });

  it("[error-handling][invalid-input] a program that grew before the call stops there", () => {
    expect(growth("work(300_000); keepSmallWhileRunning();")).toBeLessThan(
      REAL_GROWTH,
    );
  });
});

import { spawnSync } from "node:child_process";
import * as nodeModule from "node:module";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSpinner, prepareSpinner } from "../../../src/ui/spinner.js";

const oraMock = vi.hoisted(() => vi.fn(() => ({ drawn: true })));
vi.mock("ora", () => ({ default: oraMock }));

describe("spinner", () => {
  const isTTY = process.stderr.isTTY;
  const lines: string[] = [];
  const capture = () =>
    vi.spyOn(process.stderr, "write").mockImplementation((text) => {
      lines.push(String(text));
      return true;
    });
  afterEach(() => {
    lines.length = 0;
    process.stderr.isTTY = isTTY;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("[happy] without a terminal it prints the first and the last text", async () => {
    process.stderr.isTTY = false;
    await prepareSpinner();
    capture();
    const spinner = createSpinner("Working").start();
    spinner.text = "Halfway";
    spinner.succeed();
    createSpinner("Other").start().fail("Broken");
    expect(lines).toEqual([
      "- Working\n",
      "✔ Halfway\n",
      "- Other\n",
      "✖ Broken\n",
    ]);
    expect(oraMock).not.toHaveBeenCalled();
  });

  it.each([
    ["CI", "true"],
    ["TERM", "dumb"],
  ])(
    "[boundary] it is not drawn on a terminal with %s=%s",
    async (key, value) => {
      process.stderr.isTTY = true;
      vi.stubEnv(key, value);
      await prepareSpinner();
      capture();
      createSpinner("Working").start().warn();
      expect(lines).toEqual(["- Working\n", "⚠ Working\n"]);
    },
  );

  it("[invalid-input] an empty text is printed as it is, and keeps the one before when none is given", async () => {
    process.stderr.isTTY = false;
    await prepareSpinner();
    capture();
    createSpinner("Working").start().succeed("");
    createSpinner("Working").succeed(undefined);
    expect(lines).toEqual(["- Working\n", "✔ \n", "✔ Working\n"]);
  });

  it("[error-handling] a failure after a success is still printed", async () => {
    process.stderr.isTTY = false;
    await prepareSpinner();
    capture();
    createSpinner("Working").succeed("Done").fail("Then broken");
    expect(lines).toEqual(["✔ Done\n", "✖ Then broken\n"]);
  });

  it("[state-diff] on a terminal the library draws it", async () => {
    process.stderr.isTTY = true;
    vi.stubEnv("CI", "");
    vi.stubEnv("TERM", "xterm");
    await prepareSpinner();
    expect(createSpinner("Working")).toEqual({ drawn: true });
  });
});

describe("what a command loads", () => {
  it("[stress] the start stays free of libraries that few commands need", () => {
    const cli = new URL("../../../src/cli.ts", import.meta.url).href;
    const script = `
      const { registerHooks } = await import("node:module");
      const seen = [];
      process.on("exit", () => console.log(seen.join("\\n")));
      registerHooks?.({ load(url, context, next) { seen.push(url); return next(url, context); } });
      process.argv[2] = "--version";
      await import(${JSON.stringify(cli)});`;
    const { stdout, stderr } = spawnSync(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", script],
      {
        encoding: "utf8",
        cwd: fileURLToPath(new URL("../../..", import.meta.url)),
      },
    );
    // Older versions of Node cannot list what they load.
    if ("registerHooks" in nodeModule)
      expect(stdout + stderr).toContain("src/ui/spinner.ts");
    expect(stdout).not.toMatch(
      /node_modules\/(@modelcontextprotocol|@inquirer|ora)\//,
    );
  });
});

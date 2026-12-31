import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import v8 from "node:v8";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui } from "../ui/wizard.js";
import {
  keepParsersSmall,
  runWithMemoryLimits,
} from "./run-with-memory-limits.js";

describe("runWithMemoryLimits()", () => {
  let dir: string;
  let exitCode: typeof process.exitCode;
  let listeners: Record<string, number>;
  const execArgv = process.execArgv;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "memory-limits-"));
    exitCode = process.exitCode;
    listeners = Object.fromEntries(
      ["SIGINT", "SIGTERM", "SIGHUP"].map((s) => [s, process.listenerCount(s)]),
    );
    process.execArgv = [];
    vi.stubEnv("NODE_OPTIONS", "");
    vi.stubEnv("DOCUVIA_MEMORY_LIMITED", "");
    vi.spyOn(ui, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    process.exitCode = exitCode;
    process.execArgv = execArgv;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** Runs `body` as the command; every start of it adds its Node options and arguments to a log. */
  const run = async (body: string) => {
    const script = path.join(dir, "command.cjs");
    const log = path.join(dir, "log.jsonl");
    fs.writeFileSync(
      script,
      `const limited = process.execArgv.some((o) => o.includes("old-space"));
       require("fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify([...process.execArgv, ...process.argv.slice(2)]) + "\\n");
       ${body}`,
    );
    const done = await runWithMemoryLimits([script, "init", "a b"]);
    const starts = fs.existsSync(log)
      ? fs
          .readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l))
      : [];
    return { done, starts };
  };
  const first = ["--max-semi-space-size=8", "--max-old-space-size=1024"];

  it.each([0, 1])(
    "[happy] runs the command once with limits and passes on exit code %i",
    async (code) => {
      const { done, starts } = await run(`process.exit(${code})`);
      expect(done).toBe(true);
      expect(process.exitCode).toBe(code);
      expect(starts).toEqual([[...first, "init", "a b"]]);
      expect(ui.warn).not.toHaveBeenCalled();
    },
  );

  it("[error-handling] starts over with a wider limit when memory runs out", async () => {
    const { starts } = await run("process.exit(limited ? 134 : 0)");
    expect(process.exitCode).toBe(0);
    expect(starts).toEqual([
      [...first, "init", "a b"],
      ["--max-semi-space-size=8", "init", "a b"],
    ]);
    expect(ui.warn).toHaveBeenCalledTimes(1);
  });

  it("[state-transition] starts over in silence when the command asks for a wider limit", async () => {
    const { starts } = await run("process.exit(limited ? 75 : 0)");
    expect(process.exitCode).toBe(0);
    expect(starts).toHaveLength(2);
    expect(ui.warn).not.toHaveBeenCalled();
  });

  it("[concurrency] clears the lock of the process that ran out of memory, and no other (#688)", async () => {
    const lock = path.join(dir, ".docuvia", "init.lock");
    fs.mkdirSync(path.dirname(lock));
    const previous = process.cwd();
    process.chdir(dir);
    try {
      const write = `require("fs").writeFileSync(${JSON.stringify(lock)}`;
      const seen = JSON.stringify(path.join(dir, "seen"));
      await run(
        `if (limited) { ${write}, String(process.pid)); process.exit(134); }
         require("fs").writeFileSync(${seen}, String(require("fs").existsSync(${JSON.stringify(lock)})));`,
      );
      expect(fs.readFileSync(path.join(dir, "seen"), "utf8")).toBe("false");

      await run(`${write}, "1"); process.exit(1)`);
      expect(fs.readFileSync(lock, "utf8")).toBe("1");
    } finally {
      process.chdir(previous);
    }
  });

  it("[stress] reports the failure when even the wider limit is not enough", async () => {
    const { starts } = await run("process.exit(134)");
    expect(process.exitCode).toBe(134);
    expect(starts).toHaveLength(2);
  });

  it.each([
    ["DOCUVIA_MEMORY_LIMITED", "1"],
    ["NODE_OPTIONS", "--max-old-space-size=8192"],
    ["NODE_OPTIONS", "--max_old_space_size=8192"],
    ["NODE_OPTIONS", "--inspect"],
  ])(
    "[boundary] leaves the work to the caller with %s=%s",
    async (name, value) => {
      vi.stubEnv(name, value);
      const { done, starts } = await run("");
      expect(done).toBe(false);
      expect(starts).toEqual([]);
    },
  );

  // Windows has no signals: a process that is told to stop just ends.
  it.skipIf(process.platform === "win32").each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const)(
    "[state-diff] passes %s on, reports %i and does not start over",
    async (signal, code) => {
      const ready = path.join(dir, "ready");
      const timer = setInterval(() => {
        if (!fs.existsSync(ready)) return;
        clearInterval(timer);
        process.emit(signal, signal);
      }, 20);
      const { starts } = await run(
        `require("fs").writeFileSync(${JSON.stringify(ready)}, ""); setTimeout(() => process.exit(134), 20000);`,
      );
      expect(process.exitCode).toBe(code);
      expect(starts).toHaveLength(1);
      expect(process.listenerCount(signal)).toBe(listeners[signal]);
    },
    30_000,
  );

  it("[invalid-input] leaves the work to the caller when no process can be started", async () => {
    const execPath = process.execPath;
    process.execPath = path.join(dir, "missing-node");
    try {
      expect(await runWithMemoryLimits(["x"])).toBe(false);
    } finally {
      process.execPath = execPath;
    }
  });
});

/** `(func (export "f") (param i32) (result i32))` that counts its argument down to zero. */
const COUNT_DOWN = [
  0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 6, 1, 0x60, 1, 0x7f, 1, 0x7f, 3, 2, 1, 0,
  7, 5, 1, 1, 0x66, 0, 0, 10, 18, 1, 16, 0, 3, 0x40, 0x20, 0, 0x41, 1, 0x6b,
  0x22, 0, 0x0d, 0, 0x0b, 0x20, 0, 0x0b,
];

type CountDown = (from: number) => number;

/** The types of Node have no values for WebAssembly. */
const { Module, Instance } = (
  globalThis as unknown as {
    WebAssembly: {
      Module: new (bytes: Uint8Array) => object;
      Instance: new (module: object) => { exports: { f: CountDown } };
    };
  }
).WebAssembly;

/** V8 shares the code of equal modules, so `id` makes each one different. */
function load(id: number): CountDown {
  const bytes = new Uint8Array([...COUNT_DOWN, 0, 3, 1, 0x61, id]);
  return new Instance(new Module(bytes)).exports.f;
}

async function isOptimizedAfterUse(countDown: CountDown): Promise<boolean> {
  v8.setFlagsFromString("--allow-natives-syntax");
  const isOptimized = new Function("f", "return %IsTurboFanFunction(f)");
  for (let round = 0; round < 40; round++) {
    countDown(1_000_000);
    if (isOptimized(countDown)) return true;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return false;
}

describe("keepParsersSmall()", () => {
  it("[state-diff] stops V8 from optimizing WASM that runs a lot (#686)", async () => {
    // Without the call V8 does optimize, so the second answer means something.
    expect(await isOptimizedAfterUse(load(1))).toBe(true);
    keepParsersSmall();
    expect(await isOptimizedAfterUse(load(2))).toBe(false);
  });
});

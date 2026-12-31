import { spawn } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { TOKENS, type DiscoveryResult } from "@workspace/contracts";
import os from "node:os";
import process from "node:process";
import v8 from "node:v8";
import { ui } from "../ui/wizard.js";
import { UI_MESSAGES } from "../constants/ui-messages.js";
import { removeInitLockOf } from "./init-command-lock.js";

/** Set for the process that already runs with limits. */
const LIMITED_ENV_VAR = "DOCUVIA_MEMORY_LIMITED";
/** The user chose a limit, or a debugger waits for the process that does the work. */
const LEAVE_ALONE =
  /max[-_](?:old[-_]space|semi[-_]space|heap)[-_]size|--inspect/;
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
/** Node collects garbage late when memory is plentiful: these cut the peak of `init` by 23-40%
 *  without making it slower (#624). They only work when Node starts with them. */
const SMALL_YOUNG_SPACE = "--max-semi-space-size=8";
const LIMITS = [
  [SMALL_YOUNG_SPACE, "--max-old-space-size=1024"],
  // A very large project needs more than the first limit; Node's own limit applies here.
  [SMALL_YOUNG_SPACE],
];
/** 128 + SIGABRT, and what Node reports on Windows as well. */
const ABORT_EXIT_CODE = 134;
const RESTART_EXIT_CODE = 75;
/** 128 + SIGINT. */
const STOPPED_EXIT_CODE = 130;
const FIRST_PASS = "1";
const WIDE_PASS = "2";
// The measured VS Code run reached the 1 GiB limit during parsing.
const LARGE_FILE_COUNT = 5000;
const LARGE_SOURCE_LENGTH = 64 * 1024 * 1024;

function requestWiderHeap(event: unknown) {
  const request = event as Pick<DiscoveryResult, "filesToParse" | "restart">;
  if (
    request.filesToParse.length >= LARGE_FILE_COUNT &&
    request.filesToParse.reduce((sum, file) => sum + file.code.length, 0) >=
      LARGE_SOURCE_LENGTH
  )
    request.restart = () => process.exit(RESTART_EXIT_CODE);
}

interface Outcome {
  code: number;
  /** The user stopped the command, so it must not start again. */
  stopped: boolean;
}

function exitCodeOf(code: number | null, signal: NodeJS.Signals | null) {
  return code ?? 128 + (signal ? os.constants.signals[signal] : 0);
}

/** Resolves to `undefined` when no process could be started. */
function runOnce(
  limits: string[],
  command: string[],
): Promise<Outcome | undefined> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [...process.execArgv, ...limits, ...command],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          [LIMITED_ENV_VAR]: limits === LIMITS[0] ? FIRST_PASS : WIDE_PASS,
        },
        windowsHide: true,
      },
    );
    let stopped = false;
    // The terminal may have told the child already, but a signal to this process alone has not.
    const stop = (signal: NodeJS.Signals) => {
      stopped = true;
      child.kill(signal);
    };
    const settle = (outcome: Outcome | undefined) => {
      for (const signal of STOP_SIGNALS) process.off(signal, stop);
      resolve(outcome);
    };
    for (const signal of STOP_SIGNALS) process.on(signal, stop);
    // Also emitted when a signal cannot be delivered; the child then still ends by itself.
    child.on("error", () => {
      if (child.pid === undefined) settle(undefined);
    });
    child.once("exit", (code, signal) => {
      const outcome = { code: exitCodeOf(code, signal), stopped };
      // Otherwise the next run waits for the lock of a process that is gone (#688).
      removeInitLockOf(child.pid!, process.cwd()).then(
        () => settle(outcome),
        () => settle(outcome),
      );
    });
  });
}

function listenForDiscovery() {
  if (
    process.env[LIMITED_ENV_VAR] === FIRST_PASS &&
    process.execArgv.includes(LIMITS[0][1])
  ) {
    channel(TOKENS.FileDiscovery).subscribe(requestWiderHeap);
  }
}

function mustLeaveAlone(): boolean {
  return [...process.execArgv, process.env.NODE_OPTIONS ?? ""].some((option) =>
    LEAVE_ALONE.test(option),
  );
}

function needsWiderLimit({ code, stopped }: Outcome, limits: string[]) {
  if (stopped || limits === LIMITS[LIMITS.length - 1]) return false;
  if (code === ABORT_EXIT_CODE) ui.warn(UI_MESSAGES.MEMORY_LIMIT_REACHED);
  return code === ABORT_EXIT_CODE || code === RESTART_EXIT_CODE;
}

/**
 * Runs this command again in a process with memory limits, and once more with a wider limit when
 * it aborts, which is how Node ends when memory runs out. Starting over is safe because `init`
 * rebuilds a graph that was not finished (#672). Resolves to `false` when the caller should do the
 * work itself: it already is that process, the user started Node with options that would be
 * changed, or no process could be started.
 */
export async function runWithMemoryLimits(
  command: string[] = process.argv.slice(1),
): Promise<boolean> {
  listenForDiscovery();
  if (process.env[LIMITED_ENV_VAR] || mustLeaveAlone()) return false;

  for (const limits of LIMITS) {
    const outcome = await runOnce(limits, command);
    if (!outcome) return false;
    if (needsWiderLimit(outcome, limits)) continue;
    // Only a message between the two processes, never the result of the command.
    process.exitCode =
      outcome.code === RESTART_EXIT_CODE ? STOPPED_EXIT_CODE : outcome.code;
    break;
  }
  return true;
}

/**
 * Keeps V8 from compiling the language parsers (WASM) a second time with its optimizing compiler.
 * That took over 1 GB for the large grammars (TypeScript, C, C++), even to analyze one file, and
 * did not make it faster (#686). Must run before the first parser loads. V8 needs both options:
 * with one of them it still optimizes.
 */
export function keepParsersSmall(): void {
  v8.setFlagsFromString("--no-wasm-dynamic-tiering");
  v8.setFlagsFromString("--no-wasm-tier-up");
}

/**
 * With plenty of memory Node lets the space for short-lived data grow: the server went from 58 to
 * 167 MB over 70 queries, and `snapshot` needs 378 MB instead of 249, without being faster. Unlike
 * the size of that space, its growth can still be stopped after the start.
 */
export function keepSmallWhileRunning(): void {
  v8.setFlagsFromString("--semi-space-growth-factor=1");
}

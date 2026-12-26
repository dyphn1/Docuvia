import { spawn } from "node:child_process";
import process from "node:process";
import { ui } from "../ui/wizard.js";
import { UI_MESSAGES } from "../constants/ui-messages.js";

/** Set for the process that already runs with limits. */
const LIMITED_ENV_VAR = "DOCUVIA_MEMORY_LIMITED";
const USER_LIMIT = /max[-_](?:old[-_]space|semi[-_]space|heap)[-_]size/;
/** Node collects garbage late when memory is plentiful: these cut the peak of `init` by 23-40%
 *  without making it slower (#624). They only work when Node starts with them. */
const SMALL_YOUNG_SPACE = "--max-semi-space-size=8";
const LIMITS = [
  [SMALL_YOUNG_SPACE, "--max-old-space-size=1024"],
  // A very large project needs more than the first limit; Node's own limit applies here.
  [SMALL_YOUNG_SPACE],
];
/** What Node exits with when the heap limit is reached, where that is not reported as a signal. */
const ABORT_EXIT_CODE = 134;

interface Outcome {
  code: number | null;
  signal: NodeJS.Signals | null;
}

function runOnce(limits: string[], command: string[]): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [...process.execArgv, ...limits, ...command],
      {
        stdio: "inherit",
        env: { ...process.env, [LIMITED_ENV_VAR]: "1" },
        windowsHide: true,
      },
    );
    // Ctrl+C reaches the child as well, which then decides how to end.
    const ignore = () => {};
    const stop = () => child.kill();
    process.on("SIGINT", ignore);
    process.on("SIGTERM", stop);
    const settle = () => {
      process.off("SIGINT", ignore);
      process.off("SIGTERM", stop);
    };
    child.once("error", (error) => {
      settle();
      reject(error);
    });
    child.once("exit", (code, signal) => {
      settle();
      resolve({ code, signal });
    });
  });
}

function userChoseLimit(): boolean {
  return [...process.execArgv, process.env.NODE_OPTIONS ?? ""].some((option) =>
    USER_LIMIT.test(option),
  );
}

function ranOutOfMemory({ code, signal }: Outcome): boolean {
  return signal === "SIGABRT" || code === ABORT_EXIT_CODE;
}

/**
 * Runs this command again in a process with memory limits, and once more with a wider limit when
 * it runs out of memory. Resolves to `false` when the caller should do the work itself: it already
 * is that process, the user chose a limit, or no process could be started.
 */
export async function runWithMemoryLimits(
  command: string[] = process.argv.slice(1),
): Promise<boolean> {
  if (process.env[LIMITED_ENV_VAR] || userChoseLimit()) return false;

  for (const [attempt, limits] of LIMITS.entries()) {
    let outcome: Outcome;
    try {
      outcome = await runOnce(limits, command);
    } catch {
      return false;
    }
    if (ranOutOfMemory(outcome) && attempt < LIMITS.length - 1) {
      ui.warn(UI_MESSAGES.MEMORY_LIMIT_REACHED);
      continue;
    }
    process.exitCode = outcome.code ?? ABORT_EXIT_CODE;
    return true;
  }
  return true;
}

import { accessSync, constants, existsSync, statSync } from "fs";
import * as path from "path";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

/** Short timeout for the live `npx --no-install docuvia` resolvability probe (doctor's T5 check,
 *  phase1-decision-integration.md §10d/§7c) -- mirrors `typescript-lsp-preflight.ts`'s
 *  `NPX_PROBE_TIMEOUT_MS` precedent: a cheap liveness check, not the real command, so it must
 *  fail fast rather than hang `doctor`. */
const NPX_PROBE_TIMEOUT_MS = 15_000;

const NPX_COMMAND = "npx";
const NPX_NO_INSTALL_FLAG = "--no-install";
const DOCUVIA_PACKAGE_NAME = "docuvia";

/** Windows npm-generated shim extensions for a `node_modules/.bin` entry, tried in order; POSIX
 *  systems only ever produce the extension-less shell shim. Mirrors
 *  `lsp-binary-resolver-strategies.ts`'s `WINDOWS_BIN_EXTENSIONS`. */
const WINDOWS_BIN_EXTENSIONS = [".cmd", ".CMD", ".exe", ""];

/** A stable marker string that only appears in Docuvia's own CLI usage output (`getUsageText()`'s
 *  `docuvia doctor` line, `artifacts/cli/src/constants/cli-commands.ts`) -- distinguishes "docuvia
 *  ran and printed its usage banner because no subcommand was given" from "npx couldn't resolve
 *  the package at all," both of which can share the same nonzero exit code. */
const DOCUVIA_CLI_OUTPUT_MARKER = "docuvia doctor";

function hasLocalDocuviaBinary(workspaceRoot: string): boolean {
  const binDir = path.join(workspaceRoot, "node_modules", ".bin");
  const candidates =
    process.platform === "win32"
      ? WINDOWS_BIN_EXTENSIONS.map((ext) => `${DOCUVIA_PACKAGE_NAME}${ext}`)
      : [DOCUVIA_PACKAGE_NAME];
  return candidates.some((candidate) =>
    existsSync(path.join(binDir, candidate)),
  );
}

/** Extracts whatever combined stdout/stderr text is available off a resolved or rejected
 *  `execFile` outcome -- `npx --no-install docuvia` (no subcommand) prints its usage banner and
 *  exits 1, so the marker check must inspect output on the rejection path too, not just success. */
function extractCombinedOutput(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const { stdout, stderr } = result as { stdout?: string; stderr?: string };
  return `${stdout ?? ""}${stderr ?? ""}`;
}

const isWindows = process.platform === "win32";

/** Whether the `sh` of a hook finds `docuvia` on the PATH. Folders that npm and npx add only for
 *  the command that runs now do not count: Git does not have them. */
function isOnPath(): boolean {
  const names = isWindows ? ["docuvia", "docuvia.exe"] : ["docuvia"];
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter((dir) => dir && !/[\\/]node_modules[\\/]\.bin[\\/]?$/.test(dir))
    .some((dir) => names.some((name) => isExecutable(path.join(dir, name))));
}

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

async function probeNpxDocuviaResolvable(
  workspaceRoot: string,
): Promise<boolean> {
  try {
    const args = [NPX_NO_INSTALL_FLAG, DOCUVIA_PACKAGE_NAME];
    // Windows has `npx.cmd`, which only a shell can start. Node warns about a shell with separate
    // arguments (DEP0190), so they are part of the command there.
    const result = await execFileAsync(
      isWindows ? [NPX_COMMAND, ...args].join(" ") : NPX_COMMAND,
      isWindows ? [] : args,
      {
        cwd: workspaceRoot,
        timeout: NPX_PROBE_TIMEOUT_MS,
        shell: isWindows,
      },
    );
    return extractCombinedOutput(result).includes(DOCUVIA_CLI_OUTPUT_MARKER);
  } catch (err) {
    return extractCombinedOutput(err).includes(DOCUVIA_CLI_OUTPUT_MARKER);
  }
}

/**
 * `doctor`'s T5 resolvability probe (phase1-decision-integration.md §10d/§7c): determines whether
 * `docuvia` itself would actually resolve if the post-commit hook fired right now. Mirrors
 * `resolveNpmNpxBinary`'s two-tier strategy (§8b precedent,
 * `lib/core/src/lsp/lsp-binary-resolver-strategies.ts`):
 * a provably-present local `node_modules/.bin/docuvia` binary short-circuits to `true`, and so does
 * one on the PATH, unless `onPath` is false because the installed hook does not look there; otherwise
 * a live, short-timeout `npx --no-install docuvia` probe classifies resolvability by inspecting
 * the captured combined stdout+stderr for a stable Docuvia-CLI marker -- not the exit code alone
 * (both "npx couldn't resolve the package" and "docuvia ran and printed usage because no command
 * was given" can share the same nonzero exit code). Never throws.
 */
export async function probeDocuviaResolvable(
  workspaceRoot: string,
  { onPath = true }: { onPath?: boolean } = {},
): Promise<boolean> {
  if (hasLocalDocuviaBinary(workspaceRoot)) return true;
  if (onPath && isOnPath()) return true;
  return probeNpxDocuviaResolvable(workspaceRoot);
}

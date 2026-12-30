import {
  docuviaFactory,
  Logger,
  TOKENS,
  type LogEvent,
} from "@workspace/contracts";
import { CLI_COMMANDS, type CliCommand } from "../constants/cli-commands.js";
import { CLI_FLAGS, CLI_OUTPUT_FORMATS } from "../constants/cli-flags.js";
import type { ArgParser } from "../utils/arg-parser.js";

/** The commands that use or replace the shared graph. */
const SNAPSHOT_COMMANDS: ReadonlySet<CliCommand> = new Set([
  CLI_COMMANDS.INIT,
  CLI_COMMANDS.STATUS,
  CLI_COMMANDS.DOCTOR,
  CLI_COMMANDS.SYNC_KNOWLEDGE,
  CLI_COMMANDS.HYDRATE,
  CLI_COMMANDS.SNAPSHOT,
  CLI_COMMANDS.ANALYZE,
  CLI_COMMANDS.QUERY,
  CLI_COMMANDS.IMPACT,
  CLI_COMMANDS.REVIEW,
]);

/** The process runs one command, and each warning is worth saying once. */
const messages = new Set<string>();
let isJson = false;
let isInResult = false;

/** True when the event was a warning about a newer snapshot, which needs no other output. */
export function handleVersionWarning(event: LogEvent): boolean {
  if (!event.context?.futureSnapshot) return false;
  if (!messages.has(event.message)) {
    messages.add(event.message);
    if (!isJson) print(event.message);
  }
  return true;
}

function print(message: string): void {
  process.stderr.write(`Warning: ${message}\n`);
}

/** The JSON of a result; with a newer snapshot, `versionWarnings` says what was not used. */
export function versionedJson(result: object | null | undefined): string {
  isInResult ||= Boolean(result);
  return JSON.stringify(
    result && messages.size > 0
      ? { ...result, versionWarnings: [...messages] }
      : result,
    null,
    2,
  );
}

export async function withVersionWarnings(
  command: CliCommand,
  parser: ArgParser,
  cwd: string,
  run: () => Promise<void>,
): Promise<void> {
  isJson = parser.getFlagValue(CLI_FLAGS.FORMAT) === CLI_OUTPUT_FORMATS.JSON;
  const isShared =
    SNAPSHOT_COMMANDS.has(command) && !parser.hasFlag(CLI_FLAGS.SKIP_GIT);
  if (isShared) await inspect(cwd);
  try {
    await run();
    // The remote can have brought a newer one.
    if (command === CLI_COMMANDS.SYNC_KNOWLEDGE) await inspect(cwd);
  } finally {
    // Not every command, and no failed one, has a JSON result to carry them.
    if (isJson && !isInResult) messages.forEach(print);
  }
}

async function inspect(cwd: string): Promise<void> {
  const logger = new Logger();
  logger.onLog(handleVersionWarning);
  const git = docuviaFactory.resolve(TOKENS.KnowledgeGitService, { logger });
  await git.checkSnapshotVersion?.(cwd);
}

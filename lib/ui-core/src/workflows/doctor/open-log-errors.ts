import { ANALYZE_EVENTS } from "../analyze/analyze-messages.js";

const ERROR_LEVEL = 50;

interface LogEntry {
  /** In the logs of the commands. */
  ts?: string;
  /** In milliseconds, in the logs of the hooks. */
  time?: number;
  event?: string;
  level?: number;
  file?: string;
  retryable?: boolean;
  zeroProgressWatchdogTripped?: boolean;
}

export interface OpenError {
  /** In milliseconds; `NaN` when the entry does not say. */
  at: number;
  /** A file that the language server step gave up. It is tried again only after a change. */
  file?: string;
}

interface Found {
  entry: LogEntry;
  run: number;
  isGivenUp: boolean;
}

function parseLog(log: string): LogEntry[] {
  return log.split("\n").flatMap((line) => {
    try {
      const entry: unknown = JSON.parse(line);
      return entry && typeof entry === "object" ? [entry] : [];
    } catch {
      return []; // Hooks also write plain text there.
    }
  });
}

const timeOf = ({ ts, time }: LogEntry) =>
  ts ? Date.parse(ts) : (time ?? NaN);
const isFileFailure = ({ event }: LogEntry) =>
  event === ANALYZE_EVENTS.TIER_B_FILE_FAILED;
const isLspStep = ({ event }: LogEntry) =>
  typeof event === "string" && event.startsWith("analyze.tierB.");

/** What is left when a run of the language server step reached its end. It tried everything again
 *  that was waiting, but not the files that an earlier run gave up. */
function settle(
  open: readonly Found[],
  end: LogEntry,
  run: number,
  isFullRun: boolean,
): Found[] {
  return open
    .filter(
      (found) =>
        found.run === run ||
        !isLspStep(found.entry) ||
        (found.isGivenUp && !isFullRun),
    )
    .map((found) => ({
      ...found,
      isGivenUp:
        found.isGivenUp ||
        (!!end.zeroProgressWatchdogTripped && isFileFailure(found.entry)),
    }));
}

/** An error replaces an earlier one about the same file. */
function addError(open: readonly Found[], entry: LogEntry, run: number) {
  const isFailure = isFileFailure(entry);
  return [
    ...open.filter(
      (found) =>
        !isFailure ||
        !isFileFailure(found.entry) ||
        found.entry.file !== entry.file,
    ),
    { entry, run, isGivenUp: isFailure && entry.retryable === false },
  ];
}

function withoutSettled(entries: readonly LogEntry[]): Found[] {
  let open: Found[] = [];
  let run = 0;
  let isFullRun = false;
  for (const entry of entries) {
    switch (entry.event) {
      case ANALYZE_EVENTS.TIER_B_START:
        run++;
        isFullRun = false;
        break;
      case ANALYZE_EVENTS.TIER_B_FULL_RESYNC_QUEUED:
        isFullRun = true;
        break;
      case ANALYZE_EVENTS.TIER_B_SUMMARY:
      case ANALYZE_EVENTS.TIER_B_EMPTY_QUEUE:
        open = settle(open, entry, run, isFullRun);
    }
    if ((entry.level ?? 0) >= ERROR_LEVEL) open = addError(open, entry, run);
  }
  return open;
}

/** When the last analysis of all files that reached its end began; `NaN` without one. */
function lastFullAnalysis(entries: readonly LogEntry[]): number {
  let started = NaN;
  let finished = NaN;
  for (const entry of entries) {
    if (entry.event === ANALYZE_EVENTS.FULL_START) started = timeOf(entry);
    if (entry.event === ANALYZE_EVENTS.FULL_SUMMARY) finished = started;
  }
  return finished;
}

/** The errors in the logs that no later run has settled. What has no time stays open. */
export function findOpenErrors(logs: readonly string[]): OpenError[] {
  const parsed = logs.map(parseLog);
  const analyzedAt = Math.max(
    ...parsed.map(lastFullAnalysis).filter((time) => !Number.isNaN(time)),
  );
  return parsed
    .flatMap(withoutSettled)
    .filter(({ entry }) => isLspStep(entry) || !(timeOf(entry) < analyzedAt))
    .map(({ entry, isGivenUp }) => ({
      at: timeOf(entry),
      file: isGivenUp ? entry.file : undefined,
    }));
}

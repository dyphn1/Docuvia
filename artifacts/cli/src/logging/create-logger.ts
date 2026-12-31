import pino from "pino";
import { handleVersionWarning } from "./version-warnings.js";
import { createRequire } from "module";
import { Logger, LogLevels, type LogEvent } from "@workspace/contracts";

const require = createRequire(import.meta.url);

const PINO_PRETTY_MODULE_NAME = "pino-pretty";
const PINO_PRETTY_UNAVAILABLE_MESSAGE = `[docuvia] DOCUVIA_PRETTY_LOGS needs the package ${PINO_PRETTY_MODULE_NAME}, which is not installed; logs stay plain JSON.\n`;

/** Redacted regardless of nesting depth — auth/secret-shaped fields wherever they appear in log context. */
const PINO_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.Authorization",
  "*.authorization",
  "*.Authorization",
  "*.*.authorization",
  "*.*.Authorization",
  "password",
  "*.password",
  "*.*.password",
  "token",
  "*.token",
  "*.*.token",
  "apiKey",
  "*.apiKey",
  "*.*.apiKey",
  "OPENAI_API_KEY",
  "*.OPENAI_API_KEY",
  "*.*.OPENAI_API_KEY",
] as const;
const PINO_REDACT_CENSOR = "[REDACTED]";
const DOCUVIA_PRETTY_LOGS_ENABLED_VALUE = "1";

/**
 * Every destination writes to stderr (fd 2), never stdout — `docuvia mcp` uses stdout
 * exclusively for the MCP JSON-RPC stream (see `mcp/server.ts`'s own stderr-only ready
 * message), and a stray stdout write from any log level would corrupt that stream.
 */
function buildTransport() {
  const wantsPretty =
    process.env.DOCUVIA_PRETTY_LOGS === DOCUVIA_PRETTY_LOGS_ENABLED_VALUE;
  if (!wantsPretty) return undefined;
  try {
    // Resolve eagerly so a broken/unresolvable pino-pretty fails fast into the catch
    // below instead of surfacing asynchronously from inside pino's worker thread.
    require.resolve(PINO_PRETTY_MODULE_NAME);
    return {
      target: PINO_PRETTY_MODULE_NAME,
      options: { colorize: true, destination: 2 },
    };
  } catch {
    process.stderr.write(PINO_PRETTY_UNAVAILABLE_MESSAGE);
    return undefined;
  }
}

/** pino stops the whole program for a level it does not know. */
function resolveLevel(wanted: string | undefined): string {
  if (!wanted) return LogLevels.WARN;
  if (wanted === "silent" || wanted in pino.levels.values) return wanted;
  process.stderr.write(
    `Ignoring LOG_LEVEL="${wanted}". Use silent, ${Object.keys(pino.levels.values).join(", ")}.\n`,
  );
  return LogLevels.WARN;
}

/**
 * Presentation-layer log sink — see docs/gitbook/architecture/logging-architecture.md. Only
 * this layer reads `process.env` for logging config and owns the pino transport/formatting;
 * every other layer only ever sees the pure `ILogger` interface and emits structured events.
 */
export function createPinoBackedLogger(): Logger {
  const logger = new Logger();
  const isForPeople =
    !process.env.LOG_LEVEL &&
    process.env.DOCUVIA_PRETTY_LOGS !== DOCUVIA_PRETTY_LOGS_ENABLED_VALUE;
  logger.onLog(isForPeople ? printForPeople : createPinoSink());
  return logger;
}

/** Progress is on the spinner and in .docuvia/logs. A warning in JSON is easy to miss (#817). */
function printForPeople(event: LogEvent): void {
  if (handleVersionWarning(event)) return;
  if (event.level !== LogLevels.WARN && event.level !== LogLevels.ERROR) return;
  const name = event.level === LogLevels.WARN ? "Warning" : "Error";
  const { error } = event.context ?? {};
  const cause =
    error === undefined
      ? ""
      : ` (${error instanceof Error ? error.message : String(error)})`;
  process.stderr.write(`${name}: ${event.message}${cause}\n`);
}

function createPinoSink(): (event: LogEvent) => void {
  const transport = buildTransport();
  const pinoInstance = pino(
    {
      level: resolveLevel(process.env.LOG_LEVEL),
      redact: {
        paths: [...PINO_REDACT_PATHS],
        censor: PINO_REDACT_CENSOR,
      },
      transport,
    },
    // No transport -> plain JSON path: write directly to fd 2 (stderr) instead of pino's
    // stdout default.
    transport ? undefined : pino.destination(2),
  );

  return (event) => {
    if (handleVersionWarning(event)) return;
    pinoInstance[event.level](event.context ?? {}, event.message);
  };
}

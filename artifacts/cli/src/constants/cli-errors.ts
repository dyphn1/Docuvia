/** The command was called the wrong way; the person needs the usage, not a "fatal error". */
export class UsageError extends Error {}

export const CLI_ERROR_MESSAGES = {
  UNKNOWN_OPTIONS: (options: string) => `Unknown options provided: ${options}`,
  UNKNOWN_PLATFORMS: (unknown: string, known: string) =>
    `Unknown --platform value(s): ${unknown}. Available platforms: ${known}`,
  WORKSPACE_ROOT_EMPTY: "workspace root must not be empty",
  VALUE_REQUIRED: (flag: string) => `${flag} needs a value.`,
  NUMBER_REQUIRED: (flag: string, min: number, raw: string) =>
    `${flag} needs a whole number of at least ${min}, not "${raw}".`,
  UNKNOWN_CHOICE: (flag: string, raw: string, known: string) =>
    `Unknown ${flag} value: ${raw}. Available: ${known}`,
  SEE_HELP: (command: string) =>
    `Run \`docuvia ${command} --help\` for the usage.`,
  FILE_UNREADABLE: (flag: string, file: string) =>
    `The file given with ${flag} could not be read: ${file}`,
  FILE_NOT_TEXT: (flag: string, file: string) =>
    `The file given with ${flag} is empty, not text, or larger than 1 MB: ${file}`,
  CONFLICTS_INVALID: (reason: string) =>
    `The file given with --conflicts does not have the documented shape: ${reason}`,
  INVALID_FORMAT: (raw: string, known: string) =>
    `Unknown --format value: ${raw}. Available formats: ${known}`,
} as const;

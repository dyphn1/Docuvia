export const CLI_ERROR_MESSAGES = {
  UNKNOWN_OPTIONS: (options: string) => `Unknown options provided: ${options}`,
  UNKNOWN_PLATFORMS: (unknown: string, known: string) =>
    `Unknown --platform value(s): ${unknown}. Available platforms: ${known}`,
  WORKSPACE_ROOT_EMPTY: "workspace root must not be empty",
  HEAD_REQUIRES_VALUE:
    "The --head flag requires a non-empty ref value (usage: --head <ref>).",
  INTENT_REQUIRES_FILE:
    "The --intent flag requires a file with the text of the issue or plan (usage: --intent=<file>).",
  FILE_UNREADABLE: (flag: string, file: string) =>
    `The file given with ${flag} could not be read: ${file}`,
  FILE_NOT_TEXT: (flag: string, file: string) =>
    `The file given with ${flag} is empty, not text, or larger than 1 MB: ${file}`,
  CONFLICTS_REQUIRES_FILE:
    "The --conflicts flag requires a JSON file (usage: --conflicts=<file>).",
  CONFLICTS_INVALID: (reason: string) =>
    `The file given with --conflicts does not have the documented shape: ${reason}`,
  INVALID_FORMAT: (raw: string, known: string) =>
    `Unknown --format value: ${raw}. Available formats: ${known}`,
} as const;

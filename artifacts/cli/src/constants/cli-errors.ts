export const CLI_ERROR_MESSAGES = {
  UNKNOWN_OPTIONS: (options: string) => `Unknown options provided: ${options}`,
  UNKNOWN_PLATFORMS: (unknown: string, known: string) =>
    `Unknown --platform value(s): ${unknown}. Available platforms: ${known}`,
  WORKSPACE_ROOT_EMPTY: "workspace root must not be empty",
  HEAD_REQUIRES_VALUE:
    "The --head flag requires a non-empty ref value (usage: --head <ref>).",
  INTENT_REQUIRES_FILE:
    "The --intent flag requires a file with the text of the issue or plan (usage: --intent=<file>).",
  INTENT_UNREADABLE: (file: string) =>
    `The file given with --intent could not be read: ${file}`,
  INTENT_NOT_TEXT: (file: string) =>
    `The file given with --intent is empty, not text, or larger than 1 MB: ${file}`,
  INVALID_FORMAT: (raw: string, known: string) =>
    `Unknown --format value: ${raw}. Available formats: ${known}`,
} as const;

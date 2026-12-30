/** Progress/result messages for the `init` workflow — emitted as `logger.info()` events, which the Presentation layer's listener renders as spinner text, pino output, or both. */
export const INIT_MESSAGES = {
  DATA_NOT_IGNORED:
    "Could not write .docuvia/.gitignore. Add .docuvia/ to your ignore file, or git may commit the local database.",
  INITIALIZING: (root: string) => `Initializing project in ${root}...`,
  INSTALLING_HOOK: "Installing post-commit and post-merge hooks...",
  UNTRACKED_HOOKS: (files: readonly string[]) =>
    `\nGit does not track these hooks: ${files.join(", ")}. Commit them so that they also run in other worktrees, and in clones where docuvia init has run. For Windows, also add "${files[0].slice(0, files[0].lastIndexOf("/"))}/* text eol=lf" to .gitattributes; Git may otherwise write line endings there that sh cannot run.`,
  INSTALLING_PRE_PUSH_HOOK: "Installing pre-push hook...",
  SCANNING_WORKSPACE: "Scanning workspace files...",
  PARSING_AST: "Parsing source files via AST...",
  INITIALIZING_TEMP_FILES: "Initializing temp file manager...",
  PERSISTING_GRAPH: "Persisting knowledge graph...",
  SNAPSHOTTING_KNOWLEDGE_BRANCH:
    "Packing initial knowledge graph onto the knowledge branch...",
  SNAPSHOT_AFTER_INIT_FAILED:
    "Failed to pack the knowledge graph onto the knowledge branch (non-fatal -- the local graph is intact; run `docuvia snapshot` manually or push to retry)",
  SUCCESS: "Project initialized successfully",
  ALREADY_INITIALIZED:
    "Project already initialized — skipped re-ingestion; run `docuvia analyze` to pick up new changes, or `docuvia analyze --force` to build it again. Decisions are kept",
  PARTIAL_SUCCESS: (failed: number, requested: number) =>
    `Project initialized — ${failed} of ${requested} files failed to parse (see .docuvia/logs/init.log)`,
  SUCCESS_WITH_SKIPPED_OVERSIZED: (skipped: readonly string[]) =>
    `Project initialized successfully. ${skipped.length} file(s) over 500 KB left out: ${skipped.slice(0, 3).join(", ")}${skipped.length > 3 ? ", … (all in .docuvia/logs/init.log)" : ""}`,
  /** #635: the graph is the one of HEAD. */
  UNCOMMITTED: (count: number) =>
    `\n${count} source file${count === 1 ? " has" : "s have"} uncommitted changes. The graph has the last commit; a commit updates it.`,
  /** Issue #626: appended to the result when submodules could not be read. */
  MISSING_SUBMODULES: (submodules: readonly string[]) =>
    `. Not in the graph, because they are not checked out: ${submodules.join(", ")}. Run "git submodule update --init --recursive", then "docuvia analyze --force"`,
  OPEN_DB_FAILED: "Failed to open the local database",
  TEMP_FILE_MANAGER_INITIALIZED: "Temp file manager initialized",
  TEMP_FILE_MANAGER_INIT_FAILED:
    "Failed to initialize temp file manager (non-fatal)",
  CLEANING_UP_TEMP_FILES: "Cleaning up temp files on shutdown...",
  TEMP_FILE_CLEANUP_FAILED: "Temp file cleanup on shutdown failed",
  PARSE_FAILURES_OR_SKIPPED:
    "init completed with parse failures or skipped files",
} as const;

/** Structured-log event names appended to `init.log` by the `init` workflow. */
export const INIT_EVENTS = {
  START: "init.start",
  SUMMARY: "init.summary",
  PARSE_FAILURE: "init.parse_failure",
  FILE_SKIPPED_OVERSIZED: "init.file_skipped_oversized",
  SNAPSHOT_AFTER_INIT_FAILED: "init.snapshot_after_init_failed",
  ALREADY_INITIALIZED: "init.already_initialized",
} as const;

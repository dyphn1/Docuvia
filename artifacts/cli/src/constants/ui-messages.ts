import { HookNames } from "@workspace/contracts";

/**
 * `INIT_*`/general-CLI/filesystem-helper messages, plus `CLEAN_*`/`STATUS_*`/`PUBLISH_*`/`ANALYZE_*`
 * for the commands rebuilt so far — old Docuvia's ~100+ message file also carried `QUERY_*`/
 * `IMPACT_*`/`REVIEW_*`/`SNAPSHOT_*`/`EXPORT_*` for commands that don't exist in this milestone.
 * Port the rest in alongside each command as it's rebuilt.
 */
export const UI_MESSAGES = {
  // General CLI
  CLI_HEADER: "Docuvia",
  CLI_PROMPT_ACTION: "What would you like to do?",
  CLI_UNKNOWN_COMMAND: (command: string | undefined) =>
    `Unknown command: ${command ?? ""}\nRun \`docuvia --help\` to see all commands.`,
  CLI_OLD_NODE: (oldest: number, current: string) =>
    `Docuvia needs Node.js ${oldest} or newer; this is ${current}. Errors that follow may come from that.`,
  CLI_FATAL_ERROR: "Fatal error: ",
  ENV_NOT_A_NUMBER: (name: string, min: number, raw: string) =>
    `Ignoring ${name}="${raw}": it has to be a whole number of at least ${min}.`,
  // IFCE-004: interactive prompts are opt-in (--interactive/-i) only.
  CLI_INTERACTIVE_NO_TTY:
    "--interactive requires a real terminal and is disabled under CI -- cannot launch the wizard menu.",
  MEMORY_LIMIT_REACHED:
    "init stopped, most likely because it needs more than 1 GB of memory. Starting over with Node's own limit.",
  CLI_CANNOT_ASK_BEFORE_DELETING: (command: string) =>
    `--interactive was requested, but there is no terminal to ask in. Nothing was deleted. To delete without questions, run \`docuvia ${command}\` without --interactive.`,
  CLI_CANNOT_ASK_BEFORE_INIT:
    "--interactive was requested, but there is no terminal to ask in. Nothing was written. To set up without questions, run `docuvia init` without --interactive; `--platform=claude,codex` picks the integrations.",
  CLI_INTERACTIVE_UNAVAILABLE:
    "--interactive was requested, but this session has no usable TTY (or is running under CI) -- continuing non-interactively.",

  // Init Command
  INIT_HEADER: "Initialize Docuvia",
  INIT_CONFIRM: "Initialize Docuvia in this workspace?",
  INIT_ABORTED: "Initialization aborted.",
  INIT_START: "Starting initialization...",
  INIT_FAILED: "Initialization failed: ",
  INIT_AGENT_HOOKS: "Initializing AI Agent integrations for Docuvia...",
  INIT_LOCK_WAITING:
    "Another `docuvia init` is already running in this workspace; waiting for it to finish...",

  /** Issue #640: what leaves the machine is said, not assumed. */
  INIT_SHARING_OFF:
    "The graph stays on this machine. To share it with your team on every git push (branch docuvia-knowledge: file paths, code structure, recorded decisions), run: docuvia hooks enable tier-b-c-prepush",
  INIT_SHARING_ON:
    "Every git push also sends the branch docuvia-knowledge (file paths, code structure, recorded decisions) to the remote. To stop: docuvia hooks disable tier-b-c-prepush",

  // Init Agent Hooks
  INIT_HOOK_REGISTERED: "Registered the search hook in: ",
  INIT_HOOKS_CONFIG_MCP: "Configuring MCP Servers...",
  INIT_HOOKS_REGISTERED_MCP: "Registered MCP server in: ",
  INIT_HOOKS_FAIL_CURSOR_MCP: "Could not configure Cursor MCP: ",
  INIT_HOOKS_SUCCESS: "Installed agent integrations for: ",
  /** Issue #630: the hooks fail silently, so this is the only moment to say it. */
  INIT_HOOKS_CANNOT_RUN:
    "The Git hooks cannot find docuvia, so commits will not update the graph. Install it once with `npm install -g docuvia` (or as a dev dependency in a Node project). Until then, run `docuvia analyze` after a commit.",
  INIT_HOOKS_RUN: "Git hooks update the graph after commits, pulls and merges.",
  INIT_ALSO_WRITTEN:
    "Also written: the folder .docuvia/ and the Git hooks post-commit, post-merge and pre-push.",
  INIT_NEXT_STEPS: `Next:
  docuvia review <base branch>   what your change needs you to decide
  docuvia impact <file or name>  what depends on it, before you change it
  docuvia doctor                 check the setup`,
  INIT_HOOKS_FAIL: "Failed to initialize agent integrations: ",
  INIT_HOOKS_SELECT: "Which AI Agent integrations would you like to install?",
  INIT_HOOKS_NONE_SELECTED:
    "No platforms selected. Skipping agent integrations.",
  // IFCE-002: Docuvia never writes machine-global state — print the snippet, let the user paste it.
  INIT_CLAUDE_MCP_MANUAL_SNIPPET:
    "To use Docuvia from Claude Desktop, add this to your global MCP config",

  // Filesystem write helper (writeOrAppend)
  FS_APPENDED: "Appended instructions to: ",
  FS_ALREADY_EXISTS: "Instructions already exist in: ",
  FS_CREATED: "Created: ",
  FS_WRITTEN: "Wrote: ",
  FS_READ_ERROR: "Could not read ",
  FS_READ_ERROR_UNKNOWN_CODE: "unknown error",
  FS_BLOCK_REMOVED_PREFIX: "Removed block from ",
  FS_BLOCK_REMOVED_SUFFIX: " (backup created)",
  /** Guards a write path (e.g. mergeDocuviaHookIntoProjectSettings) that finds a key already
   *  present with an unexpected (non-array) shape it can't safely merge into -- never coerce or
   *  overwrite a shape it can't trust, just warn and leave the file untouched. */
  FS_UNEXPECTED_SHAPE: (key: string, settingsPath: string) =>
    `Unexpected shape for "${key}" in ${settingsPath} (expected an array); leaving it untouched`,

  // Clean Command
  CLEAN_HEADER: "Clean Docuvia Database",
  CLEAN_CONFIRM:
    "This will permanently delete the local Docuvia database. Continue?",
  CLEAN_ABORTED: "Clean aborted.",
  CLEAN_START: "Cleaning database...",
  CLEAN_SUCCESS: "Clean complete. ",
  CLEAN_FAIL: "Clean failed: ",

  // Status Command
  STATUS_START: "Getting status...",
  STATUS_SUCCESS: "Status retrieved.",
  STATUS_FAIL: "Failed to get status: ",
  STATUS_HEADER: "Docuvia Status",
  STATUS_COL_METRIC: "Metric",
  STATUS_COL_VALUE: "Value",
  STATUS_METRIC_PROJECTS: "Projects",
  STATUS_METRIC_L2_NODES: "L2 Nodes",
  STATUS_METRIC_L3_DECISIONS: "L3 Decisions",
  STATUS_METRIC_TIER_B_COVERAGE: "Tier B Coverage",
  // Issue #58: pending Tier C (LLM-inferred L3) candidates -- surfaced so a permanently-empty
  // queue is visible rather than silent.
  STATUS_METRIC_TIER_C_QUEUE: "Tier C Queue",
  // Issue #193: HEAD-vs-last-ingested freshness for agent/hook quick checks.
  STATUS_METRIC_GRAPH_FRESHNESS: "Graph Freshness",
  STATUS_FRESHNESS_FRESH: "✓ fresh",
  STATUS_FRESHNESS_STALE:
    "⚠ stale (run 'docuvia analyze' or see 'docuvia doctor')",
  STATUS_FRESHNESS_UNKNOWN: "? unknown",
  STATUS_METRIC_UNCOMMITTED: "Uncommitted Files",
  STATUS_METRIC_MISSING_SUBMODULES: "Submodules Not Checked Out",
  IMPACT_TARGET_UNDEFINED: (target: string) =>
    `"${target}" is not defined in the graph, but these files still call it. It may have been renamed or removed, or come from a library.`,
  IMPACT_MATCHED_NAME: (target: string, name: string) =>
    `No exact match for "${target}". This is the answer for "${name}".`,
  IMPACT_UNCOMMITTED: (count: number, included: boolean) =>
    included
      ? `Includes ${count} file(s) with uncommitted changes.`
      : `${count} file(s) have uncommitted changes. New dependents in them are not listed.`,

  // Publish Command (IFCE-005: renamed from `sync`)
  PUBLISH_HEADER: "Publish to Docuvia",
  PUBLISH_MISSING_PROJECT_ID:
    "Project ID is required when not running interactively.",
  PUBLISH_NO_PROJECT_ID_PROVIDED: "No project ID provided.",
  PUBLISH_PROMPT_PROJECT_ID: "Enter the project ID to publish to: ",
  PUBLISH_PROJECT_ID_REQUIRED: "Project ID is required.",
  PUBLISH_MISSING_ENV: "DOCUVIA_API_URL and/or MCP_PAT are not set.",
  PUBLISH_SKIP: "Skipping publish.",
  PUBLISH_START: "Starting publish for project ",
  PUBLISH_SUCCESS: "Publish complete.",
  PUBLISH_FAIL: "Publish failed: ",

  // Analyze Command
  ANALYZE_HEADER: "Analyze Project",
  ANALYZE_START: "Analyzing project...",
  ANALYZE_SUCCESS: "Analysis complete.",
  ANALYZE_FAIL: "Analysis failed: ",
  ANALYZE_PROJECT_TYPE: "Project Type: ",
  ANALYZE_SUGGESTED_TAGS: "Suggested Tags: ",
  ANALYZE_NONE: "none",
  // Auto mode (PLAT-007 Tier A) — no-arg `analyze`'s three outcomes.
  ANALYZE_AUTO_FULL_SUCCESS: "Full ingestion complete.",
  ANALYZE_AUTO_FULL_SUMMARY: (
    filesParsed: number,
    filesRequested: number,
    filesFailed: number,
  ) =>
    `Parsed ${filesParsed}/${filesRequested} file(s) (${filesFailed} failed).`,
  ANALYZE_AUTO_DELTA_SUCCESS: "Delta ingestion complete.",
  ANALYZE_AUTO_DELTA_SUMMARY: (
    filesReparsed: number,
    filesDeleted: number,
    tierBQueued: number,
  ) =>
    `Re-parsed ${filesReparsed} file(s), dropped ${filesDeleted} deleted file(s)` +
    (tierBQueued > 0 ? `, queued ${tierBQueued} file(s) for Tier B.` : "."),
  ANALYZE_AUTO_NOOP_SUCCESS: "Already up to date.",
  /** 2026-07-24 C# benchmark follow-up: the fast-path is HEAD-sha-based and can't see uncommitted
   *  edits by design (PLAT-007) -- this variant tells an interactive human that explicitly instead
   *  of reporting the same "up to date" as a clean tree. */
  ANALYZE_AUTO_NOOP_DIRTY_WORKTREE_SUCCESS:
    "Already up to date with HEAD -- uncommitted changes in the working tree were not analyzed (commit them, then re-run).",
  ANALYZE_LLM_MISSING_ENV:
    "AI_DOCUVIA_INTEGRATIONS_OPENAI_BASE_URL and a model (AI_DOCUVIA_MODEL or AI_DOCUVIA_FAST_MODEL) must be set to analyze a specific path.",
  ANALYZE_FOCUSED_HEADER: "Analyze Path",
  ANALYZE_FOCUSED_START: "Extracting decisions from ",
  ANALYZE_FOCUSED_SUCCESS: "Decision extraction complete.",
  ANALYZE_FOCUSED_FAIL: "Decision extraction failed: ",
  ANALYZE_FOCUSED_NONE: "No decision-worthy content found.",
  ANALYZE_DECISIONS_ONLY_LOCAL:
    "The decision is only in .docuvia/ on this machine: saving it to the knowledge branch failed. Run `docuvia snapshot` to save it, and do not delete .docuvia/ before.",
  ANALYZE_FOCUSED_PERSISTED: (persisted: number, deduped: number) =>
    `${persisted} persisted, ${deduped} deduplicated`,
  /** One decision line, e.g. "Use exitCode not exit() (rule, confidence: 0.85)" -- matches the
   *  "primary fact (parenthetical detail)" convention used by doctor/impact's table+prose output. */
  ANALYZE_DECISION_LINE: (
    nodeType: string,
    title: string,
    confidence: number,
  ) => `${title} (${nodeType}, confidence: ${confidence})`,
  ANALYZE_DECISION_CONTENT_PREFIX: "    ",

  // --escalate-to-lsp (PLAT-007 Tier B; phase1-decision-integration.md §8)
  ANALYZE_TIER_B_HEADER: "Analyze -- Tier B (LSP escalation)",
  ANALYZE_TIER_B_START: "Running the Tier B LSP escalation batch...",
  ANALYZE_TIER_B_INCOMPLETE: "Tier B batch incomplete.",
  ANALYZE_TIER_B_LANGUAGE: (
    languageId: string,
    filesProcessed: number,
    reason?: string,
  ) =>
    `${languageId}: ${filesProcessed} file(s) processed` +
    (reason ? ` — ${reason}` : ""),
  ANALYZE_TIER_B_SUCCESS: "Tier B batch complete.",
  ANALYZE_TIER_B_FAIL: "Tier B batch failed: ",
  ANALYZE_TIER_B_SUMMARY: (
    filesProcessed: number,
    edgesApplied: number,
    filesFailed: number,
    filesFailedPermanent: number,
    filesSkippedNotApplicable: number,
    zeroProgressWatchdogTripped: boolean,
  ) =>
    `${filesProcessed} file(s) processed, ${edgesApplied} corrected edge(s) applied` +
    (filesFailed > 0
      ? `, ${filesFailed} file(s) left queued for the next batch`
      : "") +
    (filesSkippedNotApplicable > 0
      ? `, ${filesSkippedNotApplicable} file(s) not applicable to their LSP project (kept at Tier A)`
      : "") +
    (filesFailedPermanent > 0
      ? `, ${filesFailedPermanent} file(s) permanently failed (not re-queued)`
      : "") +
    (zeroProgressWatchdogTripped
      ? ", zero-progress watchdog tripped: no next-batch re-queue remains"
      : "") +
    ".",
  ANALYZE_TIER_B_DEGRADED: (reason: string) =>
    `LSP unavailable -- AST-level edges left untouched (${reason})`,
  /** D2's mandatory pre-flight gate (phase1-decision-integration.md §8c). Shown only on an
   *  interactive terminal (`-i`/`--interactive`); a non-interactive invocation gets
   *  `ANALYZE_TIER_B_GATE_FAILED` instead (hard failure, no prompt). */
  ANALYZE_TIER_B_GATE_NOT_READY: (reason: string) =>
    `LSP prerequisites are not ready: ${reason}`,
  ANALYZE_TIER_B_GATE_PROMPT:
    "Continue with AST-only precision (skip the LSP-corrected cross-file edges this batch)?",
  ANALYZE_TIER_B_GATE_DECLINED:
    "Aborted. Install what is missing above, or pass --fallback-ast, and try again.",
  /** Non-interactive equivalent of `ANALYZE_TIER_B_GATE_NOT_READY` -- a bare `analyze
   *  --escalate-to-lsp` (no `-i`, no `--fallback-ast`) with an unready environment now fails
   *  outright rather than silently degrading and reporting success (2026-07 C#/TS benchmark
   *  finding: a target project that was never built produced wasted, inaccurate runs because
   *  nothing surfaced this before the batch ran). The pre-push hook opts out via
   *  `--fallback-ast` and never reaches this message. */
  ANALYZE_TIER_B_GATE_FAILED: (reason: string) =>
    `LSP prerequisites are not ready: ${reason}\n` +
    `Build/compile the target project (Docuvia's Tier B relies on a working language server), ` +
    `then run 'docuvia doctor' to confirm. Pass --fallback-ast to proceed with AST-only ` +
    `precision instead.`,

  // Tier C's budgeted async LLM decision-extraction drain, folded into --escalate-to-lsp
  // (phase1-decision-integration.md §9) -- no separate header/spinner; its summary is appended
  // after Tier B's own.
  ANALYZE_TIER_C_SUMMARY: (
    processed: number,
    persisted: number,
    failed: number,
  ) =>
    `Tier C: ${processed} candidate(s) processed, ${persisted} decision(s) persisted` +
    (failed > 0 ? `, ${failed} left queued for the next run.` : "."),
  ANALYZE_TIER_C_SKIPPED: (reason: string) =>
    `Tier C: drain skipped this run (${reason}).`,

  // --agent-authored (issue #42, roadmap items 32-34): a pure data write of an AI coding agent's
  // own already-produced decisions, no LLM call. Reuses ANALYZE_FOCUSED_* for the spinner
  // header/start/success text and printFocusedResult() as-is -- the printed result shape is
  // identical to the LLM path's (analyze-result.ts's DECISION_EXTRACTION kind).
  ANALYZE_AGENT_AUTHORED_MISSING_TARGET:
    "--agent-authored requires a target path, e.g. docuvia analyze <path> --agent-authored",
  ANALYZE_AGENT_AUTHORED_MISSING_PAYLOAD:
    "No decisions payload found -- pipe JSON via stdin or pass --decisions-file=<path>",
  ANALYZE_AGENT_AUTHORED_INVALID_JSON: (err: string) =>
    `--agent-authored payload is not valid JSON: ${err}`,
  ANALYZE_AGENT_AUTHORED_INVALID_SHAPE: (err: string) =>
    `--agent-authored payload does not match the expected shape: ${err}`,

  // Issue #74: DOCUVIA_LSP_ARGS config errors. A leading '[' opts into the JSON-array form, so a
  // malformed JSON array there is a loud operator error, not something to silently re-parse.
  ANALYZE_LSP_ARGS_INVALID_JSON: (err: string) =>
    `DOCUVIA_LSP_ARGS starts with '[' but is not valid JSON -- use a JSON array of strings, or plain space-separated args: ${err}`,
  ANALYZE_LSP_ARGS_INVALID_SHAPE:
    "DOCUVIA_LSP_ARGS JSON array must contain only strings",

  // --stage (issue #42, Decision 2's two-stage stage-and-flush design §8.1) -- a variant of the
  // --agent-authored dispatch above: appends to .docuvia/pending-l3-decisions.json instead of
  // writing straight to l3_nodes.
  ANALYZE_STAGE_HEADER: "Stage Decisions",
  ANALYZE_STAGE_START: "Staging decisions from ",
  ANALYZE_STAGE_SUCCESS: "Staged.",
  ANALYZE_STAGE_SUMMARY: (staged: number) =>
    `${staged} decision(s) staged -- flushed automatically on the next commit that touches this file.`,

  // --flush-staged-l3 (issue #42 §8.2) -- the post-commit hook's drain of
  // .docuvia/pending-l3-decisions.json.
  ANALYZE_FLUSH_STAGED_L3_HEADER: "Flush Staged L3 Decisions",
  ANALYZE_FLUSH_STAGED_L3_START: "Flushing staged L3 decisions...",
  ANALYZE_FLUSH_STAGED_L3_SUCCESS: "Flush complete.",
  ANALYZE_FLUSH_STAGED_L3_DISABLED_SUCCESS:
    "commit-l3-write is disabled -- nothing flushed.",
  ANALYZE_FLUSH_STAGED_L3_SUMMARY: (
    flushed: number,
    deduped: number,
    stillPending: number,
  ) =>
    `${flushed} flushed, ${deduped} deduplicated` +
    (stillPending > 0
      ? `, ${stillPending} left staged for a future commit.`
      : "."),
  /** Issue #57: printed (as a warn) after the flush summary when at least one persist attempt hit
   *  the no-graph-to-attach path -- the actionable guidance `ANALYZE_MESSAGES.NO_GRAPH_TO_ATTACH`
   *  previously existed only in the JSONL log, leaving a manual `--flush-staged-l3` on a
   *  never-ingested graph with an unexplained "0 flushed, N left staged". */
  /** #557: `--agent-authored` could not attach its decisions, so it staged them instead of
   *  silently persisting 0. The wording differs by why the anchor was missing. */
  ANALYZE_AGENT_AUTHORED_STAGED_UNTIL_INGESTED: (
    staged: number,
    noGraph: boolean,
  ) =>
    noGraph
      ? `${staged} decision(s) staged, not written: there is no knowledge graph yet. Run \`docuvia init\`; they are written on the next commit that touches this file.`
      : `${staged} decision(s) staged, not written: this file is not in the knowledge graph yet (new or uncommitted). They are written automatically when a commit that touches it is ingested.`,
  ANALYZE_FLUSH_STAGED_L3_NO_GRAPH_ADVICE:
    "Some staged decisions could not be attached: the knowledge graph is empty (or hasn't ingested this file yet). Run `docuvia init` first -- decisions need a graph to attach to. They stay staged and retry on the next flush.",

  // Review Command
  REVIEW_HEADER: "Review Changes",
  REVIEW_START: "Analyzing changes...",
  REVIEW_SUCCESS: "Analysis complete.",
  REVIEW_AGAINST: " against ",
  REVIEW_FAIL: "Review failed: ",
  REVIEW_DECISIONS_HEADER: "What you need to decide",
  REVIEW_NO_DECISIONS:
    "Nothing found that needs a decision, in what was checked: versions and dependencies in package.json, go.mod and Cargo.toml, removed commands and flags in JavaScript and TypeScript, and database migrations. What was not checked is listed below.",
  REVIEW_OUTDATED_PREFIX: "Still says otherwise: ",
  REVIEW_NOT_IN_REQUEST: (names: string[]) =>
    `The request does not mention: ${names.join(", ")}`,
  REVIEW_ASKED_HEADER: "What was asked for",
  REVIEW_ASKED_NOTE:
    "Copied from the request. Whether each point is met was not checked; please confirm.",
  REVIEW_UNVERIFIED_HEADER: "Not verified",
  REVIEW_WITHOUT_DECISION:
    "No decision is recorded for this change. If one is behind it, record why now: docuvia analyze <file> --agent-authored",
  REVIEW_WHY_HEADER: "Why (L3 decisions/context)",
  REVIEW_WHY_PREFIX: "Decision: ",

  // Impact Command
  IMPACT_HEADER: "Impact Analysis",
  IMPACT_MISSING_TARGET: "A target symbol/module name is required.",
  IMPACT_START: "Resolving blast radius for ",
  IMPACT_SUCCESS: "Resolved blast radius for ",
  IMPACT_FAIL: "Impact analysis failed: ",
  IMPACT_NOT_FOUND: "No matching node found for ",
  IMPACT_BLAST_RADIUS_HEADER: "Blast Radius",
  IMPACT_NO_DEPENDENTS: "No dependents found.",
  IMPACT_RISK_PREFIX: "Risk level: ",
  IMPACT_WHY_PREFIX: "Decision: ",
  IMPACT_COL_NAME: "Name",
  IMPACT_COL_TYPE: "Type",
  /** Issue #217 -- third table column, present only when at least one entry came from the
   *  ast_call_sites fallback; static rows read "static", fallback rows "lsp-fallback". */
  IMPACT_COL_SOURCE: "Source",
  IMPACT_EDGE_SOURCE_STATIC: "static",
  /** Labels the "why" block for one blast-radius entry -- printed below the Name/Type table
   *  (`ui.table`), since a table row can't hold prose-length L3 decision content. */
  IMPACT_ENTRY_WHY_LABEL: (name: string) => `${name}:`,
  /** typescript-cli-benchmark.md §5.3/§5.7 item 2 -- printed alongside `IMPACT_NO_DEPENDENTS` when
   *  an empty blast radius might mean "never looked at" rather than "confirmed zero" (some
   *  tracked file hasn't been Tier B-processed yet). */
  IMPACT_TIER_B_INCOMPLETE: (unprocessed: number, total: number) =>
    `${unprocessed} of ${total} tracked file(s) have never been Tier B-processed -- this may be incomplete, not confirmed zero. Run \`docuvia analyze --escalate-to-lsp --full\` to resync.`,
  /** Issue #192 -- printed under an empty blast radius (or a lower-bound non-empty one) to
   *  explain which coverage gap applies; verbatim from the workflow's `riskNote` field. */
  IMPACT_RISK_NOTE_PREFIX: "Note: ",

  // Uninstall Command
  UNINSTALL_HEADER: "Uninstall Docuvia Integrations",
  UNINSTALL_START: "Uninstalling Docuvia integrations...",
  UNINSTALL_SUCCESS_CLEAN: "Cleaned Docuvia: ",
  UNINSTALL_FAIL_CLEAN: "Failed to clean Docuvia directory: ",
  UNINSTALL_SUCCESS:
    "Docuvia uninstalled successfully. Backup files (.bak) were created for modified Markdown files.",
  UNINSTALL_FAIL: "Uninstall failed: ",
  UNINSTALL_HOOKS_SELECT:
    "Which AI Agent integrations would you like to uninstall?",
  UNINSTALL_KEEP_DB: "Skipping local database cleanup (--keep-db).",
  UNINSTALL_ONLY_PLATFORMS:
    "The graph, the recorded decisions and the Git hooks stay. To remove everything, run `docuvia uninstall` without --platform.",
  UNINSTALL_KEEP_DECISIONS_SAVED:
    "Kept the recorded decisions in the Git branch docuvia-knowledge. `docuvia init` brings them back.",
  UNINSTALL_KEEP_SELECT: "What should stay?",
  UNINSTALL_KEEP_CHOICES: {
    NOTHING: "Nothing",
    DECISIONS: "The recorded decisions (init rebuilds the rest)",
    GRAPH: "The whole graph with the decisions",
  },
  UNINSTALL_INVALID_WORKSPACE_ROOT: "Workspace root must not be empty.",
  UNINSTALL_PLATFORM_FAIL: "Failed to uninstall hooks for ",
  UNINSTALL_PLATFORM_FAIL_MID: ": ",
  UNINSTALL_NOT_JSON: (file: string, ours: string) =>
    `${file} is not valid JSON, so ${ours} was left in it; remove it by hand`,
  UNINSTALL_PARTIAL: "Uninstall completed with failures: ",
  UNINSTALL_DB_CLEANUP_FAILURE_NAME: "local database cleanup",
  UNINSTALL_HOOKS_FAIL_LOG: "uninstallHooks failed for platform ",
  UNINSTALL_DB_CLEANUP_FAIL_LOG: "uninstall's database cleanup failed",
  UNINSTALL_FAIL_LOG: "uninstall failed",
  UNINSTALL_REMOVED_FILE_PREFIX: "Removed ",
  UNINSTALL_REMOVED_MCP_SERVER_PREFIX: "Removed MCP server from ",
  UNINSTALL_REMOVED_HOOK_FROM_SETTINGS_PREFIX:
    "Removed the Docuvia hook entry from ",
  // IFCE-002: Docuvia never writes machine-global state — print a reminder instead of editing
  // Claude Desktop's own (machine-global) config file.
  UNINSTALL_CLAUDE_MCP_MANUAL_REMINDER:
    "To finish uninstalling, manually remove the Docuvia MCP server entry from your global MCP config",

  // Uninstall Command -- git hooks removal (phase1-decision-integration.md §10a)
  UNINSTALL_GIT_HOOKS_SUCCESS: (
    postCommitRemoved: boolean,
    prePushRemoved: boolean,
    postMergeRemoved: boolean,
  ) =>
    `Removed git hooks (post-commit: ${postCommitRemoved ? "removed" : "not removed"}, post-merge: ${postMergeRemoved ? "removed" : "not removed"}, pre-push: ${prePushRemoved ? "removed" : "not removed"}).`,
  UNINSTALL_GIT_HOOKS_FAIL: "Failed to remove git hooks: ",
  UNINSTALL_GIT_HOOKS_FAIL_LOG: "uninstall's git hooks removal failed",
  UNINSTALL_GIT_HOOKS_FAILURE_NAME: "git hooks removal",
  UNINSTALL_KNOWLEDGE_BRANCH_DELETED:
    "Deleted the hidden docuvia-knowledge git branch.",

  // Uninstall Command -- full .docuvia/ directory removal
  UNINSTALL_DOCUVIA_DIR_REMOVED: "Removed the .docuvia/ directory.",
  UNINSTALL_DOCUVIA_DIR_KEPT: (entries: readonly string[]) =>
    `Kept in .docuvia/, because Docuvia did not create it: ${entries.join(", ")}`,
  UNINSTALL_DOCUVIA_DIR_FAIL: "Failed to remove the .docuvia/ directory: ",
  UNINSTALL_DOCUVIA_DIR_FAIL_LOG:
    "uninstall's .docuvia/ directory removal failed",
  UNINSTALL_DOCUVIA_DIR_FAILURE_NAME: ".docuvia/ directory removal",
  UNINSTALL_SKILLS_FAILURE_NAME: "skill files removal",

  // Doctor Command
  DOCTOR_HEADER: "Docuvia Doctor Diagnostics",
  DOCTOR_START: "Running diagnostics...",
  DOCTOR_FAIL: "Doctor failed: ",
  DOCTOR_SUMMARY_PASSED: (passed: number, total: number) =>
    `Summary: ${passed}/${total} checks passed.`,
  DOCTOR_FIX_HINT:
    "`docuvia doctor --fix` repairs the Git hooks listed above, and nothing else.",

  // Doctor Report -- table column headers (`ui.table`, `doctor-report.ts`)
  DOCTOR_COL_CHECK: "Check",
  DOCTOR_COL_STATUS: "Status",
  DOCTOR_COL_MESSAGE: "Message",
  DOCTOR_COL_FIX: "Suggested Fix",

  // Doctor Report -- Status column cell labels
  DOCTOR_STATUS_PASS: "PASS",
  DOCTOR_STATUS_FAIL: "FAIL",

  // Doctor Report -- diagnostic category section headers (`ui.section`)
  DOCTOR_CATEGORY_DATABASE: "Database",
  DOCTOR_CATEGORY_GIT: "Git",
  DOCTOR_CATEGORY_GIT_HOOKS: "Git Hooks",
  DOCTOR_CATEGORY_LOGS: "Logs",
  DOCTOR_CATEGORY_TIER_B: "Tier B Batch",
  DOCTOR_CATEGORY_TIER_B_COVERAGE: "Tier B Coverage",
  DOCTOR_CATEGORY_LLM: "LLM Integration",
  DOCTOR_CATEGORY_LSP: "LSP Providers",
  DOCTOR_CATEGORY_AGENT_HOOKS: "AI Agent Hooks",
  DOCTOR_CATEGORY_AGENT_ADOPTION: "Recorded Decisions",
  DOCTOR_CATEGORY_DOCUMENTS: "Documents",
  DOCTOR_CATEGORY_OTHER: "Other",

  // Query Command
  QUERY_HEADER: "Query Knowledge Graph",
  QUERY_PROMPT_TARGET: "What would you like to query? ",
  QUERY_MISSING_TARGET: "A query target is required (pass it as an argument).",
  QUERY_MISSING_TARGET_NON_TTY: "A query target is required.",
  QUERY_START: "Querying local knowledge graph for ",
  QUERY_FOUND: "Query resolved for ",
  QUERY_FAIL: "Query failed: ",
  QUERY_CONTEXT_HEADER: "Query Results",
  QUERY_L2_PREFIX: "Module: ",
  QUERY_NO_L2: "No matching module found.",
  QUERY_L3_PREFIX: "Decision: ",
  /** Human-readable mirror of the prompt-format `<l3_decision>` provenance attributes
   *  (issue #68, provenance axis) — tells a human reading the default output who authored a
   *  decision and whether it is still considered valid. Rendered only when the entry carries
   *  provenance; omitted entirely otherwise. */
  QUERY_L3_FILE_GONE:
    "its file is no longer in the graph: deleted, renamed or left out",
  QUERY_L3_PROVENANCE: (parts: string[]) => ` (${parts.join(", ")})`,
  QUERY_UNKNOWN_STATUS: "unknown",
  QUERY_INCOMING_HEADER: "Incoming (callers/dependents)",
  QUERY_OUTGOING_HEADER: "Outgoing (dependencies)",
  QUERY_COL_NAME: "Name",
  QUERY_COL_RELATION: "Relation",
  QUERY_INVALID_LIMIT:
    "Ignoring invalid --limit value (must be a positive integer): ",
  /** typescript-cli-benchmark.md §5.3/§5.7 item 2 -- printed under the Incoming/Outgoing section
   *  header when the corresponding edge list is empty but might mean "never looked at" rather
   *  than "confirmed zero" (human-readable mirror of `formatPromptOutput`'s `tier_b_status`
   *  attribute). */
  QUERY_TIER_B_INCOMING_UNPROCESSED: (unprocessed: number, total: number) =>
    `No callers found, but ${unprocessed} of ${total} tracked file(s) have never been Tier B-processed -- this may be incomplete, not confirmed zero. Run \`docuvia analyze --escalate-to-lsp --full\` to resync.`,
  QUERY_TIER_B_OUTGOING_UNPROCESSED:
    "No callees found, but this symbol's own file has never been Tier B-processed -- this may be incomplete, not confirmed zero. Run `docuvia analyze --escalate-to-lsp --full` to resync.",
  /** Human-readable mirror of the prompt-format `match_type` attribute -- tells an agent/human
   *  reading the CLI output directly whether the returned module is a confident exact match or a
   *  lower-confidence keyword/neighbor guess that should be cross-checked with Grep/Glob. */
  QUERY_MATCH_TYPE_EXACT: " (exact match)",
  QUERY_MATCH_TYPE_KEYWORD:
    " (keyword match -- verify with Grep/Glob if unsure)",
  QUERY_MATCH_TYPE_NEIGHBOR: " (neighbor match)",

  // Export Topology Command
  EXPORT_HEADER: "Export Topology",
  EXPORT_START: "Exporting topology...",
  EXPORT_SUCCESS: "Exported topology to ",
  EXPORT_FAIL: "Export failed: ",
  EXPORT_STATS_LINE: (nodes: number, links: number, groups: number) =>
    `Nodes: ${nodes}, Links: ${links}, Groups: ${groups}`,
  EXPORT_COLLAPSED_LINE: "Collapsed: yes (fewer nodes than the raw graph).",
  EXPORT_FOLDED_LINE: (foldedLinkCount: number) =>
    `Folded links: ${foldedLinkCount} more relationship(s) folded within files at this ` +
    "granularity; pass --collapse=symbol for the full symbol-level view.",
  EXPORT_HTML_PATH_LINE: (htmlPath: string) => `HTML viewer: ${htmlPath}`,

  // Snapshot Command
  SNAPSHOT_HEADER: "Snapshot Knowledge Graph",
  SNAPSHOT_START: "Packing knowledge graph snapshot...",
  SNAPSHOT_DECISIONS_ONLY: "Kept the newer graph and saved any new decisions.",
  SNAPSHOT_SUCCESS: "Snapshot packed onto the knowledge branch.",
  SNAPSHOT_FAIL: "Snapshot failed: ",
  QUERY_OMITTED: (count: number) =>
    `${count} more left out because of --limit.`,
  SNAPSHOT_EMPTY_GRAPH:
    "Nothing was saved: the graph is empty. Run `docuvia init` first.",
  SNAPSHOT_NODES_WRITTEN_LINE: (n: number) => `Nodes written: ${n}`,
  SNAPSHOT_EDGES_WRITTEN_LINE: (n: number) => `Edges written: ${n}`,
  SNAPSHOT_MARKDOWN_WRITTEN_LINE: (n: number) => `Markdown files written: ${n}`,

  // Hydrate Command
  HYDRATE_HEADER: "Hydrate Local Database",
  HYDRATE_START: "Hydrating local database from the knowledge branch...",
  HYDRATE_SUCCESS: "Hydrated local database.",
  HYDRATE_NOTHING: 'Nothing to hydrate from yet — run "docuvia init" first.',
  HYDRATE_FAIL: "Hydrate failed: ",
  HYDRATE_NODES_LOADED_LINE: (n: number) => `Nodes loaded: ${n}`,
  HYDRATE_EDGES_LOADED_LINE: (n: number) => `Edges loaded: ${n}`,
  HYDRATE_EDGES_DROPPED_LINE: (n: number) => `Dangling edges dropped: ${n}`,
  HYDRATE_REFUSED: (reason?: string) =>
    `Refused to hydrate: ${
      reason === "pending-local-write"
        ? "a knowledge-branch write from this workspace hasn't been confirmed yet"
        : reason === "local-graph-changed"
          ? "another command updated local.db meanwhile"
          : reason === "local-graph-newer"
            ? "the snapshot on the knowledge branch is of an older commit or of another line of work, not newer than the local graph"
            : "this would replace local.db's graph with a drastically smaller one"
    }. Local data was left untouched. Re-run with --force if you're sure.`,

  // Sync Knowledge Command
  SYNC_KNOWLEDGE_HEADER: "Sync Knowledge Branch",
  SYNC_KNOWLEDGE_START: "Reconciling the knowledge branch with the remote...",
  SYNC_KNOWLEDGE_NO_REMOTE:
    "No remote reachable — nothing to reconcile (offline or no origin configured).",
  SYNC_KNOWLEDGE_UP_TO_DATE:
    "Knowledge branch is already up to date with the remote.",
  SYNC_KNOWLEDGE_FAST_FORWARDED:
    "Fast-forwarded the local knowledge branch to the remote.",
  SYNC_KNOWLEDGE_PUSHED: "Pushed the local knowledge branch to the remote.",
  SYNC_KNOWLEDGE_MERGED:
    "Merged the diverged knowledge branch and pushed the result.",
  SYNC_KNOWLEDGE_FAIL: "Knowledge branch sync failed: ",
  SYNC_KNOWLEDGE_PUSH_FAIL:
    "The knowledge branch was not pushed, so nobody else has it yet. Nothing is lost here; run `docuvia sync-knowledge` again when the remote accepts it. ",

  // Hooks Command (issue #42 §7.4) -- docuvia hooks list/enable/disable/check
  HOOKS_HEADER: "Docuvia Hooks",
  HOOKS_COL_NAME: "Hook",
  HOOKS_COL_STATUS: "Status",
  HOOKS_COL_EFFECT: "What it does",
  HOOKS_EFFECTS: {
    [HookNames.CONTEXT_INJECTION]:
      "Adds decisions and callers to searches of Claude Code",
    [HookNames.COMMIT_L3_WRITE]: "Writes the decisions that wait for a commit",
    [HookNames.TIER_B_C_PREPUSH]:
      "On git push: analyzes more, sends the graph to the remote",
  },
  HOOKS_STATUS_ENABLED: "enabled",
  HOOKS_STATUS_DISABLED: "disabled",
  HOOKS_LIST_FAIL: "Failed to list hooks: ",
  HOOKS_SET_FAIL: "Failed to update hook: ",
  HOOKS_ENABLED: (hookName: string) => `Enabled hook: ${hookName}`,
  HOOKS_DISABLED: (hookName: string) => `Disabled hook: ${hookName}`,
  HOOKS_INVALID_NAME: (hookName: string | undefined, validNames: string[]) =>
    `Unknown hook '${hookName ?? ""}' -- valid names: ${validNames.join(", ")}`,
  HOOKS_UNKNOWN_SUBCOMMAND: (subcommand: string | undefined) =>
    `Unknown 'docuvia hooks' subcommand '${subcommand ?? ""}' -- expected list, enable or disable. Run \`docuvia hooks --help\`.`,
  CALL_RESOLUTION_QUARANTINE_HEADER: "Call-resolution Rule Quarantines",
  CALL_RESOLUTION_QUARANTINE_AUDIT_HEADER: "Quarantine Clear Audit",
  CALL_RESOLUTION_QUARANTINE_CLEAR_PREVIEW: "Quarantine Clear Preview",
  CALL_RESOLUTION_QUARANTINE_NONE: "No active call-resolution quarantines.",
  CALL_RESOLUTION_QUARANTINE_ALREADY_CLEARED:
    "No active quarantine exists; the latest clear audit is unchanged.",
  CALL_RESOLUTION_QUARANTINE_CLEAR_SUCCESS: (signature: string) =>
    `Cleared call-resolution quarantine for ${signature}.`,
  CALL_RESOLUTION_QUARANTINE_LIST_FAIL:
    "Failed to list call-resolution quarantines: ",
  CALL_RESOLUTION_QUARANTINE_CLEAR_FAIL:
    "Failed to clear call-resolution quarantine: ",
  CALL_RESOLUTION_QUARANTINE_INVALID_SUBCOMMAND: (
    subcommand: string | undefined,
  ) =>
    `Unknown 'docuvia call-resolution quarantine' subcommand '${subcommand ?? ""}' -- expected list or clear`,
  CALL_RESOLUTION_QUARANTINE_USAGE:
    "Usage: docuvia call-resolution quarantine list | clear <ruleSignature> (--artifact <path> --trusted-inputs <path> | --operator <identity> --reason <text>)",
  CALL_RESOLUTION_QUARANTINE_EVIDENCE_REQUIRED:
    "Clear requires either --artifact with --trusted-inputs, or both --operator and --reason.",
  CALL_RESOLUTION_QUARANTINE_EVIDENCE_EXCLUSIVE:
    "Give either --operator with --reason, or --artifact with --trusted-inputs.",
  CALL_RESOLUTION_QUARANTINE_COL_SIGNATURE: "Rule signature",
  CALL_RESOLUTION_QUARANTINE_COL_CREATED: "Quarantined at",
  CALL_RESOLUTION_QUARANTINE_COL_REASON: "Reason",
  CALL_RESOLUTION_QUARANTINE_COL_PREVIOUS_HASH: "Previous config SHA-256",
  CALL_RESOLUTION_QUARANTINE_COL_NEW_HASH: "New config SHA-256",
  CALL_RESOLUTION_QUARANTINE_COL_METHOD: "Clear method",
  CALL_RESOLUTION_QUARANTINE_COL_EVIDENCE: "Evidence SHA-256",
  CALL_RESOLUTION_QUARANTINE_COL_OPERATOR: "Operator",
  CALL_RESOLUTION_QUARANTINE_COL_CLEARED: "Cleared at",
};

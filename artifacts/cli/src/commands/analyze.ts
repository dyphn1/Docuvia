import { versionedJson } from "../logging/version-warnings.js";
import process from "process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { z } from "zod";
import {
  docuviaMemory,
  DocuviaError,
  ErrorCodes,
  MemoryKeys,
  LogLevels,
  UTF8_ENCODING,
  DecisionNodeType,
  AnalyzeResultKind as ANALYZE_RESULT_KIND,
  NotAttachedReasons,
} from "@workspace/contracts";
import { docuviaApi } from "@workspace/ui-core";
import "../registration.js";
import { ui } from "../ui/wizard.js";
import { createPinoBackedLogger } from "../logging/create-logger.js";
import {
  CLI_OUTPUT_FORMATS,
  type CliOutputFormat,
} from "../constants/cli-flags.js";
import { wireSpinnerLogs } from "../utils/wire-spinner-logs.js";
import { UI_MESSAGES } from "../constants/ui-messages.js";
import { OUTPUT_FORMAT_MARKERS } from "../constants/cli-output-markers.js";
import { readStdin } from "../utils/read-stdin.js";
import { envNumber } from "../utils/env-number.js";
import { parseLspArgs } from "../utils/lsp-args.js";

type AnalyzeResult = Awaited<ReturnType<typeof docuviaApi.analyze>>;
type AnalyzeSpinner = ReturnType<typeof ui.spinner>;

/** What `--agent-authored` reads. A mistake is an error here and not corrected silently, as for
 *  the LLM: an agent can fix its input. */
const AgentAuthoredDecisionSchema = z.object({
  title: z.string().min(1),
  content: z.string(),
  nodeType: z.nativeEnum(DecisionNodeType),
  confidence: z.number().min(0).max(1),
});
const AgentAuthoredPayloadSchema = z.object({
  decisions: z.array(AgentAuthoredDecisionSchema),
});
type AgentAuthoredPayload = z.infer<typeof AgentAuthoredPayloadSchema>;

export interface AnalyzeCommandOptions {
  format?: CliOutputFormat;
  /** `--escalate-to-lsp` (PLAT-007 Tier B; phase1-decision-integration.md §8). Ignored when
   *  `targetPath` is also given -- focused decision extraction takes priority. */
  escalateToLsp?: boolean;
  /** `--fallback-ast` -- skips D2's interactive gate prompt entirely (§8c), proceeding straight
   *  to the honest-degradation path if LSP isn't ready. */
  fallbackAst?: boolean;
  /** `--interactive`/`-i` (IFCE-004) -- opt-in signal that D2's Tier B gate prompt (§8c) is
   *  allowed to fire. Without it, an unready LSP always degrades honestly with no prompt. */
  isInteractive?: boolean;
  force?: boolean;
  /** `--lsp-timeout=` -- takes precedence over `DOCUVIA_LSP_TIMEOUT_MS` (see
   *  `resolveTierBEnvConfig`). `0` means "never time out". */
  lspTimeoutMs?: number;
  /** How many language servers to run. Overrides `DOCUVIA_LSP_MAX_PROCESSES`; by default it
   *  depends on the cores and the memory. */
  lspProcesses?: number;
  /** `--full` (typescript-cli-benchmark.md §5.3/§5.7 item 1) -- pre-populates `tierBQueue` with
   *  every currently-tracked file before the batch drains it. Ignored when `escalateToLsp` is not
   *  also set. */
  full?: boolean;
  /** `--agent-authored` (issue #42, roadmap items 32-34) -- skips `resolveAnalyzeLlmConfig()`/the
   *  LLM call entirely; the decisions JSON is read from stdin (default) or `--decisions-file` and
   *  persisted verbatim with `source='agent-authored'`. Requires `targetPath`. */
  agentAuthored?: boolean;
  /** `--decisions-file=<path>` -- reads the `--agent-authored` payload from a file instead of
   *  stdin. Ignored when `agentAuthored` is not also set. */
  decisionsFile?: string;
  /** `--stage` (issue #42, Decision 2's two-stage stage-and-flush design §8.1) -- appends the
   *  payload into `.docuvia/pending-l3-decisions.json` instead of writing straight to
   *  `l3_nodes`. Ignored when `agentAuthored` is not also set. */
  stage?: boolean;
  /** `--flush-staged-l3` (issue #42 §8.2) -- a fourth, mutually-exclusive `analyze` mode: no
   *  `targetPath` required (and ignored if given -- this flag wins). Checked before every other
   *  dispatch. */
  flushStagedL3?: boolean;
  /** `--tier-c-all` (issue #145): drains every queued Tier C item in one run. */
  tierCAll?: boolean;
}

interface AnalyzeLlmConfig {
  llmBaseUrl: string;
  llmApiKey: string | undefined;
  llmModel: string;
}

/** Reads the LLM env vars required for focused (`targetPath`) analysis; `null` when incomplete. */
function resolveAnalyzeLlmConfig(): AnalyzeLlmConfig | null {
  const llmBaseUrl = process.env.AI_DOCUVIA_INTEGRATIONS_OPENAI_BASE_URL;
  const llmApiKey = process.env.AI_DOCUVIA_INTEGRATIONS_OPENAI_API_KEY;
  const llmModel =
    process.env.AI_DOCUVIA_MODEL || process.env.AI_DOCUVIA_FAST_MODEL;

  if (!llmBaseUrl || !llmModel) return null;
  return { llmBaseUrl, llmApiKey, llmModel };
}

/** Reads the decisions from a file or stdin. `undefined` when there is neither, which the caller
 *  reports. Throws `INVALID_INPUT` for anything malformed. */
async function resolveAgentAuthoredPayload(
  decisionsFile: string | undefined,
): Promise<AgentAuthoredPayload | undefined> {
  const raw = decisionsFile
    ? await fs.readFile(decisionsFile, UTF8_ENCODING)
    : process.stdin.isTTY
      ? undefined
      : await readStdin();
  if (!raw) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new DocuviaError(
      ErrorCodes.INVALID_INPUT,
      UI_MESSAGES.ANALYZE_AGENT_AUTHORED_INVALID_JSON(String(err)),
    );
  }

  const result = AgentAuthoredPayloadSchema.safeParse(parsed);
  if (!result.success) {
    throw new DocuviaError(
      ErrorCodes.INVALID_INPUT,
      UI_MESSAGES.ANALYZE_AGENT_AUTHORED_INVALID_SHAPE(result.error.message),
    );
  }
  return result.data;
}

interface TierBEnvConfig {
  lspBinaryOverride: string | undefined;
  lspArgsOverride: string[] | undefined;
  lspTimeoutMs: number | undefined;
  lspMaxProcesses: number | undefined;
  tierBCommitCap: number | undefined;
}

interface TierCEnvConfig {
  dailyCallCap: number | undefined;
  dailyTokenCap: number | undefined;
  wallClockMs: number | undefined;
  itemCap: number | undefined;
  loadThreshold: number | undefined;
}

/** §9c/§9d/§9f's config-tunable Tier C overrides, read once from `process.env` here
 *  (Presentation layer only) and injected via `docuviaMemory` -- mirrors
 *  `resolveTierBEnvConfig`'s shape. */
function resolveTierCEnvConfig(): TierCEnvConfig {
  const loadThreshold = Number(
    process.env.DOCUVIA_TIER_C_LOAD_THRESHOLD || undefined,
  );
  return {
    dailyCallCap: envNumber("DOCUVIA_TIER_C_DAILY_CALL_CAP", 0),
    dailyTokenCap: envNumber("DOCUVIA_TIER_C_DAILY_TOKEN_CAP", 0),
    wallClockMs: envNumber("DOCUVIA_TIER_C_WALL_CLOCK_MS", 0),
    itemCap: envNumber("DOCUVIA_TIER_C_ITEM_CAP", 0),
    loadThreshold: loadThreshold >= 0 ? loadThreshold : undefined,
  };
}

/** The settings of the language server from the environment. A flag wins over its variable. */
function resolveTierBEnvConfig(
  cliLspTimeoutMs?: number,
  cliLspProcesses?: number,
): TierBEnvConfig {
  const lspArgsRaw = process.env.DOCUVIA_LSP_ARGS;

  return {
    lspBinaryOverride: process.env.DOCUVIA_LSP_BINARY,
    // Issue #74: the old `.split(" ")` handed quoted args to the LSP as literal `"bar`/`baz"`
    // tokens; parseLspArgs accepts a JSON array form and otherwise splits POSIX-style.
    lspArgsOverride: parseLspArgs(lspArgsRaw),
    lspTimeoutMs: cliLspTimeoutMs ?? envNumber("DOCUVIA_LSP_TIMEOUT_MS", 0),
    lspMaxProcesses:
      cliLspProcesses ?? envNumber("DOCUVIA_LSP_MAX_PROCESSES", 1),
    tierBCommitCap: envNumber("DOCUVIA_TIER_B_COMMIT_CAP", 0),
  };
}

function printAutoFullIngestionResult(
  result: Extract<
    AnalyzeResult,
    { kind: typeof ANALYZE_RESULT_KIND.AUTO_FULL_INGESTION }
  >,
  spinner: AnalyzeSpinner,
): void {
  spinner.succeed(UI_MESSAGES.ANALYZE_AUTO_FULL_SUCCESS);
  ui.info(UI_MESSAGES.ANALYZE_PROJECT_TYPE + result.projectType);
  ui.info(
    UI_MESSAGES.ANALYZE_SUGGESTED_TAGS +
      (result.suggestedTags.join(", ") || UI_MESSAGES.ANALYZE_NONE),
  );
  ui.info(
    UI_MESSAGES.ANALYZE_AUTO_FULL_SUMMARY(
      result.filesParsed,
      result.filesRequested,
      result.filesFailed,
    ),
  );
}

function printAutoDeltaResult(
  result: Extract<
    AnalyzeResult,
    { kind: typeof ANALYZE_RESULT_KIND.AUTO_DELTA }
  >,
  spinner: AnalyzeSpinner,
): void {
  spinner.succeed(UI_MESSAGES.ANALYZE_AUTO_DELTA_SUCCESS);
  ui.info(
    UI_MESSAGES.ANALYZE_AUTO_DELTA_SUMMARY(
      result.filesReparsed,
      result.filesDeleted,
      result.tierBQueued,
    ),
  );
}

function printFocusedResult(
  result: Extract<
    AnalyzeResult,
    { kind: typeof ANALYZE_RESULT_KIND.DECISION_EXTRACTION }
  >,
  spinner: AnalyzeSpinner,
): void {
  spinner.succeed(UI_MESSAGES.ANALYZE_FOCUSED_SUCCESS);
  if (result.decisions.length === 0) {
    ui.info(UI_MESSAGES.ANALYZE_FOCUSED_NONE);
    return;
  }
  for (const decision of result.decisions) {
    ui.info(
      UI_MESSAGES.ANALYZE_DECISION_LINE(
        decision.nodeType,
        decision.title,
        decision.confidence,
      ),
    );
    if (decision.content) {
      ui.log(UI_MESSAGES.ANALYZE_DECISION_CONTENT_PREFIX + decision.content);
    }
  }
  ui.info(
    UI_MESSAGES.ANALYZE_FOCUSED_PERSISTED(result.persisted, result.deduped),
  );
  if (result.isOnlyLocal) ui.warn(UI_MESSAGES.ANALYZE_DECISIONS_ONLY_LOCAL);
  if (result.stagedUntilIngested && result.notAttachedReason) {
    ui.warn(
      UI_MESSAGES.ANALYZE_AGENT_AUTHORED_STAGED_UNTIL_INGESTED(
        result.stagedUntilIngested,
        result.notAttachedReason === NotAttachedReasons.NO_GRAPH,
      ),
    );
  }
}

function printTierBBatchResult(
  result: Extract<
    AnalyzeResult,
    { kind: typeof ANALYZE_RESULT_KIND.TIER_B_BATCH }
  >,
  spinner: AnalyzeSpinner,
  fallbackAst: boolean,
): void {
  if (result.degraded) {
    spinner.succeed(
      UI_MESSAGES.ANALYZE_TIER_B_DEGRADED(result.degradedReason ?? ""),
    );
    // The server ended during the batch. That is a failure like one that is not ready at the
    // start, or it would look like a success. With `--fallback-ast` it is not: a push must not
    // be blocked.
    if (!fallbackAst) process.exitCode = 1;
  } else {
    spinner.succeed(
      result.complete === false
        ? UI_MESSAGES.ANALYZE_TIER_B_INCOMPLETE
        : UI_MESSAGES.ANALYZE_TIER_B_SUCCESS,
    );
    ui.info(
      UI_MESSAGES.ANALYZE_TIER_B_SUMMARY(
        result.filesProcessed,
        result.edgesApplied,
        result.filesFailed,
        result.filesFailedPermanent,
        result.filesSkippedNotApplicable ?? 0,
        Boolean(result.zeroProgressWatchdogTripped),
      ),
    );
  }
  for (const language of result.languages ?? []) {
    ui.info(
      UI_MESSAGES.ANALYZE_TIER_B_LANGUAGE(
        language.languageId,
        language.filesProcessed,
        language.reason,
      ),
    );
  }
  printTierCSummary(result);
}

/** Tier C's drain summary (§9), appended after Tier B's own -- no separate spinner/header. */
function printTierCSummary(
  result: Extract<
    AnalyzeResult,
    { kind: typeof ANALYZE_RESULT_KIND.TIER_B_BATCH }
  >,
): void {
  if (result.tierCQueued === 0) return;
  if (result.tierCSkipped) {
    ui.info(
      UI_MESSAGES.ANALYZE_TIER_C_SKIPPED(result.tierCSkippedReason ?? ""),
    );
    return;
  }
  ui.info(
    UI_MESSAGES.ANALYZE_TIER_C_SUMMARY(
      result.tierCProcessed,
      result.tierCPersisted,
      result.tierCFailed,
    ),
  );
}

/** Says when the hook is turned off, which is not the same as having nothing to write. */
function printFlushStagedL3Result(
  result: Extract<
    AnalyzeResult,
    { kind: typeof ANALYZE_RESULT_KIND.FLUSH_STAGED_L3 }
  >,
  spinner: AnalyzeSpinner,
): void {
  if (result.skippedDisabled) {
    spinner.succeed(UI_MESSAGES.ANALYZE_FLUSH_STAGED_L3_DISABLED_SUCCESS);
    return;
  }
  spinner.succeed(UI_MESSAGES.ANALYZE_FLUSH_STAGED_L3_SUCCESS);
  ui.info(
    UI_MESSAGES.ANALYZE_FLUSH_STAGED_L3_SUMMARY(
      result.flushed,
      result.deduped,
      result.stillPending,
    ),
  );
  // Issue #57: a flush that hit the no-graph-to-attach path must say so on the console, not just
  // in the JSONL log -- otherwise a never-ingested graph looks like "pending forever" with no hint
  // that `docuvia init` is the fix.
  if (result.noGraphToAttach) {
    ui.warn(UI_MESSAGES.ANALYZE_FLUSH_STAGED_L3_NO_GRAPH_ADVICE);
  }
}

function printJsonBatch(result: AnalyzeResult, fallbackAst: boolean): void {
  ui.log(versionedJson(result));
  if (
    result.kind === ANALYZE_RESULT_KIND.TIER_B_BATCH &&
    result.degraded &&
    !fallbackAst
  )
    process.exitCode = 1;
}

function printAnalyzeResult(
  result: AnalyzeResult,
  spinner: AnalyzeSpinner | undefined,
  fallbackAst: boolean,
): void {
  if (!spinner) return printJsonBatch(result, fallbackAst);
  switch (result.kind) {
    case ANALYZE_RESULT_KIND.AUTO_FULL_INGESTION:
      printAutoFullIngestionResult(result, spinner);
      break;
    case ANALYZE_RESULT_KIND.AUTO_DELTA:
      printAutoDeltaResult(result, spinner);
      break;
    case ANALYZE_RESULT_KIND.AUTO_DELTA_NOOP:
      spinner.succeed(
        result.dirtyWorktree
          ? UI_MESSAGES.ANALYZE_AUTO_NOOP_DIRTY_WORKTREE_SUCCESS
          : UI_MESSAGES.ANALYZE_AUTO_NOOP_SUCCESS,
      );
      break;
    case ANALYZE_RESULT_KIND.DECISION_EXTRACTION:
      printFocusedResult(result, spinner);
      break;
    case ANALYZE_RESULT_KIND.TIER_B_BATCH:
      printTierBBatchResult(result, spinner, fallbackAst);
      break;
    case ANALYZE_RESULT_KIND.FLUSH_STAGED_L3:
      printFlushStagedL3Result(result, spinner);
      break;
  }
}

function startAnalyzeSpinner(
  targetPath: string | undefined,
  escalateToLsp: boolean,
  stage = false,
): AnalyzeSpinner {
  ui.header(
    stage
      ? UI_MESSAGES.ANALYZE_STAGE_HEADER
      : targetPath
        ? UI_MESSAGES.ANALYZE_FOCUSED_HEADER
        : escalateToLsp
          ? UI_MESSAGES.ANALYZE_TIER_B_HEADER
          : UI_MESSAGES.ANALYZE_HEADER,
  );
  return ui
    .spinner(
      stage
        ? UI_MESSAGES.ANALYZE_STAGE_START +
            targetPath +
            OUTPUT_FORMAT_MARKERS.ELLIPSIS
        : targetPath
          ? UI_MESSAGES.ANALYZE_FOCUSED_START +
            targetPath +
            OUTPUT_FORMAT_MARKERS.ELLIPSIS
          : escalateToLsp
            ? UI_MESSAGES.ANALYZE_TIER_B_START
            : UI_MESSAGES.ANALYZE_START,
    )
    .start();
}

function setupAnalyzeMemory(
  scopeId: string,
  cwd: string,
  targetPath: string | undefined,
  llmConfig: AnalyzeLlmConfig | undefined,
  escalateToLsp: boolean,
  force?: boolean,
  lspTimeoutMs?: number,
  lspProcesses?: number,
  full?: boolean,
  tierCAll?: boolean,
  fallbackAst?: boolean,
): void {
  docuviaMemory.createScope(scopeId);
  docuviaMemory.set(scopeId, MemoryKeys.WORKSPACE_ROOT, cwd);
  if (force) {
    docuviaMemory.set(scopeId, MemoryKeys.FORCE, true);
  }
  if (targetPath && llmConfig) {
    docuviaMemory.set(scopeId, MemoryKeys.TARGET_PATH, targetPath);
    docuviaMemory.set(scopeId, MemoryKeys.LLM_BASE_URL, llmConfig.llmBaseUrl);
    docuviaMemory.set(scopeId, MemoryKeys.LLM_MODEL, llmConfig.llmModel);
  } else if (escalateToLsp) {
    docuviaMemory.set(scopeId, MemoryKeys.ESCALATE_TO_LSP, true);
    if (full) {
      docuviaMemory.set(scopeId, MemoryKeys.TIER_B_FULL_RESYNC, true);
    }
    if (fallbackAst) {
      docuviaMemory.set(scopeId, MemoryKeys.TIER_B_FALLBACK_AST, true);
    }
    if (tierCAll) {
      docuviaMemory.set(scopeId, MemoryKeys.TIER_C_DRAIN_ALL, true);
    }
    setTierBEnvMemory(scopeId, lspTimeoutMs, lspProcesses);
    setTierCMemory(scopeId, llmConfig);
  } else {
    // The reminder after a commit follows DOCUVIA_TIER_B_COMMIT_CAP too.
    setTierBEnvMemory(scopeId);
  }
}

/** The LLM is optional here. Its key is not stored in memory but handed over directly (#109). */
function setTierCMemory(
  scopeId: string,
  llmConfig: AnalyzeLlmConfig | undefined,
): void {
  if (llmConfig) {
    docuviaMemory.set(scopeId, MemoryKeys.LLM_BASE_URL, llmConfig.llmBaseUrl);
    docuviaMemory.set(scopeId, MemoryKeys.LLM_MODEL, llmConfig.llmModel);
  }

  const envConfig = resolveTierCEnvConfig();
  if (envConfig.dailyCallCap !== undefined) {
    docuviaMemory.set(
      scopeId,
      MemoryKeys.TIER_C_DAILY_CALL_CAP,
      envConfig.dailyCallCap,
    );
  }
  if (envConfig.dailyTokenCap !== undefined) {
    docuviaMemory.set(
      scopeId,
      MemoryKeys.TIER_C_DAILY_TOKEN_CAP,
      envConfig.dailyTokenCap,
    );
  }
  if (envConfig.wallClockMs !== undefined) {
    docuviaMemory.set(
      scopeId,
      MemoryKeys.TIER_C_WALL_CLOCK_MS,
      envConfig.wallClockMs,
    );
  }
  if (envConfig.itemCap !== undefined) {
    docuviaMemory.set(scopeId, MemoryKeys.TIER_C_ITEM_CAP, envConfig.itemCap);
  }
  if (envConfig.loadThreshold !== undefined) {
    docuviaMemory.set(
      scopeId,
      MemoryKeys.TIER_C_LOAD_THRESHOLD,
      envConfig.loadThreshold,
    );
  }
}

/** Injects §8b/§8f's env-var/CLI-flag overrides into `scopeId` -- shared by `setupAnalyzeMemory`
 *  and the gate-check scope in `analyzeCommand`. */
function setTierBEnvMemory(
  scopeId: string,
  cliLspTimeoutMs?: number,
  cliLspProcesses?: number,
): void {
  const envConfig = resolveTierBEnvConfig(cliLspTimeoutMs, cliLspProcesses);
  if (envConfig.lspBinaryOverride !== undefined) {
    docuviaMemory.set(
      scopeId,
      MemoryKeys.LSP_BINARY_OVERRIDE,
      envConfig.lspBinaryOverride,
    );
  }
  if (envConfig.lspArgsOverride !== undefined) {
    docuviaMemory.set(
      scopeId,
      MemoryKeys.LSP_ARGS_OVERRIDE,
      envConfig.lspArgsOverride,
    );
  }
  if (envConfig.lspTimeoutMs !== undefined) {
    docuviaMemory.set(
      scopeId,
      MemoryKeys.LSP_TIMEOUT_MS,
      envConfig.lspTimeoutMs,
    );
  }
  if (envConfig.lspMaxProcesses !== undefined) {
    docuviaMemory.set(
      scopeId,
      MemoryKeys.LSP_MAX_PROCESSES,
      envConfig.lspMaxProcesses,
    );
  }
  if (envConfig.tierBCommitCap !== undefined) {
    docuviaMemory.set(
      scopeId,
      MemoryKeys.TIER_B_COMMIT_CAP,
      envConfig.tierBCommitCap,
    );
  }
}

function handleAnalyzeError(
  error: unknown,
  targetPath: string | undefined,
  escalateToLsp: boolean,
  spinner: AnalyzeSpinner | undefined,
): void {
  if (!spinner) throw error;
  const message =
    error instanceof DocuviaError || error instanceof Error
      ? error.message
      : String(error);
  const prefix = targetPath
    ? UI_MESSAGES.ANALYZE_FOCUSED_FAIL
    : escalateToLsp
      ? UI_MESSAGES.ANALYZE_TIER_B_FAIL
      : UI_MESSAGES.ANALYZE_FAIL;
  spinner.fail(prefix + message);
  // process.exitCode (not process.exit()) for both branches — the targetPath branch follows
  // a real network call (LLM chat completion); forcing an immediate exit while fetch/undici
  // handles are still closing crashes natively on Windows. See publish.ts's identical fix.
  process.exitCode = 1;
}

/** Checks that a language server is ready, unless `--fallback-ast` was given. With `-i` it asks
 *  whether to go on; otherwise it fails, because a batch without a server takes its time and
 *  looks like a good one. Returns whether to run. */
async function confirmTierBGateOrAbort(
  cwd: string,
  isInteractive: boolean,
  lspTimeoutMs?: number,
): Promise<boolean> {
  const scopeId = crypto.randomUUID();
  docuviaMemory.createScope(scopeId);
  docuviaMemory.set(scopeId, MemoryKeys.WORKSPACE_ROOT, cwd);
  setTierBEnvMemory(scopeId, lspTimeoutMs);

  try {
    const logger = createPinoBackedLogger();
    const availability = await docuviaApi.checkTierBGate(scopeId, logger);
    if (availability.available) return true;

    if (!isInteractive) {
      ui.error(
        UI_MESSAGES.ANALYZE_TIER_B_GATE_FAILED(availability.reason ?? ""),
      );
      process.exitCode = 1;
      return false;
    }

    ui.warn(
      UI_MESSAGES.ANALYZE_TIER_B_GATE_NOT_READY(availability.reason ?? ""),
    );
    const proceed = await ui.askConfirm(
      UI_MESSAGES.ANALYZE_TIER_B_GATE_PROMPT,
      true,
    );
    if (!proceed) ui.info(UI_MESSAGES.ANALYZE_TIER_B_GATE_DECLINED);
    return proceed;
  } finally {
    docuviaMemory.deleteScope(scopeId);
  }
}

/**
 * `analyze <targetPath> --agent-authored`'s own run (issue #42) -- a pure data write, no LLM
 * config/spinner-text-on-LLM-progress concerns. Bypasses `setupAnalyzeMemory()` entirely (a
 *  dedicated small setup block here, rather than growing that function's already-8-positional-
 *  argument signature with a 9th/10th case) and sets `MemoryKeys.TARGET_PATH`/
 *  `MemoryKeys.AGENT_AUTHORED_DECISIONS` directly. Reuses
 * `printAnalyzeResult`/`handleAnalyzeError` unchanged -- agent-authored mode returns the exact
 * same `DECISION_EXTRACTION` result shape the LLM path does (§5.4's "free win").
 *
 * `options.stage` (issue #42, Decision 2's two-stage stage-and-flush design §8.1) branches to
 * `docuviaApi.stageAgentAuthoredDecisions` instead of `docuviaApi.analyze` -- same memory setup,
 * different API entry point, since staging never touches `l3_nodes`/`AnalyzeWorkflow.execute()`'s
 * dispatch chain at all.
 */
async function runAgentAuthoredAnalyze(
  targetPath: string,
  cwd: string,
  options: AnalyzeCommandOptions,
): Promise<void> {
  let payload: AgentAuthoredPayload | undefined;
  try {
    payload = await resolveAgentAuthoredPayload(options.decisionsFile);
  } catch (error: unknown) {
    const message =
      error instanceof DocuviaError || error instanceof Error
        ? error.message
        : String(error);
    ui.error(message);
    process.exitCode = 1;
    return;
  }
  if (!payload) {
    ui.error(UI_MESSAGES.ANALYZE_AGENT_AUTHORED_MISSING_PAYLOAD);
    process.exitCode = 1;
    return;
  }

  const spinner = startAnalyzeSpinner(targetPath, false, options.stage);
  const scopeId = crypto.randomUUID();
  const logger = createPinoBackedLogger();
  logger.onLog((event) => {
    if (event.level === LogLevels.INFO) spinner.text = event.message;
  });

  docuviaMemory.createScope(scopeId);
  docuviaMemory.set(scopeId, MemoryKeys.WORKSPACE_ROOT, cwd);
  docuviaMemory.set(scopeId, MemoryKeys.TARGET_PATH, targetPath);
  docuviaMemory.set(
    scopeId,
    MemoryKeys.AGENT_AUTHORED_DECISIONS,
    payload.decisions,
  );

  try {
    if (options.stage) {
      const staged = await docuviaApi.stageAgentAuthoredDecisions(
        scopeId,
        logger,
      );
      spinner.succeed(UI_MESSAGES.ANALYZE_STAGE_SUCCESS);
      ui.info(UI_MESSAGES.ANALYZE_STAGE_SUMMARY(staged.staged));
    } else {
      const result = await docuviaApi.analyze(scopeId, logger);
      printAnalyzeResult(result, spinner, false);
    }
  } catch (error: unknown) {
    handleAnalyzeError(error, targetPath, false, spinner);
  } finally {
    docuviaMemory.deleteScope(scopeId);
  }
}

/** Writes the decisions that waited for this commit. */
async function runFlushStagedL3Analyze(cwd: string): Promise<void> {
  ui.header(UI_MESSAGES.ANALYZE_FLUSH_STAGED_L3_HEADER);
  const spinner = ui.spinner(UI_MESSAGES.ANALYZE_FLUSH_STAGED_L3_START).start();
  const scopeId = crypto.randomUUID();
  const logger = createPinoBackedLogger();
  logger.onLog((event) => {
    if (event.level === LogLevels.INFO) spinner.text = event.message;
  });

  docuviaMemory.createScope(scopeId);
  docuviaMemory.set(scopeId, MemoryKeys.WORKSPACE_ROOT, cwd);
  docuviaMemory.set(scopeId, MemoryKeys.FLUSH_STAGED_L3, true);

  try {
    const result = await docuviaApi.analyze(scopeId, logger);
    printAnalyzeResult(result, spinner, false);
  } catch (error: unknown) {
    handleAnalyzeError(error, undefined, false, spinner);
  } finally {
    docuviaMemory.deleteScope(scopeId);
  }
}

/** Returns whether `--agent-authored` was given and handled. */
async function dispatchAgentAuthored(
  targetPath: string | undefined,
  cwd: string,
  options: AnalyzeCommandOptions,
): Promise<boolean> {
  if (!options.agentAuthored) return false;

  // Checked first, before any I/O: --agent-authored without a positional target path is a hard
  // failure (mirrors impact.ts's missing-target guard), and a target path is required either way
  // to resolve the L3 anchor.
  if (!targetPath) {
    ui.error(UI_MESSAGES.ANALYZE_AGENT_AUTHORED_MISSING_TARGET);
    process.exitCode = 1;
    return true;
  }
  await runAgentAuthoredAnalyze(targetPath, cwd, options);
  return true;
}

/** Before every other mode; a path is ignored. */
async function dispatchFlushStagedL3(
  cwd: string,
  options: AnalyzeCommandOptions,
): Promise<boolean> {
  if (!options.flushStagedL3) return false;
  await runFlushStagedL3Analyze(cwd);
  return true;
}

/**
 * Thin caller of `docuviaApi.analyze()` — five modes (mutually exclusive; `--flush-staged-l3`
 * wins outright over everything else, then `targetPath` wins if somehow more than one of the
 * remaining four are given):
 * - `--flush-staged-l3` (issue #42 §8.2): the post-commit hook's drain of
 *   `.docuvia/pending-l3-decisions.json` -- no `targetPath` required (any given is ignored). See
 *   `runFlushStagedL3Analyze`. Checked first, ahead of every other dispatch.
 * - No `targetPath`, no `--escalate-to-lsp`: auto mode (PLAT-007 Tier A;
 *   phase1-decision-integration.md §6) — a sha fast-path no-op, full ingestion (empty graph), or
 *   delta ingestion (non-empty graph, `HEAD` moved), each reported with its own
 *   `result.kind`-specific summary below.
 * - `targetPath` + `--agent-authored`: a pure data write of an AI coding agent's own already-
 *   produced decisions (issue #42, roadmap items 32-34) — skips the LLM entirely; see
 *   `runAgentAuthoredAnalyze`. Checked before the plain `targetPath` (LLM) branch below.
 *   `--agent-authored --stage` (issue #42 §8.1) is a variant of this same dispatch that appends
 *   to the staging file instead of writing straight to `l3_nodes`.
 * - `targetPath` given (no `--agent-authored`): focused LLM decision extraction (mirrors old
 *   Docuvia's `runFocusedExtraction`/the old `extract` command). Requires
 *   `AI_DOCUVIA_INTEGRATIONS_OPENAI_BASE_URL` and a model
 *   (`AI_DOCUVIA_MODEL`/`AI_DOCUVIA_FAST_MODEL`) to be set; missing env vars are a hard failure
 *   (exit 1) rather than a silent skip — unlike `publish.ts`'s missing-env behavior — because a
 *   user who explicitly asked to analyze a path expects LLM extraction to actually run.
 * - `--escalate-to-lsp`: the Tier B batch (PLAT-007 Tier B; phase1-decision-integration.md §8) —
 *   a sibling mode, never combined with auto mode's own dispatch (it consumes the queue Tier A
 *   already accumulated, never re-runs Tier A itself). D2's gate (`confirmTierBGateOrAbort`) runs
 *   for every invocation without `--fallback-ast`: interactive gets a prompt, non-interactive now
 *   hard-fails on an unready environment instead of silently degrading. Only `--fallback-ast`
 *   (the pre-push hook's own invocation) skips the gate entirely, straight to the workflow's own
 *   honest-degradation path.
 */
export async function analyzeCommand(
  targetPath?: string,
  cwd: string = process.cwd(),
  options: AnalyzeCommandOptions = {},
) {
  if (await dispatchFlushStagedL3(cwd, options)) return;
  if (await dispatchAgentAuthored(targetPath, cwd, options)) return;
  await runStandardAnalyze(targetPath, cwd, options);
}

/** Every mode without `--agent-authored` and `--flush-staged-l3`. */
function standardSpinner(
  targetPath: string | undefined,
  escalateToLsp: boolean,
  format?: CliOutputFormat,
) {
  if (escalateToLsp && format === CLI_OUTPUT_FORMATS.JSON) return undefined;
  return startAnalyzeSpinner(targetPath, escalateToLsp);
}

async function runStandardAnalyze(
  targetPath: string | undefined,
  cwd: string,
  options: AnalyzeCommandOptions,
): Promise<void> {
  let llmConfig: AnalyzeLlmConfig | undefined;
  const escalateToLsp = !targetPath && Boolean(options.escalateToLsp);

  if (targetPath) {
    const resolved = resolveAnalyzeLlmConfig();
    if (!resolved) {
      ui.error(UI_MESSAGES.ANALYZE_LLM_MISSING_ENV);
      process.exitCode = 1;
      return;
    }
    llmConfig = resolved;
  } else if (escalateToLsp) {
    // The LLM is optional here.
    llmConfig = resolveAnalyzeLlmConfig() ?? undefined;
    if (!options.fallbackAst) {
      const proceed = await confirmTierBGateOrAbort(
        cwd,
        Boolean(options.isInteractive),
        options.lspTimeoutMs,
      );
      if (!proceed) return;
    }
  }

  const spinner = standardSpinner(targetPath, escalateToLsp, options.format);
  const scopeId = crypto.randomUUID();
  const logger = createPinoBackedLogger();
  wireSpinnerLogs(logger, spinner);

  setupAnalyzeMemory(
    scopeId,
    cwd,
    targetPath,
    llmConfig,
    escalateToLsp,
    options.force,
    options.lspTimeoutMs,
    options.lspProcesses,
    options.full,
    options.tierCAll,
    options.fallbackAst,
  );

  try {
    const result = await docuviaApi.analyze(
      scopeId,
      logger,
      llmConfig?.llmApiKey,
    );
    printAnalyzeResult(result, spinner, Boolean(options.fallbackAst));
  } catch (error: unknown) {
    handleAnalyzeError(error, targetPath, escalateToLsp, spinner);
  } finally {
    docuviaMemory.deleteScope(scopeId);
  }
}

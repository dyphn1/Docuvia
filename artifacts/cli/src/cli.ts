#!/usr/bin/env node
import * as dotenv from "dotenv";
import process from "process";
import pc from "picocolors";

import "./registration.js";
import { withVersionWarnings } from "./logging/version-warnings.js";
import { initCommand } from "./commands/init.js";
import { cleanCommand } from "./commands/clean.js";
import { statusCommand } from "./commands/status.js";
import { publishCommand } from "./commands/publish.js";
import { analyzeCommand } from "./commands/analyze.js";
import { reviewCommand } from "./commands/review.js";
import { impactCommand } from "./commands/impact.js";
import { queryCommand } from "./commands/query.js";
import { exportTopologyCommand } from "./commands/export-topology.js";
import { snapshotCommand } from "./commands/snapshot.js";
import { hydrateCommand } from "./commands/hydrate.js";
import { syncKnowledgeCommand } from "./commands/sync-knowledge.js";
import { uninstallCommand } from "./commands/uninstall.js";
import { conflictsCommand } from "./commands/conflicts.js";
import { doctorCommand } from "./commands/doctor.js";
import { hooksCommand } from "./commands/hooks.js";
import { callResolutionQuarantineCommand } from "./commands/call-resolution-quarantine.js";
import { TopologyCollapseModes } from "@workspace/contracts";

import { ui } from "./ui/wizard.js";
import { prepareSpinner } from "./ui/spinner.js";
import {
  CLI_COMMANDS,
  CLI_COMMAND_DESCRIPTIONS,
  CLI_COMMAND_FLAGS,
  CliCommand,
  getUsageText,
  getCommandUsageText,
} from "./constants/cli-commands.js";
import { CLI_FLAGS } from "./constants/cli-flags.js";
import { UI_MESSAGES } from "./constants/ui-messages.js";
import { CLI_ERROR_MESSAGES, UsageError } from "./constants/cli-errors.js";
import { ArgParser } from "./utils/arg-parser.js";
import { resolveOutputFormat } from "./utils/resolve-output-format.js";
import {
  keepParsersSmall,
  keepSmallWhileRunning,
  runWithMemoryLimits,
} from "./utils/run-with-memory-limits.js";
import { readTextFile } from "./utils/read-text-file.js";
import { getPackageVersion } from "./utils/package-version.js";

dotenv.config({ quiet: true });

/** The same as `engines.node` in package.json. */
const OLDEST_NODE_MAJOR = 22;

function getVersion(): string {
  return getPackageVersion();
}

function isHelpArg(arg: string | undefined): boolean {
  return arg === CLI_FLAGS.HELP || arg === CLI_FLAGS.HELP_SHORT;
}

function isVersionArg(arg: string | undefined): boolean {
  return arg === CLI_FLAGS.VERSION || arg === CLI_FLAGS.VERSION_SHORT;
}

function isInteractiveArg(arg: string | undefined): boolean {
  return arg === CLI_FLAGS.INTERACTIVE || arg === CLI_FLAGS.INTERACTIVE_SHORT;
}

interface CommandContext {
  parser: ArgParser;
  isInteractive: boolean;
  workspaceRoot: string;
}

async function handleInit(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.INIT]);
  const platform = ctx.parser.getFlagValue(CLI_FLAGS.PLATFORM);
  const installSkillsFlag = ctx.parser.hasFlag(CLI_FLAGS.SKILLS);
  await initCommand(
    ctx.workspaceRoot,
    platform,
    ctx.isInteractive,
    installSkillsFlag,
  );
}

async function handleMcp(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.MCP]);
  // Its library is a fifth of what a command needs, and only this one uses it.
  const { runMcpServer } = await import("./mcp/server.js");
  await runMcpServer();
}

async function handleClean(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.CLEAN]);
  await cleanCommand(ctx.workspaceRoot, ctx.isInteractive);
}

async function handleStatus(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.STATUS]);
  await statusCommand(ctx.workspaceRoot, {
    ignoreUncommitted: ctx.parser.hasFlag(CLI_FLAGS.IGNORE_UNCOMMITTED),
  });
}

async function handlePublish(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.PUBLISH]);
  const projectId = ctx.parser.getPositional(0);
  const commitSha = ctx.parser.getFlagValue(CLI_FLAGS.COMMIT_SHA);
  await publishCommand(
    { projectId, commitSha },
    ctx.workspaceRoot,
    ctx.isInteractive,
  );
}

async function handleAnalyze(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.ANALYZE]);
  const targetPath = ctx.parser.getPositional(0);
  const escalateToLsp = ctx.parser.hasFlag(CLI_FLAGS.ESCALATE_TO_LSP);
  const fallbackAst = ctx.parser.hasFlag(CLI_FLAGS.FALLBACK_AST);
  const full = ctx.parser.hasFlag(CLI_FLAGS.FULL);
  const force =
    ctx.parser.hasFlag(CLI_FLAGS.FORCE) ||
    ctx.parser.hasFlag(CLI_FLAGS.FORCE_SHORT);
  const lspTimeoutMs = ctx.parser.getNumber(CLI_FLAGS.LSP_TIMEOUT, 0);
  const lspProcesses = ctx.parser.getNumber(CLI_FLAGS.LSP_PROCESSES, 1);
  const agentAuthored = ctx.parser.hasFlag(CLI_FLAGS.AGENT_AUTHORED);
  const decisionsFile = ctx.parser.getFlagValue(CLI_FLAGS.DECISIONS_FILE);
  const stage = ctx.parser.hasFlag(CLI_FLAGS.STAGE);
  const flushStagedL3 = ctx.parser.hasFlag(CLI_FLAGS.FLUSH_STAGED_L3);
  const tierCAll = ctx.parser.hasFlag(CLI_FLAGS.TIER_C_ALL);
  await analyzeCommand(targetPath, ctx.workspaceRoot, {
    format: resolveOutputFormat(ctx.parser.getFlagValue(CLI_FLAGS.FORMAT)),
    escalateToLsp,
    fallbackAst,
    isInteractive: ctx.isInteractive,
    force,
    lspTimeoutMs,
    lspProcesses,
    full,
    agentAuthored,
    decisionsFile,
    stage,
    flushStagedL3,
    tierCAll,
  });
}

async function handleReview(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.REVIEW]);
  const baseRef = ctx.parser.getPositional(0);
  const headRef = ctx.parser.getFlagValue(CLI_FLAGS.HEAD);
  const format = resolveOutputFormat(
    ctx.parser.getFlagValue(CLI_FLAGS.FORMAT),
    { documents: true },
  );
  const intentFile = ctx.parser.getFlagValue(CLI_FLAGS.INTENT);
  const request = intentFile ? readTextFile(intentFile, "--intent") : undefined;
  await reviewCommand(baseRef, { format, headRef, request }, ctx.workspaceRoot);
}

async function handleImpact(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.IMPACT]);
  const target = ctx.parser.getPositional(0);
  if (!target) {
    throw new UsageError(UI_MESSAGES.IMPACT_MISSING_TARGET);
  }
  const format = resolveOutputFormat(ctx.parser.getFlagValue(CLI_FLAGS.FORMAT));
  await impactCommand(
    target,
    {
      format,
      ignoreUncommitted: ctx.parser.hasFlag(CLI_FLAGS.IGNORE_UNCOMMITTED),
      explainResolution: ctx.parser.hasFlag(CLI_FLAGS.EXPLAIN_RESOLUTION),
    },
    ctx.workspaceRoot,
  );
}

async function handleQuery(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.QUERY]);
  const target = ctx.parser.getPositional(0);
  const format = resolveOutputFormat(
    ctx.parser.getFlagValue(CLI_FLAGS.FORMAT),
    { prompt: true },
  );
  const limit = ctx.parser.getNumber(CLI_FLAGS.LIMIT, 1);
  const path = ctx.parser.getFlagValue(CLI_FLAGS.QUERY_PATH);
  await queryCommand(
    target,
    {
      format,
      path: ctx.parser.hasFlag(CLI_FLAGS.QUERY_PATH) ? (path ?? "") : undefined,
      limit,
      explainResolution: ctx.parser.hasFlag(CLI_FLAGS.EXPLAIN_RESOLUTION),
    },
    ctx.workspaceRoot,
    ctx.isInteractive,
  );
}

async function handleExportTopology(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.EXPORT_TOPOLOGY]);
  const out = ctx.parser.getFlagValue(CLI_FLAGS.OUT);
  const jsonOnly = ctx.parser.hasFlag(CLI_FLAGS.JSON_ONLY);
  const collapse = ctx.parser.getChoice(
    CLI_FLAGS.COLLAPSE,
    Object.values(TopologyCollapseModes),
  );
  await exportTopologyCommand({ out, jsonOnly, collapse }, ctx.workspaceRoot);
}

async function handleSnapshot(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.SNAPSHOT]);
  await snapshotCommand(ctx.workspaceRoot);
}

async function handleHydrate(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.HYDRATE]);
  const force =
    ctx.parser.hasFlag(CLI_FLAGS.FORCE) ||
    ctx.parser.hasFlag(CLI_FLAGS.FORCE_SHORT);
  await hydrateCommand(ctx.workspaceRoot, { force });
}

async function handleUninstall(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.UNINSTALL]);
  const platform = ctx.parser.getFlagValue(CLI_FLAGS.PLATFORM);
  const keepDb = ctx.parser.hasFlag(CLI_FLAGS.KEEP_DB);
  const removeSkillsFlag = ctx.parser.hasFlag(CLI_FLAGS.SKILLS);
  await uninstallCommand(
    ctx.workspaceRoot,
    platform,
    keepDb,
    ctx.isInteractive,
    removeSkillsFlag,
    ctx.parser.hasFlag(CLI_FLAGS.KEEP_DECISIONS),
  );
}

async function handleDoctor(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.DOCTOR]);
  const file = ctx.parser.getFlagValue(CLI_FLAGS.CONFLICTS);
  if (file !== undefined) {
    await conflictsCommand(
      ctx.workspaceRoot,
      readTextFile(file, "--conflicts"),
    );
    return;
  }
  const skipDb = ctx.parser.hasFlag(CLI_FLAGS.SKIP_DB);
  const skipGit = ctx.parser.hasFlag(CLI_FLAGS.SKIP_GIT);
  const skipHooks = ctx.parser.hasFlag(CLI_FLAGS.SKIP_HOOKS);
  const skipLogs = ctx.parser.hasFlag(CLI_FLAGS.SKIP_LOGS);
  const skipLsp = ctx.parser.hasFlag(CLI_FLAGS.SKIP_LSP);
  const skipLlm = ctx.parser.hasFlag(CLI_FLAGS.SKIP_LLM);
  const fix = ctx.parser.hasFlag(CLI_FLAGS.FIX);
  await doctorCommand(ctx.workspaceRoot, {
    skipDb,
    skipGit,
    skipHooks,
    skipLogs,
    skipLsp,
    skipLlm,
    fix,
  });
}

async function handleSyncKnowledge(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.SYNC_KNOWLEDGE]);
  await syncKnowledgeCommand(ctx.workspaceRoot);
}

async function handleHooks(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.HOOKS]);
  const subcommand = ctx.parser.getPositional(0);
  const hookName = ctx.parser.getPositional(1);
  await hooksCommand(subcommand, hookName, ctx.workspaceRoot);
}

async function handleCallResolution(ctx: CommandContext): Promise<void> {
  ctx.parser.checkUnknownFlags(CLI_COMMAND_FLAGS[CLI_COMMANDS.CALL_RESOLUTION]);
  if (ctx.parser.getPositional(3) !== undefined) {
    ui.error(UI_MESSAGES.CALL_RESOLUTION_QUARANTINE_USAGE);
    process.exitCode = 1;
    return;
  }
  await callResolutionQuarantineCommand(
    ctx.parser.getPositional(0),
    ctx.parser.getPositional(1),
    ctx.parser.getPositional(2),
    {
      operator: ctx.parser.getFlagValue(CLI_FLAGS.OPERATOR),
      reason: ctx.parser.getFlagValue(CLI_FLAGS.REASON),
      artifactPath: ctx.parser.getFlagValue(CLI_FLAGS.ARTIFACT),
      trustedInputsPath: ctx.parser.getFlagValue(CLI_FLAGS.TRUSTED_INPUTS),
    },
    ctx.workspaceRoot,
  );
}

/**
 * `init`/`mcp`/`clean`/`status`/`publish`/`analyze`/`review`/`impact`/`query`/`export-topology`/
 * `snapshot`/`hydrate`/`sync-knowledge` are wired so far. Structured so each later command is
 * added as one more `handleX` function + one more `COMMAND_HANDLERS` entry, without restructuring
 * dispatch.
 */
const COMMAND_HANDLERS: Record<
  CliCommand,
  (ctx: CommandContext) => Promise<void>
> = {
  [CLI_COMMANDS.INIT]: handleInit,
  [CLI_COMMANDS.MCP]: handleMcp,
  [CLI_COMMANDS.CLEAN]: handleClean,
  [CLI_COMMANDS.STATUS]: handleStatus,
  [CLI_COMMANDS.PUBLISH]: handlePublish,
  [CLI_COMMANDS.ANALYZE]: handleAnalyze,
  [CLI_COMMANDS.REVIEW]: handleReview,
  [CLI_COMMANDS.IMPACT]: handleImpact,
  [CLI_COMMANDS.QUERY]: handleQuery,
  [CLI_COMMANDS.EXPORT_TOPOLOGY]: handleExportTopology,
  [CLI_COMMANDS.SNAPSHOT]: handleSnapshot,
  [CLI_COMMANDS.HYDRATE]: handleHydrate,
  [CLI_COMMANDS.SYNC_KNOWLEDGE]: handleSyncKnowledge,
  [CLI_COMMANDS.UNINSTALL]: handleUninstall,
  [CLI_COMMANDS.DOCTOR]: handleDoctor,
  [CLI_COMMANDS.HOOKS]: handleHooks,
  [CLI_COMMANDS.CALL_RESOLUTION]: handleCallResolution,
};

/**
 * IFCE-004: interactive prompts are opt-in (`--interactive`/`-i`) only — a bare `stdin.isTTY`
 * auto-trigger (the prior IFCE-001 design) false-positives inside pty-wrapping agent/terminal
 * integrations that never deliver real keypresses, hanging the process forever. `wantsInteractive`
 * is "did the caller ask"; `interactiveEligible` additionally requires an actually-usable TTY and
 * a non-CI run, same safety floor the old auto-trigger used, now gating the opt-in rather than
 * triggering it.
 */
async function resolveCommand(
  firstArg: string | undefined,
  wantsInteractive: boolean,
  interactiveEligible: boolean,
): Promise<CliCommand | undefined> {
  const command = isInteractiveArg(firstArg)
    ? undefined
    : (firstArg as CliCommand | undefined);

  if (command) {
    return command;
  }

  if (!wantsInteractive) {
    ui.log(getUsageText());
    process.exit(0);
  }

  if (!interactiveEligible) {
    ui.error(UI_MESSAGES.CLI_INTERACTIVE_NO_TTY);
    process.exit(1);
  }

  ui.header(UI_MESSAGES.CLI_HEADER);
  const choices = Object.values(CLI_COMMANDS)
    // Hide MCP from the interactive menu — it's an internal/CI-facing entry point.
    .filter((cmd) => cmd !== CLI_COMMANDS.MCP)
    .map((cmd) => ({
      name: cmd,
      value: cmd,
      description: CLI_COMMAND_DESCRIPTIONS[cmd],
    }));

  const selected = (await ui.askSelect(
    UI_MESSAGES.CLI_PROMPT_ACTION,
    choices,
  )) as CliCommand;
  return selected;
}

/** Prints help/version output for the bare `--help`/`--version` invocations. Returns whether one was handled. */
function handleGlobalFlags(firstArg: string | undefined): boolean {
  if (isHelpArg(firstArg)) {
    ui.log(getUsageText());
    return true;
  }
  if (isVersionArg(firstArg)) {
    ui.log(getVersion());
    return true;
  }
  return false;
}

function computeInteractivity(firstArg: string | undefined, parser: ArgParser) {
  const wantsInteractive =
    isInteractiveArg(firstArg) ||
    parser.hasFlag(CLI_FLAGS.INTERACTIVE) ||
    parser.hasFlag(CLI_FLAGS.INTERACTIVE_SHORT);
  const interactiveEligible =
    wantsInteractive && !!process.stdin.isTTY && !process.env.CI;
  return { wantsInteractive, interactiveEligible };
}

/** Who asked for questions gets nothing deleted or set up when nobody could be asked. */
function reportCannotAsk(command: CliCommand): void {
  if (command === CLI_COMMANDS.CLEAN || command === CLI_COMMANDS.UNINSTALL) {
    ui.error(UI_MESSAGES.CLI_CANNOT_ASK_BEFORE_DELETING(command));
    process.exit(1);
  }
  if (command === CLI_COMMANDS.INIT) {
    ui.error(UI_MESSAGES.CLI_CANNOT_ASK_BEFORE_INIT);
    process.exit(1);
  }
  ui.warn(UI_MESSAGES.CLI_INTERACTIVE_UNAVAILABLE);
}

function readsWholeProject(command: CliCommand, parser: ArgParser): boolean {
  return (
    command === CLI_COMMANDS.INIT ||
    (command === CLI_COMMANDS.ANALYZE &&
      (parser.hasFlag(CLI_FLAGS.FORCE) ||
        parser.hasFlag(CLI_FLAGS.FORCE_SHORT)))
  );
}

async function runCommand(
  command: CliCommand | undefined,
  handler: ((ctx: CommandContext) => Promise<void>) | undefined,
  parser: ArgParser,
  wantsInteractive: boolean,
  interactiveEligible: boolean,
  workspaceRoot: string,
) {
  if (!command || !handler) {
    ui.error(UI_MESSAGES.CLI_UNKNOWN_COMMAND(command));
    process.exit(1);
    return;
  }

  if (parser.hasFlag(CLI_FLAGS.HELP) || parser.hasFlag(CLI_FLAGS.HELP_SHORT)) {
    ui.log(getCommandUsageText(command));
    return;
  }

  // Only these read a whole project at once; for the others a second process costs more. A
  // second process would ask the questions of an interactive run again.
  if (
    readsWholeProject(command, parser) &&
    !wantsInteractive &&
    (await runWithMemoryLimits())
  ) {
    return;
  }

  if (wantsInteractive && !interactiveEligible) reportCannotAsk(command);

  await withVersionWarnings(command, parser, workspaceRoot, () =>
    handler({ parser, isInteractive: interactiveEligible, workspaceRoot }),
  );
}

/** Without what every object inherits, so that `docuvia toString` is an unknown command. */
function ownValue<T>(
  record: Record<string, T>,
  key: string | undefined,
): T | undefined {
  return key !== undefined && Object.hasOwn(record, key)
    ? record[key]
    : undefined;
}

/** npm only warns while it installs. A warning, because much still works on an older version. */
function warnAboutOldNode(): void {
  if (Number.parseInt(process.versions.node, 10) >= OLDEST_NODE_MAJOR) return;
  ui.warn(UI_MESSAGES.CLI_OLD_NODE(OLDEST_NODE_MAJOR, process.versions.node));
}

async function main() {
  warnAboutOldNode();
  const firstArg = process.argv[2];
  if (handleGlobalFlags(firstArg)) return;
  keepParsersSmall();

  const rawArgs = process.argv.slice(3);
  const parser = new ArgParser(rawArgs, [
    ...(ownValue(CLI_COMMAND_FLAGS, firstArg) ?? []),
    CLI_FLAGS.HELP,
  ]);
  const workspaceRoot = process.cwd();

  const { wantsInteractive, interactiveEligible } = computeInteractivity(
    firstArg,
    parser,
  );

  const command = await resolveCommand(
    firstArg,
    wantsInteractive,
    interactiveEligible,
  );
  const handler = ownValue(COMMAND_HANDLERS, command);
  // Reading a whole project would take 5% longer, and has limits of its own.
  if (!command || !readsWholeProject(command, parser)) keepSmallWhileRunning();

  try {
    await prepareSpinner();
    await runCommand(
      command,
      handler,
      parser,
      wantsInteractive,
      interactiveEligible,
      workspaceRoot,
    );
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    ui.error(
      error instanceof UsageError
        ? `${msg}\n${CLI_ERROR_MESSAGES.SEE_HELP(command ?? "")}`
        : UI_MESSAGES.CLI_FATAL_ERROR + msg,
    );
    process.exit(1);
  }
}

main().catch((err) => {
  ui.error(
    UI_MESSAGES.CLI_FATAL_ERROR +
      (err instanceof Error ? err.message : String(err)),
  );
  process.exit(1);
});

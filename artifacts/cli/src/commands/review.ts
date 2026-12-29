import process from "process";
import crypto from "node:crypto";
import {
  docuviaMemory,
  RiskLevels,
  type ChangeDetectionResult,
  MemoryKeys,
  LogLevels,
} from "@workspace/contracts";
import { docuviaApi, type ReviewResult } from "@workspace/ui-core";
import "../registration.js";
import { ui } from "../ui/wizard.js";
import { createPinoBackedLogger } from "../logging/create-logger.js";
import { UI_MESSAGES } from "../constants/ui-messages.js";
import {
  CLI_OUTPUT_FORMATS,
  type CliOutputFormat,
} from "../constants/cli-flags.js";
import { OUTPUT_FORMAT_MARKERS as FORMAT_MARKERS } from "../constants/cli-output-markers.js";
import { wireSpinnerLogs } from "../utils/wire-spinner-logs.js";
import { resolveErrorMessage } from "../utils/resolve-error-message.js";
import { visibleText } from "../utils/visible-text.js";
import { renderReviewMarkdown } from "../utils/render-review-markdown.js";
import { REVIEW_MARKDOWN as TEXT } from "../constants/review-markdown.js";
import { isGuess } from "../utils/review-impact-map.js";
import { renderReviewHtml } from "../utils/render-review-html.js";

/** Surfaces each impacted node's L3 "why" data, if any — mirrors query.ts's L3 display convention. */
function printWhy(affectedNodes: ChangeDetectionResult["affectedNodes"]): void {
  const titleIndent = FORMAT_MARKERS.INDENT_TWO + FORMAT_MARKERS.INDENT_TWO;
  const contentIndent = titleIndent + FORMAT_MARKERS.INDENT_TWO;
  const entriesWithWhy = affectedNodes.flatMap((node) =>
    node.impactedBy
      .filter((entry) => entry.why && entry.why.length > 0)
      .map((entry) => ({ file: node.file, entry })),
  );
  if (entriesWithWhy.length === 0) return;

  ui.log("");
  ui.section(UI_MESSAGES.REVIEW_WHY_HEADER);
  for (const { file, entry } of entriesWithWhy) {
    ui.log(
      FORMAT_MARKERS.INDENT_TWO +
        entry.name +
        FORMAT_MARKERS.OPEN_PAREN +
        file +
        FORMAT_MARKERS.CLOSE_PAREN,
    );
    for (const w of entry.why ?? []) {
      ui.log(titleIndent + UI_MESSAGES.REVIEW_WHY_PREFIX + w.title);
      if (w.content) {
        ui.log(
          contentIndent +
            w.content
              .split(FORMAT_MARKERS.NEWLINE)
              .join(FORMAT_MARKERS.NEWLINE + contentIndent),
        );
      }
    }
  }
}

function printDecision({
  question,
  affected,
  evidence,
  outdated,
  unmentioned = [],
}: ReviewResult["brief"]["decisions"][number]): void {
  const indent = FORMAT_MARKERS.INDENT_TWO;
  const print = (line: string) => ui.log(visibleText(line));
  print(question);
  if (unmentioned.length > 0) {
    print(indent + UI_MESSAGES.REVIEW_NOT_IN_REQUEST(unmentioned));
  }
  print(indent + affected);
  for (const { file, line, side, text } of evidence) {
    print(`${indent}${file}:${line} (${side}) ${text}`);
  }
  for (const { file, line, text } of outdated) {
    print(
      `${indent}${UI_MESSAGES.REVIEW_OUTDATED_PREFIX}${file}:${line} ${text}`,
    );
  }
}

/** The checklist of the request, for the reader to confirm. */
function printAsked(asked: string[]): void {
  if (asked.length === 0) return;
  ui.section(UI_MESSAGES.REVIEW_ASKED_HEADER);
  ui.log(UI_MESSAGES.REVIEW_ASKED_NOTE);
  for (const item of asked)
    ui.log(FORMAT_MARKERS.INDENT_TWO + visibleText(item));
}

/** What the reviewer has to decide, with the quoted lines. */
function printBrief({ decisions, asked }: ReviewResult["brief"]): void {
  ui.section(UI_MESSAGES.REVIEW_DECISIONS_HEADER);
  if (decisions.length === 0) ui.log(UI_MESSAGES.REVIEW_NO_DECISIONS);
  decisions.forEach(printDecision);
  printAsked(asked ?? []);
}

/** The summary, with the reason for the risk level, and why the dependents exist. */
function printImpact(result: ReviewResult): void {
  ui.section(TEXT.IMPACT);
  const confirmed = result.affectedNodes
    .flatMap((node) => node.impactedBy)
    .filter((entry) => !isGuess(entry)).length;
  if (result.riskLevel === RiskLevels.CRITICAL) {
    ui.error(result.analysis);
  } else if (result.riskLevel === RiskLevels.HIGH) {
    ui.warn(result.analysis);
  } else {
    ui.log(result.analysis);
  }

  if (confirmed > 0) {
    ui.log(TEXT.confirmed(confirmed));
  } else if (result.riskLevel === RiskLevels.MEDIUM) {
    ui.log(TEXT.LARGE_DIFF);
  }
  printWhy(result.affectedNodes);
}

/** Human-mode success rendering -- separated from `reviewCommand` to keep its cyclomatic
 *  complexity under the project's ESLint budget (the risk level + analysis + "why" output has
 *  enough branches of its own). */
function printHumanResult(
  result: ReviewResult,
  baseRef: string | undefined,
  spinner: ReturnType<typeof ui.spinner> | undefined,
): void {
  spinner?.succeed(
    UI_MESSAGES.REVIEW_SUCCESS +
      (baseRef ? UI_MESSAGES.REVIEW_AGAINST + baseRef : ""),
  );
  ui.log("");
  printBrief(result.brief);
  if (result.isWithoutDecision) {
    ui.log("");
    ui.log(UI_MESSAGES.REVIEW_WITHOUT_DECISION);
  }
  printImpact(result);
  if (result.brief.unverified.length > 0) {
    ui.section(UI_MESSAGES.REVIEW_UNVERIFIED_HEADER);
    for (const gap of result.brief.unverified)
      ui.log(FORMAT_MARKERS.INDENT_TWO + gap);
  }
}

/** Formats printed alone on stdout, without banner or spinner. */
const MACHINE_RENDERERS: Partial<
  Record<CliOutputFormat, (result: ReviewResult) => string | Promise<string>>
> = {
  [CLI_OUTPUT_FORMATS.JSON]: (result) => JSON.stringify(result, null, 2),
  [CLI_OUTPUT_FORMATS.MARKDOWN]: renderReviewMarkdown,
  [CLI_OUTPUT_FORMATS.HTML]: renderReviewHtml,
};

function startSpinner(): ReturnType<typeof ui.spinner> {
  ui.header(UI_MESSAGES.REVIEW_HEADER);
  return ui.spinner(UI_MESSAGES.REVIEW_START).start();
}

function openScope(
  cwd: string,
  baseRef?: string,
  headRef?: string,
  request?: string,
): string {
  const scopeId = crypto.randomUUID();
  docuviaMemory.createScope(scopeId);
  docuviaMemory.set(scopeId, MemoryKeys.WORKSPACE_ROOT, cwd);
  if (baseRef) docuviaMemory.set(scopeId, MemoryKeys.BASE_REF, baseRef);
  if (headRef) docuviaMemory.set(scopeId, MemoryKeys.HEAD_REF, headRef);
  if (request !== undefined) {
    docuviaMemory.set(scopeId, MemoryKeys.REQUEST, request);
  }
  return scopeId;
}

/** Thin caller of docuviaApi.review() - mirrors init.ts's Presentation-layer responsibilities.
 *  `--format=markdown` prints the pull-request comment, and `--format=html` a page, the same way as `--format=json` below.
 *  `--format=json` (roadmap item 31) emits the structured `ChangeDetectionResult` verbatim on
 *  stdout with the banner/spinner suppressed -- a pipe/agent consuming `--format=json` must never
 *  see them. */
export async function reviewCommand(
  baseRef?: string,
  options: {
    format?: CliOutputFormat;
    headRef?: string;
    /** The text of the issue or plan the change answers. */
    request?: string;
  } = {},
  cwd: string = process.cwd(),
) {
  const renderMachine = options.format && MACHINE_RENDERERS[options.format];
  const spinner = renderMachine ? undefined : startSpinner();
  const logger = createPinoBackedLogger();
  wireSpinnerLogs(logger, spinner);
  const scopeId = openScope(cwd, baseRef, options.headRef, options.request);

  try {
    const result = await docuviaApi.review(scopeId, logger);
    if (renderMachine) ui.log(await renderMachine(result));
    else printHumanResult(result, baseRef, spinner);
  } catch (error: unknown) {
    const message = resolveErrorMessage(error);
    if (spinner) spinner.fail(UI_MESSAGES.REVIEW_FAIL + message);
    else ui.error(UI_MESSAGES.REVIEW_FAIL + message);
    process.exitCode = 1;
  } finally {
    docuviaMemory.deleteScope(scopeId);
  }
}

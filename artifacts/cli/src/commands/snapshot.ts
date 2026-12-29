import process from "process";
import crypto from "node:crypto";
import {
  docuviaMemory,
  DocuviaError,
  MemoryKeys,
  LogLevels,
} from "@workspace/contracts";
import { docuviaApi } from "@workspace/ui-core";
import "../registration.js";
import { ui } from "../ui/wizard.js";
import { createPinoBackedLogger } from "../logging/create-logger.js";
import { UI_MESSAGES } from "../constants/ui-messages.js";

/** Thin caller of `docuviaApi.snapshot()` — mirrors `status.ts`'s Presentation-layer responsibilities. */
export async function snapshotCommand(cwd: string = process.cwd()) {
  ui.header(UI_MESSAGES.SNAPSHOT_HEADER);
  const spinner = ui.spinner(UI_MESSAGES.SNAPSHOT_START).start();
  const scopeId = crypto.randomUUID();
  const logger = createPinoBackedLogger();
  logger.onLog((event) => {
    if (event.level === LogLevels.INFO) spinner.text = event.message;
  });

  docuviaMemory.createScope(scopeId);
  docuviaMemory.set(scopeId, MemoryKeys.WORKSPACE_ROOT, cwd);

  try {
    const result = await docuviaApi.snapshot(scopeId, logger);
    if (result.decisionsOnly) {
      spinner.succeed(UI_MESSAGES.SNAPSHOT_DECISIONS_ONLY);
      return;
    }
    if (result.isEmptyGraph) {
      spinner.warn(UI_MESSAGES.SNAPSHOT_EMPTY_GRAPH);
      return;
    }
    spinner.succeed(UI_MESSAGES.SNAPSHOT_SUCCESS);
    ui.info(UI_MESSAGES.SNAPSHOT_NODES_WRITTEN_LINE(result.nodesWritten));
    ui.info(UI_MESSAGES.SNAPSHOT_EDGES_WRITTEN_LINE(result.edgesWritten));
    ui.info(
      UI_MESSAGES.SNAPSHOT_MARKDOWN_WRITTEN_LINE(result.markdownFilesWritten),
    );
  } catch (error: unknown) {
    const message =
      error instanceof DocuviaError || error instanceof Error
        ? error.message
        : String(error);
    spinner.fail(UI_MESSAGES.SNAPSHOT_FAIL + message);
    // process.exitCode (not process.exit()) — process.exit() terminates before the `finally`
    // below runs, silently skipping the memory-scope cleanup.
    process.exitCode = 1;
  } finally {
    docuviaMemory.deleteScope(scopeId);
  }
}

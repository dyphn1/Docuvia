import fs from "fs/promises";
import path from "path";
import {
  DOCUVIA_DIR_NAME,
  DocuviaError,
  ErrorCodes,
  PENDING_L3_DECISIONS_FILE_NAME,
  type ILogger,
} from "@workspace/contracts";
import { isPathWithinWorkspace } from "../../utils/is-path-within-workspace.js";

const REMOVE_DOCUVIA_DIR_MESSAGES = {
  REMOVED: "Removed .docuvia/ directory",
  NOT_FOUND: ".docuvia/ directory not present; nothing to remove",
} as const;

/**
 * `uninstall`'s wholesale-removal of the `.docuvia/` directory itself (unless `--keep-db`) —
 * `docuvia clean` deliberately only deletes `local.db` and leaves the directory shell behind
 * (see `CleanWorkflow`'s doc comment), so `uninstall` — the "leave the repo pristine" command —
 * needs its own step to remove the rest (logs, lockfiles, `export-topology` artifacts, ...). A
 * plain filesystem operation, like `CleanWorkflow`: no `docuviaFactory` dependency needed.
 */
export async function removeDocuviaDataDir(
  workspaceRoot: string,
  logger: ILogger,
  { keepStagedDecisions = false }: { keepStagedDecisions?: boolean } = {},
): Promise<{ removed: boolean }> {
  const dirPath = path.join(workspaceRoot, DOCUVIA_DIR_NAME);

  // Guardrail (issue #266): same rationale as `CleanWorkflow` — never rm -rf
  // outside the workspace even if path construction ever changes.
  if (!isPathWithinWorkspace(dirPath, workspaceRoot)) {
    throw new DocuviaError(
      ErrorCodes.UNINSTALL_WORKFLOW_FAILED,
      `Refusing to remove directory at ${dirPath}: resolved outside workspace ${workspaceRoot}`,
    );
  }

  const entries = await fs.readdir(dirPath).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  });
  if (!entries) {
    logger.debug(REMOVE_DOCUVIA_DIR_MESSAGES.NOT_FOUND);
    return { removed: false };
  }

  if (keepStagedDecisions && entries.includes(PENDING_L3_DECISIONS_FILE_NAME)) {
    // The file is never read or written here, so nothing can go wrong with it.
    for (const entry of entries) {
      if (entry === PENDING_L3_DECISIONS_FILE_NAME) continue;
      await fs.rm(path.join(dirPath, entry), { recursive: true, force: true });
    }
    return { removed: false };
  }

  await fs.rm(dirPath, { recursive: true, force: true });
  logger.info(REMOVE_DOCUVIA_DIR_MESSAGES.REMOVED);
  return { removed: true };
}

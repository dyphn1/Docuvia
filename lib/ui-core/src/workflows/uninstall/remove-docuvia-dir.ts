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

/** What Docuvia itself writes to its folder; anything else belongs to somebody else. */
const OWN_ENTRIES =
  /^(local\.db.*|logs|tmp|worktree.*|.*\.lock|\.gitignore|topology\.(json|html)|(sync-state|hooks-config|context-shown|pending-l3-decisions)\.json.*)$/;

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
): Promise<{ removed: boolean; foreign?: string[] }> {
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

  const kept = entries.filter(
    (entry) =>
      !OWN_ENTRIES.test(entry) ||
      // Not read or written here, so nothing can go wrong with it.
      (keepStagedDecisions && entry === PENDING_L3_DECISIONS_FILE_NAME),
  );
  if (kept.length > 0) {
    for (const entry of entries.filter((each) => !kept.includes(each))) {
      await fs.rm(path.join(dirPath, entry), { recursive: true, force: true });
    }
    const foreign = kept.filter((entry) => !OWN_ENTRIES.test(entry));
    return { removed: false, foreign };
  }

  await fs.rm(dirPath, { recursive: true, force: true });
  logger.info(REMOVE_DOCUVIA_DIR_MESSAGES.REMOVED);
  return { removed: true };
}

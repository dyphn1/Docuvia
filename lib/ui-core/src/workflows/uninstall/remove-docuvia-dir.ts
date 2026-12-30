import type { Dirent } from "fs";
import fs from "fs/promises";
import path from "path";
import {
  DOCUVIA_DIR_NAME,
  DOCUVIA_LOGS_DIR_NAME,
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
  /^(local\.db.*|logs|tmp|worktree.*|(init|tierC)\.lock|\.gitignore|topology\.(json|html)|(sync-state|hooks-config|context-shown|pending-l3-decisions)\.json.*)$/;
/** The same for the folders in it that somebody else may also have put a file into. */
const OWN_ENTRIES_OF_FOLDER: Record<string, RegExp> = {
  // One log per command that writes one, also of commands that an earlier version had.
  [DOCUVIA_LOGS_DIR_NAME]:
    /^((init|clean|status|sync|analyze|review|impact|query|export-topology|snapshot|hydrate|sync-knowledge|post-commit-hook|post-merge-hook)\.log|sync-state\.json.*|document-references\.txt)$/,
  // Created by `init`, which leaves nothing in it.
  tmp: /^$/,
};

/** Paths, relative to `dirPath`, of what somebody else put there. */
async function listForeign(
  dirPath: string,
  entries: readonly Dirent[],
): Promise<string[]> {
  const foreign: string[] = [];
  for (const entry of entries) {
    const own = OWN_ENTRIES_OF_FOLDER[entry.name];
    if (!OWN_ENTRIES.test(entry.name)) foreign.push(entry.name);
    else if (own && entry.isDirectory()) {
      const inside = await fs.readdir(path.join(dirPath, entry.name));
      foreign.push(
        ...inside
          .filter((name) => !own.test(name))
          .map((name) => `${entry.name}/${name}`),
      );
    }
  }
  return foreign;
}

/** Removes everything in `dirPath` except the paths in `kept`. */
async function removeAllBut(
  dirPath: string,
  entries: readonly Dirent[],
  kept: readonly string[],
): Promise<void> {
  for (const { name } of entries) {
    const isShared = kept.some((each) => each.startsWith(`${name}/`));
    const paths = isShared
      ? (await fs.readdir(path.join(dirPath, name))).map(
          (child) => `${name}/${child}`,
        )
      : [name];
    for (const each of paths) {
      if (kept.includes(each)) continue;
      await fs.rm(path.join(dirPath, each), { recursive: true, force: true });
    }
  }
}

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

  const entries = await fs
    .readdir(dirPath, { withFileTypes: true })
    .catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    });
  if (!entries) {
    logger.debug(REMOVE_DOCUVIA_DIR_MESSAGES.NOT_FOUND);
    return { removed: false };
  }

  const foreign = await listForeign(dirPath, entries);
  // Not read or written here, so nothing can go wrong with it.
  const staged = entries.filter(
    ({ name }) =>
      keepStagedDecisions && name === PENDING_L3_DECISIONS_FILE_NAME,
  );
  const kept = [...foreign, ...staged.map(({ name }) => name)];
  if (kept.length > 0) {
    // Without its ignore file, Git would offer what stays for a commit.
    await removeAllBut(dirPath, entries, [...kept, ".gitignore"]);
    return { removed: false, foreign };
  }

  await fs.rm(dirPath, { recursive: true, force: true });
  logger.info(REMOVE_DOCUVIA_DIR_MESSAGES.REMOVED);
  return { removed: true };
}

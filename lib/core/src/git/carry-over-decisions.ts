import fs from "node:fs/promises";
import path from "node:path";
import {
  DocuviaError,
  ErrorCodes,
  FS_FLAG_EXCLUSIVE_CREATE_WRITE,
  GitConstants,
  UTF8_ENCODING,
  type IGitProvider,
} from "@workspace/contracts";
import { GitMessages } from "./git-constants.js";
import { parseL3Card } from "./l3-card-renderer.js";

/** The snapshot is put together in the temporary folder of the system. */
const OWNER_ONLY = 0o600;

/**
 * A new snapshot replaces the whole branch, and it only has decisions about files of this checkout.
 * Those about other files (deleted here, or on a branch of a colleague) exist nowhere else, so they
 * are copied from the last snapshot. Where the graph has the file, the graph decides.
 */
export async function carryOverDecisions(
  git: Pick<
    IGitProvider,
    "getBranchTipSha" | "listFilesAtRef" | "readFileAtRef"
  >,
  cwd: string,
  branchName: string,
  snapshotDir: string,
  obsoleteHashes: readonly string[] = [],
): Promise<void> {
  const obsolete = new Set(obsoleteHashes);
  const tip = await git.getBranchTipSha(cwd, branchName);
  if (!tip) return;
  const cards = await git.listFilesAtRef(
    cwd,
    tip,
    `${GitConstants.KNOWLEDGE_DIR_NAME}/${GitConstants.L3_DIR_NAME}`,
  );
  for (const cardPath of cards) {
    const target = path.join(snapshotDir, cardPath);
    if (await exists(target)) continue;
    const raw = await git.readFileAtRef(cwd, tip, cardPath);
    // It was listed, so it is there. A snapshot without it would be the end of the decision.
    if (raw === undefined) {
      throw new DocuviaError(
        ErrorCodes.GIT_COMMAND_FAILED,
        GitMessages.decisionNotReadable(cardPath),
      );
    }
    const card = parseL3Card(raw);
    if (card && obsolete.has(card.content_hash)) continue;
    if (!card || (await exists(path.join(snapshotDir, card.l2_path)))) continue;
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, raw, {
      encoding: UTF8_ENCODING,
      flag: FS_FLAG_EXCLUSIVE_CREATE_WRITE,
      mode: OWNER_ONLY,
    });
  }
}

function exists(file: string): Promise<boolean> {
  return fs.access(file).then(
    () => true,
    () => false,
  );
}

import {
  isDiscoverableSourceFile,
  type IGitProvider,
  type IGraphStore,
} from "@workspace/contracts";
import type { BriefComparison } from "./collect-brief-input.js";

const TEST_FILE = /(?:^|\/)(?:tests?|__tests__)\/|[._-](?:test|spec)\./i;

/** `created_at` is in UTC, as SQLite writes it. */
const secondsOf = (createdAt: string) =>
  Date.parse(
    /[zZ]$/.test(createdAt) ? createdAt : `${createdAt.replace(" ", "T")}Z`,
  ) / 1000;

/** True when source files changed and no decision about one of them is as new as the change. */
async function isWithoutDecision(
  git: Pick<IGitProvider, "getCommitTimestamp">,
  workspaceRoot: string,
  store: IGraphStore,
  { baseSha, changes }: BriefComparison,
): Promise<boolean> {
  const changed = new Set(
    changes
      .filter(({ status }) => status !== "deleted")
      .map(({ file }) => file)
      .filter(
        (file) => isDiscoverableSourceFile(file) && !TEST_FILE.test(file),
      ),
  );
  if (!baseSha || changed.size === 0) return false;
  const since = await git.getCommitTimestamp(workspaceRoot, baseSha);
  return !store.l3
    .getAllExportable()
    .some(
      ({ created_at, source_files }) =>
        secondsOf(created_at) >= since &&
        [...changed].some((file) =>
          source_files?.includes(JSON.stringify(file)),
        ),
    );
}

/** A reminder must never be the reason that a review fails. */
export async function missingDecision(
  ...args: Parameters<typeof isWithoutDecision>
): Promise<{ isWithoutDecision?: true }> {
  const isMissing = await isWithoutDecision(...args).catch(() => false);
  return isMissing ? { isWithoutDecision: true } : {};
}

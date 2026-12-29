import { GitConstants, type IGitProvider } from "@workspace/contracts";

type Git = Pick<
  IGitProvider,
  | "listUnmergedCommits"
  | "getMergeBase"
  | "getChangedFilesSince"
  | "listRefsContaining"
>;

/**
 * Tells whether what was decided at a commit is part of `HEAD`. It is not while the commit is only
 * on a branch that is not merged, unless all that this branch changed has arrived with other
 * commits, as after a squash or a rebase (#792). A commit that no branch has any more counts as
 * arrived: the branch was deleted or rewritten, mostly after a merge, and nothing could show the
 * decision later.
 */
export async function createDecisionReach(
  git: Git,
  cwd: string,
): Promise<(commit: string | undefined) => Promise<boolean>> {
  const list = await git.listUnmergedCommits?.(cwd).catch(() => []);
  const unmerged = new Set(list);
  const answers = new Map<string, Promise<boolean>>();
  const isReached = async (commit: string): Promise<boolean> => {
    if (await hasArrived(git, cwd, commit)) return true;
    // The branch can have gone on after the decision, and only its end is what arrived.
    const tips = (await git.listRefsContaining?.(cwd, commit)) ?? [];
    for (const tip of new Set(tips)) {
      if (tip !== commit && (await hasArrived(git, cwd, tip))) return true;
    }
    return false;
  };
  return (commit) => {
    if (!commit || !unmerged.has(commit)) return Promise.resolve(true);
    let answer = answers.get(commit);
    if (!answer) {
      answer = isReached(commit).catch(() => true);
      answers.set(commit, answer);
    }
    return answer;
  };
}

/** Whether every file that `tip` changed since it left the history of `HEAD` is the same there. */
async function hasArrived(
  git: Git,
  cwd: string,
  tip: string,
): Promise<boolean> {
  const base = await git.getMergeBase(cwd, tip, GitConstants.HEAD_REF);
  const changed = await git.getChangedFilesSince(cwd, base, tip);
  if (changed.length === 0) return false;
  const different = await git.getChangedFilesSince(
    cwd,
    tip,
    GitConstants.HEAD_REF,
  );
  const names = new Set(
    different.flatMap(({ file, oldFile }) => [file, oldFile ?? file]),
  );
  return changed.every(({ file }) => !names.has(file));
}

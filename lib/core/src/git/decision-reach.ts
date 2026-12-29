import type { IGitProvider } from "@workspace/contracts";

/** How many commits of `HEAD` are looked at together; older ones are asked for one by one. */
const HISTORY = 5000;

type Git = Pick<
  IGitProvider,
  | "getHeadSha"
  | "getCommitAncestry"
  | "isAncestor"
  | "getMergeBase"
  | "getChangedFilesSince"
  | "listRefsContaining"
>;

/**
 * Tells whether what was decided at a commit is part of `HEAD`: the commit is in its history, or all
 * that its branch changed has arrived with other commits, as after a squash or a rebase (#792). One
 * of a branch that is not merged is not. When that cannot be told, because Git does not have the
 * commit (a shallow clone, or a branch that is long gone), the answer is yes.
 */
export async function createDecisionReach(
  git: Git,
  cwd: string,
): Promise<(commit: string | undefined) => Promise<boolean>> {
  const headSha = await git.getHeadSha(cwd);
  if (!headSha) return () => Promise.resolve(true);
  // One call for nearly all of them.
  const history = new Set(await git.getCommitAncestry(cwd, headSha, HISTORY));
  const answers = new Map<string, Promise<boolean>>();
  const isReached = async (commit: string): Promise<boolean> => {
    if (await git.isAncestor(cwd, commit, headSha)) return true;
    if (await hasArrived(git, cwd, commit, headSha)) return true;
    // The branch can have gone on after the decision, and only its end is what arrived.
    const tips = (await git.listRefsContaining?.(cwd, commit)) ?? [];
    for (const tip of new Set(tips)) {
      if (tip !== commit && (await hasArrived(git, cwd, tip, headSha)))
        return true;
    }
    return false;
  };
  return (commit) => {
    if (!commit || history.has(commit)) return Promise.resolve(true);
    let answer = answers.get(commit);
    if (!answer) {
      answer = isReached(commit).catch(() => true);
      answers.set(commit, answer);
    }
    return answer;
  };
}

/** Whether every file that `tip` changed since it left the history of `headSha` is the same there. */
async function hasArrived(
  git: Git,
  cwd: string,
  tip: string,
  headSha: string,
): Promise<boolean> {
  const base = await git.getMergeBase(cwd, tip, headSha);
  const changed = await git.getChangedFilesSince(cwd, base, tip);
  if (changed.length === 0) return false;
  const different = await git.getChangedFilesSince(cwd, tip, headSha);
  const names = new Set(
    different.flatMap(({ file, oldFile }) => [file, oldFile ?? file]),
  );
  return changed.every(({ file }) => !names.has(file));
}

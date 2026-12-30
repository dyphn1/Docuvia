import { GitConstants } from "../constants/git-conventions.js";

/** Whether a post-commit or post-merge hook does its work twice: two blocks, of whatever version. */
export function hasDuplicatePostCommitBlock(hook: string): boolean {
  const blocks =
    hook.split(GitConstants.DOCUVIA_HOOK_HEADER_COMMENT).length - 1;
  return (
    blocks > 1 ||
    (hook.includes(GitConstants.POST_COMMIT_HOOK_MARKER) &&
      hook.includes(GitConstants.LEGACY_POST_COMMIT_HOOK_MARKER))
  );
}

/** The same for the pre-push hook. */
export function hasDuplicatePrePushBlock(hook: string): boolean {
  return hook.split("# Docuvia Tier B Batch Hook").length > 2;
}

/** Whether Docuvia's block has Windows line endings, with which `sh` cannot run it. */
export function hasCrlfHookBlock(hook: string): boolean {
  return headerLines(hook).some((line) => line.endsWith("\r"));
}

/** Whether there is a block of Docuvia, also one that somebody edited. */
export function hasHookBlock(hook: string): boolean {
  return headerLines(hook).length > 0;
}

/** The first line of every block, without its line feed. */
function headerLines(hook: string): string[] {
  return hook
    .split("\n")
    .filter((line) => line.startsWith("# Docuvia ") && line.includes("Hook"));
}

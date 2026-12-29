import { GitConstants } from "../constants/git-conventions.js";

/** Whether the post-commit hook does its work twice: two blocks, of whatever version. */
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
  return /^# Docuvia [^\r\n]*Hook[^\r\n]*\r\n/m.test(hook);
}

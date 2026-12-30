import {
  docuviaFactory,
  TOKENS,
  type HookRemoval,
  type ILogger,
} from "@workspace/contracts";
import { GitConstants } from "@workspace/contracts";

/**
 * `uninstall`'s git-artifact-removal workflow (phase1-decision-integration.md §10a) — removes
 * all three git hooks `init` installs (post-commit and post-merge, Tier A; pre-push, Tier B batch, decision 1a) via
 * `IKnowledgeGitService`'s symmetric `removePostCommitHook`, `removePostMergeHook` and `removePrePushHook`, plus (unless
 * `keepDb` is set — the same flag that gates local.db's own removal, since the knowledge branch
 * is that same graph's git-portable twin, STOR-001/STOR-002) deletes the hidden orphan
 * `docuvia-knowledge` branch itself via `deleteKnowledgeBranch`. Mirrors `ImpactWorkflow`'s thin
 * shape. Never throws past this layer for a single step's failure — each removal is caught and
 * logged independently, mirroring `uninstallCommand`'s own per-platform non-fatal loop, so one
 * failure never skips the others or the caller's remaining cleanup steps.
 */
export class UninstallHooksWorkflow {
  constructor(
    private readonly workspaceRoot: string,
    private readonly logger: ILogger,
  ) {}

  public async execute(keepDb = false): Promise<{
    postCommitRemoved: boolean;
    postMergeRemoved: boolean;
    prePushRemoved: boolean;
    knowledgeBranchDeleted: boolean;
    /** What is still there because it could not be removed. */
    failed: string[];
  }> {
    const { workspaceRoot, logger } = this;
    const failed: string[] = [];
    const knowledgeGit = docuviaFactory.resolve(TOKENS.KnowledgeGitService, {
      logger,
    });

    const postCommitRemoved = await this.removeHookSafely(
      () => knowledgeGit.removePostCommitHook(workspaceRoot),
      GitConstants.POST_COMMIT_HOOK_NAME,
      failed,
    );
    const postMergeRemoved = await this.removeHookSafely(
      () => knowledgeGit.removePostMergeHook(workspaceRoot),
      GitConstants.POST_MERGE_HOOK_NAME,
      failed,
    );
    const prePushRemoved = await this.removeHookSafely(
      () => knowledgeGit.removePrePushHook(workspaceRoot),
      GitConstants.PRE_PUSH_HOOK_NAME,
      failed,
    );

    let knowledgeBranchDeleted = false;
    if (!keepDb) {
      try {
        ({ deleted: knowledgeBranchDeleted } =
          await knowledgeGit.deleteKnowledgeBranch(workspaceRoot));
      } catch (err) {
        failed.push(`${GitConstants.KNOWLEDGE_ROOT} branch`);
        this.logger.warn("Failed to delete the docuvia-knowledge git branch", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return {
      postCommitRemoved,
      postMergeRemoved,
      prePushRemoved,
      knowledgeBranchDeleted,
      failed,
    };
  }

  /** Runs a single hook-removal call, catching and logging any failure rather than letting it
   *  propagate — so one hook's failure never skips the other. */
  private async removeHookSafely(
    remove: () => Promise<HookRemoval>,
    hookName: string,
    failed: string[],
  ): Promise<boolean> {
    try {
      const { removed, isLeft } = await remove();
      if (isLeft) failed.push(`${hookName} hook`);
      return removed;
    } catch (err) {
      failed.push(`${hookName} hook`);
      this.logger.warn(`Failed to remove the ${hookName} git hook`, {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }
}

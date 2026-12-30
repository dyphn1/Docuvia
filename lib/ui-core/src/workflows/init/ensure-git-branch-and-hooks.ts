import {
  type IKnowledgeGitService,
  type ILogger,
  type IGitProvider,
} from "@workspace/contracts";
import { INIT_MESSAGES } from "./init-messages.js";

/** The knowledge branch is required. Hook installation and tracking checks are best effort. */
export async function ensureGitBranchAndHooks(
  knowledgeGit: IKnowledgeGitService,
  workspaceRoot: string,
  logger: ILogger,
  git?: IGitProvider,
): Promise<{
  branchCreated: boolean;
  hookInstalled: boolean;
  prePushHookInstalled: boolean;
}> {
  const { created: branchCreated } =
    await knowledgeGit.ensureKnowledgeBranch(workspaceRoot);

  const hooksDir = await git
    ?.resolveHooksDir(workspaceRoot)
    .catch(() => undefined);
  logger.info(INIT_MESSAGES.INSTALLING_HOOK);
  const { installed: hookInstalled } = await knowledgeGit.installPostCommitHook(
    workspaceRoot,
    hooksDir,
  );
  await knowledgeGit.installPostMergeHook(workspaceRoot, hooksDir);

  logger.info(INIT_MESSAGES.INSTALLING_PRE_PUSH_HOOK);
  const { installed: prePushHookInstalled } =
    await knowledgeGit.installPrePushHook(workspaceRoot, hooksDir);

  if (git) await reportUntrackedHooks(git, workspaceRoot, hooksDir, logger);

  return { branchCreated, hookInstalled, prePushHookInstalled };
}

async function reportUntrackedHooks(
  git: IGitProvider,
  workspaceRoot: string,
  hooksDir: string | undefined,
  logger: ILogger,
): Promise<void> {
  if (!hooksDir) return;
  const files = await git
    .untrackedHookFiles(workspaceRoot, hooksDir)
    .catch(() => undefined);
  if (files?.length) logger.warn(INIT_MESSAGES.UNTRACKED_HOOKS(files));
}

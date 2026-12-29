import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  IGitProvider,
  HookRemoval,
  IKnowledgeGitService,
  ILogger,
  KnowledgeBranchSyncResult,
  SavableDecision,
} from "@workspace/contracts";
import {
  createNoopLogger,
  DocuviaError,
  ErrorCodes,
  KnowledgeBranchSyncStatuses,
} from "@workspace/contracts";
import {
  GitConstants,
  hasDuplicatePostCommitBlock,
  hasHookBlock,
  parseSourceTrailer,
} from "@workspace/contracts";
import { GitMessages, isDecisionsCommit } from "./git-constants.js";
import { toDecisionCard, MARKDOWN_FILE_EXTENSION } from "./l3-card-renderer.js";
import { withKnowledgeBranchLock } from "./knowledge-branch-lock.js";
import { readSnapshotHeader, warnIfNewerSnapshot } from "./snapshot-version.js";
import { carryOverDecisions } from "./carry-over-decisions.js";

function escapeRegExpLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A block of any version, also one that somebody edited: from its first line, with the `#!`
 *  before it, to the next line that is only `fi`. A file with two blocks has two `#!` lines, so
 *  both have to go. */
const DOCUVIA_HOOK_BLOCK_PATTERN = new RegExp(
  `(?:^#!.*\\r?\\n)?${escapeRegExpLiteral(GitConstants.DOCUVIA_HOOK_HEADER_COMMENT)}[\\s\\S]*?^fi$\\r?\\n?`,
  "gm",
);

const POST_COMMIT_VERSIONS = [
  GitConstants.POST_COMMIT_HOOK_CONTENT,
  GitConstants.PATH_ONLY_POST_COMMIT_HOOK_CONTENT,
  GitConstants.PARALLEL_POST_COMMIT_HOOK_CONTENT,
  GitConstants.PRE_NOHUP_POST_COMMIT_HOOK_CONTENT,
  GitConstants.PRE_FLUSH_L3_POST_COMMIT_HOOK_CONTENT,
  GitConstants.LEGACY_POST_COMMIT_HOOK_CONTENT,
];
const PRE_PUSH_VERSIONS = [
  GitConstants.PRE_PUSH_HOOK_CONTENT,
  GitConstants.NPX_ONLY_PRE_PUSH_HOOK_CONTENT,
  GitConstants.HOOKS_CHECK_PRE_PUSH_HOOK_CONTENT,
  GitConstants.ENV_GATE_PRE_PUSH_HOOK_CONTENT,
  GitConstants.SYNC_KNOWLEDGE_PRE_PUSH_HOOK_CONTENT,
  GitConstants.LEGACY_PRE_PUSH_HOOK_CONTENT,
];

/** Git and editors can turn a tracked hook, as in `.husky/`, into CRLF; `sh` cannot run it then. */
const withCrlf = (text: string) => text.replaceAll("\n", "\r\n");

/** A second block can lack the `#!` line, which only means something at the top of a file. */
const withoutShebang = (block: string) => block.replace(/^#!.*\n/, "");

function withoutBlocks(hook: string, versions: readonly string[]): string {
  return [...versions, ...versions.map(withoutShebang)]
    .flatMap((block) => [block, withCrlf(block)])
    .reduce((rest, block) => rest.split(block).join(""), hook);
}

const withFinalNewline = (hook: string) =>
  hook === "" || hook.endsWith("\n") ? hook : `${hook}\n`;

/** True for a block of an earlier version, with CRLF, or twice. One that somebody edited stays. */
const hasOutdatedBlock = (
  hook: string,
  [current, ...earlier]: readonly string[],
) =>
  hook.split(current).length > 2 ||
  [withCrlf(current), ...earlier, ...earlier.map(withCrlf)].some((block) =>
    hook.includes(block),
  );

/** The knowledge branch and the hooks, on top of `IGitProvider`. */
export class KnowledgeGitService implements IKnowledgeGitService {
  constructor(
    private readonly git: IGitProvider,
    private readonly logger: ILogger = createNoopLogger(),
    /** In ms. `undefined` waits for as long as the transfer takes; a fixed limit used to stop
     *  healthy ones. */
    private readonly gitNetworkTimeoutMs: number | undefined = undefined,
  ) {}

  /** Creates the branch if it is missing. Its first commit is a snapshot of an empty graph, so
   *  every commit on it belongs to a source commit (STOR-001). `init` fails when this throws. */
  public async ensureKnowledgeBranch(
    cwd: string,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
  ): Promise<{ created: boolean }> {
    if (await this.git.branchExists(cwd, branchName)) {
      this.logger.debug(GitMessages.KNOWLEDGE_BRANCH_ALREADY_EXISTS, {
        branchName,
      });
      return { created: false };
    }

    return withKnowledgeBranchLock(this.git, cwd, async () => {
      // Re-check inside the lock: another process may have created the branch between our
      // pre-lock check above and acquiring the lock here (PLAT-006).
      if (await this.git.branchExists(cwd, branchName)) {
        this.logger.warn(GitMessages.CONCURRENT_INITIAL_COMMIT_SKIPPED, {
          branchName,
        });
        return { created: false };
      }

      const emptyDir = await fs.mkdtemp(
        path.join(os.tmpdir(), GitConstants.EMPTY_KNOWLEDGE_TEMP_DIR_PREFIX),
      );
      try {
        await this.packSnapshotToKnowledgeBranchLocked(
          cwd,
          emptyDir,
          branchName,
        );
      } finally {
        await fs.rm(emptyDir, { recursive: true, force: true });
      }

      this.logger.info(GitMessages.CREATED_KNOWLEDGE_BRANCH, { branchName });
      return { created: true };
    });
  }

  /** Deletes the branch. Never throws. */
  public async deleteKnowledgeBranch(
    cwd: string,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
  ): Promise<{ deleted: boolean }> {
    if (!(await this.git.branchExists(cwd, branchName))) {
      this.logger.debug(GitMessages.NO_KNOWLEDGE_BRANCH_TO_DELETE, {
        branchName,
      });
      return { deleted: false };
    }

    try {
      await this.git.deleteBranch(cwd, branchName);
    } catch (err) {
      this.logger.warn(GitMessages.FAILED_TO_DELETE_KNOWLEDGE_BRANCH, {
        branchName,
        error: err instanceof Error ? err.message : String(err),
      });
      return { deleted: false };
    }

    this.logger.info(GitMessages.DELETED_KNOWLEDGE_BRANCH, { branchName });
    return { deleted: true };
  }

  /** What stays when a new block is written; `undefined` when a block was edited, which stays as it
   *  is instead of getting a second one next to it. */
  private linesOfUser(
    hookName: string,
    hook: string | undefined,
    versions: readonly string[],
  ): string | undefined {
    const rest = withoutBlocks(hook ?? "", versions);
    if (!hasHookBlock(rest)) return withFinalNewline(rest);
    this.logger.warn(GitMessages.HOOK_EDITED_BY_HAND(hookName));
    return undefined;
  }

  /** Whether the hook has everything the current version has. */
  private hasCurrentPostCommitHook(hook: string | undefined): boolean {
    return (
      !!hook?.includes(GitConstants.POST_COMMIT_HOOK_MARKER) &&
      !!hook?.includes(GitConstants.POST_COMMIT_FLUSH_L3_MARKER) &&
      !!hook?.includes(GitConstants.POST_COMMIT_SEQUENTIAL_MARKER) &&
      !hasOutdatedBlock(hook, POST_COMMIT_VERSIONS)
    );
  }

  /** The earlier version to replace, or `undefined` when there is none of Docuvia. Checked from
   *  the oldest on, because an old hook lacks the newer markers too. */
  private resolvePostCommitUpgradeSource(
    hook: string | undefined,
  ): string | undefined {
    if (hook?.includes(GitConstants.LEGACY_POST_COMMIT_HOOK_MARKER)) {
      return GitConstants.LEGACY_POST_COMMIT_HOOK_CONTENT;
    }
    if (hook?.includes(GitConstants.POST_COMMIT_HOOK_MARKER)) {
      if (!hook.includes(GitConstants.POST_COMMIT_FLUSH_L3_MARKER)) {
        return GitConstants.PRE_FLUSH_L3_POST_COMMIT_HOOK_CONTENT;
      }
      if (hook.includes(GitConstants.POST_COMMIT_SEQUENTIAL_MARKER)) {
        return GitConstants.PATH_ONLY_POST_COMMIT_HOOK_CONTENT;
      }
      return hook.includes(GitConstants.POST_COMMIT_NOHUP_MARKER)
        ? GitConstants.PARALLEL_POST_COMMIT_HOOK_CONTENT
        : GitConstants.PRE_NOHUP_POST_COMMIT_HOOK_CONTENT;
    }
    return undefined;
  }

  /** Installs the hook or replaces an earlier version, and keeps what the user added. Never
   *  throws: there may be no folder for hooks, and `init` should go on. */
  public async installPostCommitHook(
    cwd: string,
  ): Promise<{ installed: boolean }> {
    const hookName = GitConstants.POST_COMMIT_HOOK_NAME;

    if (!(await this.git.hooksDirExists(cwd))) {
      this.logger.debug(GitMessages.NO_GIT_HOOKS_DIR);
      return { installed: false };
    }

    const existingHook = await this.git.readHookFile(cwd, hookName);
    if (this.hasCurrentPostCommitHook(existingHook)) {
      this.logger.debug(GitMessages.POST_COMMIT_HOOK_ALREADY_INSTALLED);
      return { installed: false };
    }

    // Checked again under the lock, because two processes can get here at once (PLAT-006).
    return withKnowledgeBranchLock(this.git, cwd, async () => {
      const recheckHook = await this.git.readHookFile(cwd, hookName);
      if (this.hasCurrentPostCommitHook(recheckHook)) {
        this.logger.warn(GitMessages.CONCURRENT_HOOK_INSTALL_SKIPPED);
        return { installed: false };
      }

      const upgradeFrom = this.resolvePostCommitUpgradeSource(recheckHook);
      const rest = this.linesOfUser(
        hookName,
        recheckHook,
        POST_COMMIT_VERSIONS,
      );
      if (rest === undefined) return { installed: false };

      try {
        if (upgradeFrom) {
          const upgradedHook = rest + GitConstants.POST_COMMIT_HOOK_CONTENT;
          await this.git.writeHookFile(cwd, hookName, upgradedHook);
        } else {
          await this.git.appendHookFile(
            cwd,
            hookName,
            GitConstants.POST_COMMIT_HOOK_CONTENT,
          );
        }
        await this.git.makeHookExecutable(cwd, hookName);
      } catch (err) {
        // Non-fatal to init — a broken hook write shouldn't fail the whole workflow.
        this.logger.warn(GitMessages.FAILED_TO_INSTALL_HOOK, {
          error: err instanceof Error ? err.message : String(err),
        });
        return { installed: false };
      }

      this.logger.info(
        upgradeFrom === GitConstants.LEGACY_POST_COMMIT_HOOK_CONTENT
          ? GitMessages.UPGRADED_LEGACY_POST_COMMIT_HOOK
          : upgradeFrom === GitConstants.PRE_FLUSH_L3_POST_COMMIT_HOOK_CONTENT
            ? GitMessages.UPGRADED_POST_COMMIT_HOOK_FLUSH_L3
            : upgradeFrom === GitConstants.PRE_NOHUP_POST_COMMIT_HOOK_CONTENT
              ? GitMessages.UPGRADED_POST_COMMIT_HOOK_NOHUP
              : upgradeFrom
                ? GitMessages.UPGRADED_POST_COMMIT_HOOK_SEQUENTIAL
                : GitMessages.INSTALLED_POST_COMMIT_HOOK,
      );
      return { installed: true };
    });
  }

  /** Like `installPostCommitHook`, for the hook that shares the graph on a push. */
  public async installPrePushHook(
    cwd: string,
  ): Promise<{ installed: boolean }> {
    const hookName = GitConstants.PRE_PUSH_HOOK_NAME;

    if (!(await this.git.hooksDirExists(cwd))) {
      this.logger.debug(GitMessages.NO_GIT_HOOKS_DIR);
      return { installed: false };
    }

    const existingHook = await this.git.readHookFile(cwd, hookName);
    if (this.hasCurrentPrePushHook(existingHook)) {
      this.logger.debug(GitMessages.PRE_PUSH_HOOK_ALREADY_INSTALLED);
      return { installed: false };
    }

    return withKnowledgeBranchLock(this.git, cwd, async () => {
      const recheckHook = await this.git.readHookFile(cwd, hookName);
      if (this.hasCurrentPrePushHook(recheckHook)) {
        this.logger.warn(GitMessages.CONCURRENT_PRE_PUSH_HOOK_INSTALL_SKIPPED);
        return { installed: false };
      }

      const upgradeFrom = this.resolvePrePushUpgradeSource(recheckHook);
      const rest = this.linesOfUser(hookName, recheckHook, PRE_PUSH_VERSIONS);
      if (rest === undefined) return { installed: false };

      try {
        if (upgradeFrom) {
          const upgradedHook = rest + GitConstants.PRE_PUSH_HOOK_CONTENT;
          await this.git.writeHookFile(cwd, hookName, upgradedHook);
        } else {
          await this.git.appendHookFile(
            cwd,
            hookName,
            GitConstants.PRE_PUSH_HOOK_CONTENT,
          );
        }
        await this.git.makeHookExecutable(cwd, hookName);
      } catch (err) {
        this.logger.warn(GitMessages.FAILED_TO_INSTALL_PRE_PUSH_HOOK, {
          error: err instanceof Error ? err.message : String(err),
        });
        return { installed: false };
      }

      this.logger.info(
        upgradeFrom
          ? GitMessages.UPGRADED_LEGACY_PRE_PUSH_HOOK
          : GitMessages.INSTALLED_PRE_PUSH_HOOK,
      );
      return { installed: true };
    });
  }

  /** Whether the hook has everything the current version has. */
  private hasCurrentPrePushHook(hook = ""): boolean {
    return (
      [
        GitConstants.PRE_PUSH_HOOK_MARKER,
        GitConstants.PRE_PUSH_SYNC_KNOWLEDGE_MARKER,
        GitConstants.PRE_PUSH_ENV_GATE_MARKER,
        GitConstants.PRE_PUSH_HOOKS_CHECK_MARKER,
        GitConstants.PRE_PUSH_FAILURE_HINT_MARKER,
      ].every((marker) => hook.includes(marker)) &&
      !hasOutdatedBlock(hook, PRE_PUSH_VERSIONS)
    );
  }

  /** The earlier version to replace, or `undefined` when there is none of Docuvia. Checked from
   *  the oldest on, because an old hook lacks the newer markers too. */
  private resolvePrePushUpgradeSource(
    hook: string | undefined,
  ): string | undefined {
    if (!hook?.includes(GitConstants.PRE_PUSH_HOOK_MARKER)) return undefined;
    if (!hook.includes(GitConstants.PRE_PUSH_SYNC_KNOWLEDGE_MARKER)) {
      return GitConstants.LEGACY_PRE_PUSH_HOOK_CONTENT;
    }
    if (!hook.includes(GitConstants.PRE_PUSH_ENV_GATE_MARKER)) {
      return GitConstants.SYNC_KNOWLEDGE_PRE_PUSH_HOOK_CONTENT;
    }
    if (!hook.includes(GitConstants.PRE_PUSH_HOOKS_CHECK_MARKER)) {
      return GitConstants.ENV_GATE_PRE_PUSH_HOOK_CONTENT;
    }
    return hook.includes(GitConstants.PRE_PUSH_FAILURE_HINT_MARKER)
      ? GitConstants.NPX_ONLY_PRE_PUSH_HOOK_CONTENT
      : GitConstants.HOOKS_CHECK_PRE_PUSH_HOOK_CONTENT;
  }

  /** Removes every version of the hook and keeps what the user added; deletes a file that is
   *  empty then. One that was edited stays and is reported. Never throws. */
  public async removePostCommitHook(cwd: string): Promise<HookRemoval> {
    const hookName = GitConstants.POST_COMMIT_HOOK_NAME;

    const existingHook = await this.git.readHookFile(cwd, hookName);
    if (!this.hasAnyPostCommitMarker(existingHook)) {
      this.logger.debug(GitMessages.NO_POST_COMMIT_HOOK_TO_REMOVE);
      return { removed: false };
    }

    return withKnowledgeBranchLock(this.git, cwd, async () => {
      const recheckHook = await this.git.readHookFile(cwd, hookName);
      if (!this.hasAnyPostCommitMarker(recheckHook)) {
        return { removed: false };
      }

      try {
        const remainder = withoutBlocks(recheckHook!, POST_COMMIT_VERSIONS);
        if (remainder !== recheckHook) {
          await this.writeRemainder(cwd, hookName, remainder);
        }
        if (this.hasAnyPostCommitMarker(remainder)) {
          this.logger.warn(GitMessages.HOOK_EDITED_BY_HAND(hookName));
          return { removed: false, isLeft: true };
        }
      } catch (err) {
        this.logger.warn(GitMessages.FAILED_TO_REMOVE_POST_COMMIT_HOOK, {
          error: err instanceof Error ? err.message : String(err),
        });
        return { removed: false, isLeft: true };
      }

      this.logger.info(GitMessages.REMOVED_POST_COMMIT_HOOK);
      return { removed: true };
    });
  }

  /** Writes back what is not Docuvia's, or deletes the hook when that is nothing (#642). */
  private async writeRemainder(
    cwd: string,
    hookName: string,
    remainder: string,
  ): Promise<void> {
    if (remainder.trim() === "") {
      await this.git.deleteHookFile(cwd, hookName);
    } else {
      await this.git.writeHookFile(cwd, hookName, remainder);
    }
  }

  private hasAnyPostCommitMarker(hook: string | undefined): boolean {
    return (
      !!hook?.includes(GitConstants.POST_COMMIT_HOOK_MARKER) ||
      !!hook?.includes(GitConstants.LEGACY_POST_COMMIT_HOOK_MARKER)
    );
  }

  /** Like `removePostCommitHook`. */
  public async removePrePushHook(cwd: string): Promise<HookRemoval> {
    const hookName = GitConstants.PRE_PUSH_HOOK_NAME;

    const existingHook = await this.git.readHookFile(cwd, hookName);
    if (!existingHook?.includes(GitConstants.PRE_PUSH_HOOK_MARKER)) {
      this.logger.debug(GitMessages.NO_PRE_PUSH_HOOK_TO_REMOVE);
      return { removed: false };
    }

    return withKnowledgeBranchLock(this.git, cwd, async () => {
      const recheckHook = await this.git.readHookFile(cwd, hookName);
      if (!recheckHook?.includes(GitConstants.PRE_PUSH_HOOK_MARKER)) {
        return { removed: false };
      }

      try {
        const remainder = withoutBlocks(recheckHook, PRE_PUSH_VERSIONS);
        if (remainder !== recheckHook) {
          await this.writeRemainder(cwd, hookName, remainder);
        }
        if (remainder.includes(GitConstants.PRE_PUSH_HOOK_MARKER)) {
          this.logger.warn(GitMessages.HOOK_EDITED_BY_HAND(hookName));
          return { removed: false, isLeft: true };
        }
      } catch (err) {
        this.logger.warn(GitMessages.FAILED_TO_REMOVE_PRE_PUSH_HOOK, {
          error: err instanceof Error ? err.message : String(err),
        });
        return { removed: false, isLeft: true };
      }

      this.logger.info(GitMessages.REMOVED_PRE_PUSH_HOOK);
      return { removed: true };
    });
  }

  /** Leaves one block: an edited one if there is one, otherwise the current version. Only when the
   *  step of an old version is left next to a newer one, edited blocks go too. Checks under the
   *  lock that there still are two, so a healthy hook is never changed. */
  public async repairDuplicatePostCommitHook(
    cwd: string,
  ): Promise<{ repaired: boolean }> {
    const hookName = GitConstants.POST_COMMIT_HOOK_NAME;

    return withKnowledgeBranchLock(this.git, cwd, async () => {
      const recheckHook = await this.git.readHookFile(cwd, hookName);
      if (!recheckHook || !hasDuplicatePostCommitBlock(recheckHook)) {
        this.logger.debug(GitMessages.NOTHING_TO_REPAIR);
        return { repaired: false };
      }

      try {
        let rest = withoutBlocks(recheckHook, POST_COMMIT_VERSIONS);
        if (rest.includes(GitConstants.LEGACY_POST_COMMIT_HOOK_MARKER)) {
          rest = rest.replace(DOCUVIA_HOOK_BLOCK_PATTERN, "");
        }
        if (hasDuplicatePostCommitBlock(rest)) {
          this.logger.warn(GitMessages.HOOK_EDITED_BY_HAND(hookName));
          return { repaired: false };
        }
        const repaired = hasHookBlock(rest)
          ? rest
          : withFinalNewline(rest) + GitConstants.POST_COMMIT_HOOK_CONTENT;
        await this.git.writeHookFile(cwd, hookName, repaired);
      } catch (err) {
        this.logger.warn(GitMessages.FAILED_TO_INSTALL_HOOK, {
          error: err instanceof Error ? err.message : String(err),
        });
        return { repaired: false };
      }

      this.logger.info(GitMessages.REPAIRED_DUPLICATE_POST_COMMIT_HOOK);
      return { repaired: true };
    });
  }

  public async checkSnapshotVersion(
    cwd: string,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
  ): Promise<void> {
    const tip =
      (await this.git.getBranchTipSha(cwd, branchName)) ??
      (await this.remoteTip(cwd, branchName));
    if (tip) await this.hasNewerSnapshot(cwd, tip);
  }

  private remoteTip(cwd: string, branchName: string) {
    return this.git.getRefSha(
      cwd,
      `${GitConstants.REMOTE_REF_PREFIX}${GitConstants.DEFAULT_REMOTE_NAME}/${branchName}`,
    );
  }

  /** A new clone has the branch only as the one of the remote. When a newer version wrote that,
   *  a local branch of our own would hide it, so the local one starts there. */
  private async adoptNewerRemote(
    cwd: string,
    branchName: string,
  ): Promise<string | undefined> {
    const tip = await this.remoteTip(cwd, branchName);
    if (!tip || !(await this.hasNewerSnapshot(cwd, tip))) return undefined;
    await this.git.updateBranchRef(cwd, branchName, tip);
    return tip;
  }

  private async hasNewerSnapshot(cwd: string, tip: string): Promise<boolean> {
    const raw = await this.git.readFileAtRef(
      cwd,
      tip,
      path.posix.join(
        GitConstants.GRAPH_DIR_NAME,
        GitConstants.METADATA_JSON_NAME,
      ),
    );
    return warnIfNewerSnapshot(readSnapshotHeader(raw), this.logger);
  }

  private async saveRenderedDecisions(
    cwd: string,
    branchName: string,
    tip: string,
    sourceDir: string,
  ): Promise<void> {
    const prefix = path.posix.join(
      GitConstants.KNOWLEDGE_DIR_NAME,
      GitConstants.L3_DIR_NAME,
    );
    const dir = path.join(sourceDir, prefix);
    const files = await fs
      .readdir(dir, { withFileTypes: true })
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
    const saved = await this.cardsAt(cwd, tip);
    const cards = new Map<string, string>();
    for (const file of files) {
      const key = path.posix.join(prefix, file.name);
      if (
        file.isFile() &&
        file.name.endsWith(MARKDOWN_FILE_EXTENSION) &&
        !saved.has(key)
      )
        cards.set(key, await fs.readFile(path.join(dir, file.name), "utf8"));
    }
    await this.addCards(cwd, branchName, tip, cards);
  }

  /** Replaces the content of the branch under the lock unless the tip has a newer format. */
  public async packSnapshotToKnowledgeBranch(
    cwd: string,
    sourceDir: string,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
    sourceSha?: string,
    /** When true (internal operations like snapshot), allows sourceDir outside workspace root. */
    allowOutsideWorkspace = true,
  ): Promise<void | "decisions-only"> {
    return withKnowledgeBranchLock(this.git, cwd, () =>
      this.packSnapshotToKnowledgeBranchLocked(
        cwd,
        sourceDir,
        branchName,
        sourceSha,
        allowOutsideWorkspace,
      ),
    );
  }

  /** For callers that hold the lock already. The commit names its source commit in the subject,
   *  for `git log --grep`, and in full in a trailer, because seven characters can be ambiguous. */
  private async packSnapshotToKnowledgeBranchLocked(
    cwd: string,
    sourceDir: string,
    branchName: string,
    graphSourceSha?: string,
    allowOutsideWorkspace = true,
  ): Promise<void | "decisions-only"> {
    const tip =
      (await this.git.getBranchTipSha(cwd, branchName)) ??
      (await this.adoptNewerRemote(cwd, branchName));
    if (tip && (await this.hasNewerSnapshot(cwd, tip))) {
      await this.saveRenderedDecisions(cwd, branchName, tip, sourceDir);
      return "decisions-only";
    }
    // The graph can be behind HEAD (#652); a commit that was only looked up now would name the wrong one.
    const sourceSha = graphSourceSha ?? (await this.git.getHeadSha(cwd));
    const commitMessage = sourceSha
      ? GitMessages.snapshotCommitMessage(sourceSha)
      : GitMessages.SNAPSHOT_UNKNOWN;
    let timestamp: number | undefined;
    if (sourceSha) {
      try {
        timestamp = await this.git.getCommitTimestamp(cwd, sourceSha);
      } catch {
        // fallback quietly to current timestamp
      }
    }
    if (tip) await carryOverDecisions(this.git, cwd, tip, sourceDir);
    await this.git.packDirectoryToBranch(
      cwd,
      sourceDir,
      branchName,
      commitMessage,
      timestamp,
      allowOutsideWorkspace,
    );
    this.logger.info(GitMessages.PACKED_SNAPSHOT_ONTO_BRANCH, { branchName });
  }

  /**
   * The commit names no source commit: it is no snapshot, only decisions on top of one, so that it
   * does not make the local graph look outdated.
   */
  public async saveDecisions(
    cwd: string,
    decisions: readonly SavableDecision[],
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
  ): Promise<number> {
    return withKnowledgeBranchLock(this.git, cwd, async () => {
      const tip = await this.git.getBranchTipSha(cwd, branchName);
      if (!tip || !this.git.addFilesToBranch) return 0;
      const saved = await this.cardsAt(cwd, tip);
      const cards = new Map<string, string>();
      for (const decision of decisions) {
        const card = toDecisionCard(decision);
        if (card && !saved.has(card.path)) cards.set(card.path, card.content);
      }
      return this.addCards(cwd, branchName, tip, cards);
    });
  }

  private async cardsAt(cwd: string, sha: string): Promise<Set<string>> {
    return new Set(
      await this.git.listFilesAtRef(
        cwd,
        sha,
        `${GitConstants.KNOWLEDGE_DIR_NAME}/${GitConstants.L3_DIR_NAME}`,
      ),
    );
  }

  private async addCards(
    cwd: string,
    branchName: string,
    tip: string,
    cards: ReadonlyMap<string, string>,
  ): Promise<number> {
    if (cards.size === 0 || !this.git.addFilesToBranch) return 0;
    await this.git.addFilesToBranch(
      cwd,
      cards,
      branchName,
      GitMessages.decisionsCommitMessage(cards.size),
      tip,
    );
    return cards.size;
  }

  /**
   * The merge takes the graph of one side, but decisions exist nowhere else: those that only the
   * other side has are added again. One that both sides once had was dropped by the winner on
   * purpose, because it is obsolete.
   */
  private async keepDecisionsOfBoth(
    cwd: string,
    branchName: string,
    mergeSha: string,
    winnerSha: string,
    loserSha: string,
  ): Promise<string> {
    const [kept, others] = await Promise.all([
      this.cardsAt(cwd, winnerSha),
      this.cardsAt(cwd, loserSha),
    ]);
    const missing = [...others].filter((card) => !kept.has(card));
    if (missing.length === 0) return mergeSha;
    const before = await this.git.getMergeBase(cwd, winnerSha, loserSha).then(
      (base) => this.cardsAt(cwd, base),
      () => new Set<string>(),
    );
    const cards = new Map<string, string>();
    for (const card of missing) {
      if (before.has(card)) continue;
      const content = await this.git.readFileAtRef(cwd, loserSha, card);
      if (content === undefined) {
        throw new DocuviaError(
          ErrorCodes.GIT_COMMAND_FAILED,
          GitMessages.decisionNotReadable(card),
        );
      }
      cards.set(card, content);
    }
    await this.addCards(cwd, branchName, mergeSha, cards);
    return (await this.git.getBranchTipSha(cwd, branchName)) ?? mergeSha;
  }

  /** Brings this branch and the one of the remote together, under the lock. */
  public async syncKnowledgeBranch(
    cwd: string,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
    remote: string = GitConstants.DEFAULT_REMOTE_NAME,
  ): Promise<KnowledgeBranchSyncResult> {
    return withKnowledgeBranchLock(this.git, cwd, () =>
      this.reconcile(cwd, branchName, remote),
    );
  }

  private async reconcile(
    cwd: string,
    branchName: string,
    remote: string,
  ): Promise<KnowledgeBranchSyncResult> {
    const remoteUrl = await this.git.getRemoteUrl(cwd);
    if (!remoteUrl) {
      this.logger.debug(GitMessages.NO_REMOTE_SKIP_RECONCILIATION, {
        branchName,
      });
      return { status: KnowledgeBranchSyncStatuses.NO_REMOTE };
    }

    const fetched = await this.tryFetchRemoteBranch(cwd, branchName, remote);
    if (fetched === "unreachable") {
      return { status: KnowledgeBranchSyncStatuses.NO_REMOTE };
    }

    // The local copy of the remote's branch can be from an earlier `origin` (#762).
    const remoteSha =
      fetched === "no-branch"
        ? undefined
        : await this.git.getRefSha(
            cwd,
            `${GitConstants.REMOTE_REF_PREFIX}${remote}/${branchName}`,
          );
    const localSha = await this.git.getBranchTipSha(cwd, branchName);

    return this.resolveBranchSyncOutcome(
      cwd,
      branchName,
      remote,
      localSha,
      remoteSha,
    );
  }

  /** `unreachable` lets work go on offline. `no-branch` is fine: this is the first one to share
   *  it. */
  private async tryFetchRemoteBranch(
    cwd: string,
    branchName: string,
    remote: string,
  ): Promise<"fetched" | "no-branch" | "unreachable"> {
    try {
      await this.git.fetchRef(
        cwd,
        remote,
        branchName,
        this.gitNetworkTimeoutMs,
      );
      return "fetched";
    } catch (err) {
      if (this.isRemoteRefMissingError(err)) {
        this.logger.info(
          GitMessages.REMOTE_KNOWLEDGE_BRANCH_NOT_YET_ON_REMOTE,
          { branchName },
        );
        return "no-branch";
      }
      this.logger.warn(GitMessages.FAILED_TO_FETCH_CONTINUING_OFFLINE, {
        branchName,
        error: err instanceof Error ? err.message : String(err),
      });
      return "unreachable";
    }
  }

  /** Whether the remote was reached but has no such branch. */
  private isRemoteRefMissingError(err: unknown): boolean {
    const message = err instanceof Error ? err.message : String(err);
    return message.includes(GitMessages.REMOTE_REF_NOT_FOUND_TEXT);
  }

  /** Decides the sync outcome once both `localSha`/`remoteSha` are known: missing-side adoption,
   *  already-in-sync, fast-forward, or (falling through) genuine divergence. */
  private async resolveBranchSyncOutcome(
    cwd: string,
    branchName: string,
    remote: string,
    localSha: string | undefined,
    remoteSha: string | undefined,
  ): Promise<KnowledgeBranchSyncResult> {
    const shaResolution = await this.resolveMissingShaOutcome(
      cwd,
      branchName,
      remote,
      localSha,
      remoteSha,
    );
    if ("resolved" in shaResolution) return shaResolution.resolved;
    const { localSha: local, remoteSha: remoteTip } = shaResolution;

    if (local === remoteTip) {
      return {
        status: KnowledgeBranchSyncStatuses.UP_TO_DATE,
        branchTipSha: local,
      };
    }

    const fastForwardResult = await this.resolveFastForwardOutcome(
      cwd,
      branchName,
      remote,
      local,
      remoteTip,
    );
    if (fastForwardResult) return fastForwardResult;

    return this.mergeDivergedBranches(
      cwd,
      branchName,
      remote,
      local,
      remoteTip,
    );
  }

  /** One side has no commit yet: the other one is taken. Otherwise returns both commits. */
  private async resolveMissingShaOutcome(
    cwd: string,
    branchName: string,
    remote: string,
    localSha: string | undefined,
    remoteSha: string | undefined,
  ): Promise<
    | { resolved: KnowledgeBranchSyncResult }
    | { localSha: string; remoteSha: string }
  > {
    if (!remoteSha) {
      if (!localSha) {
        return { resolved: { status: KnowledgeBranchSyncStatuses.UP_TO_DATE } };
      }
      return {
        resolved: {
          status: KnowledgeBranchSyncStatuses.PUSHED_LOCAL,
          branchTipSha: localSha,
          pushError: await this.tryPush(cwd, remote, branchName),
        },
      };
    }
    if (!localSha) {
      await this.git.updateBranchRef(cwd, branchName, remoteSha);
      this.logger.info(GitMessages.ADOPTED_REMOTE_BRANCH, { branchName });
      return {
        resolved: {
          status: KnowledgeBranchSyncStatuses.FAST_FORWARDED_LOCAL,
          branchTipSha: remoteSha,
        },
      };
    }
    return { localSha, remoteSha };
  }

  /** One side only has more commits than the other. `undefined` when both have their own. */
  private async resolveFastForwardOutcome(
    cwd: string,
    branchName: string,
    remote: string,
    localSha: string,
    remoteSha: string,
  ): Promise<KnowledgeBranchSyncResult | undefined> {
    if (await this.git.isAncestor(cwd, localSha, remoteSha)) {
      await this.git.updateBranchRef(cwd, branchName, remoteSha);
      this.logger.info(GitMessages.FAST_FORWARDED_LOCAL_BRANCH, {
        branchName,
        remoteSha,
      });
      return {
        status: KnowledgeBranchSyncStatuses.FAST_FORWARDED_LOCAL,
        branchTipSha: remoteSha,
      };
    }
    if (await this.git.isAncestor(cwd, remoteSha, localSha)) {
      return {
        status: KnowledgeBranchSyncStatuses.PUSHED_LOCAL,
        branchTipSha: localSha,
        pushError: await this.tryPush(cwd, remote, branchName),
      };
    }
    return undefined;
  }

  /** True divergence — tree-adoption merge (STOR-001 point 3): create a 2-parent merge commit
   *  wholesale adopting the winning side's tree, rather than a content-level merge of both. */
  private async mergeDivergedBranches(
    cwd: string,
    branchName: string,
    remote: string,
    localSha: string,
    remoteSha: string,
  ): Promise<KnowledgeBranchSyncResult> {
    const winnerSha = await this.resolveMergeWinner(cwd, localSha, remoteSha);
    const winningTree = await this.git.getTreeSha(cwd, winnerSha);
    const mergeMessage = GitMessages.mergeCommitMessage(winnerSha === localSha);
    const mergeSha = await this.git.createMergeCommit(
      cwd,
      winningTree,
      [localSha, remoteSha],
      mergeMessage,
    );
    await this.git.updateBranchRef(cwd, branchName, mergeSha);
    const tipSha = await this.keepDecisionsOfBoth(
      cwd,
      branchName,
      mergeSha,
      winnerSha,
      winnerSha === localSha ? remoteSha : localSha,
    );
    const pushError = await this.tryPush(cwd, remote, branchName);

    this.logger.info(GitMessages.MERGED_DIVERGED_BRANCH, {
      branchName,
      winner:
        winnerSha === localSha
          ? GitMessages.MERGE_WINNER_LOCAL
          : GitMessages.MERGE_WINNER_REMOTE,
      mergeSha,
    });
    return {
      status: KnowledgeBranchSyncStatuses.MERGED,
      branchTipSha: tipSha,
      pushError,
    };
  }

  /** Returns why the push failed. It does not throw, because the local branch is still good. */
  private async tryPush(
    cwd: string,
    remote: string,
    branchName: string,
  ): Promise<string | undefined> {
    try {
      await this.git.pushRef(cwd, remote, branchName, this.gitNetworkTimeoutMs);
      return undefined;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.warn(GitMessages.FAILED_TO_PUSH_WILL_RETRY, {
        branchName,
        error,
      });
      return error;
    }
  }

  /** The source commit of the snapshot at `sha`, or of the one below decisions saved on top. */
  private async sourceOfTip(
    cwd: string,
    sha: string,
  ): Promise<string | undefined> {
    const [tip] = await this.git.getCommitLog(cwd, sha, 1);
    if (!tip || !isDecisionsCommit(tip.message)) {
      return tip && parseSourceTrailer(tip.message);
    }
    const log = await this.git.getCommitLog(
      cwd,
      sha,
      GitConstants.KNOWLEDGE_LOG_SCAN_LIMIT,
    );
    const snapshot = log.find(({ message }) => !isDecisionsCommit(message));
    return snapshot && parseSourceTrailer(snapshot.message);
  }

  /** The side whose source commit comes later. If neither follows the other, or one is not known
   *  here, the newer date decides. */
  private async resolveMergeWinner(
    cwd: string,
    shaA: string,
    shaB: string,
  ): Promise<string> {
    // This version cannot write what a newer one wrote, so it must not drop it either.
    const [isNewerA, isNewerB] = await Promise.all([
      this.hasNewerSnapshot(cwd, shaA),
      this.hasNewerSnapshot(cwd, shaB),
    ]);
    if (isNewerA !== isNewerB) return isNewerA ? shaA : shaB;

    const [sourceA, sourceB] = await Promise.all([
      this.sourceOfTip(cwd, shaA),
      this.sourceOfTip(cwd, shaB),
    ]);

    if (sourceA && sourceB) {
      try {
        if (await this.git.isAncestor(cwd, sourceA, sourceB)) return shaB;
        if (await this.git.isAncestor(cwd, sourceB, sourceA)) return shaA;
      } catch {
        // Fall through to the timestamp fallback below.
      }
    }

    const [tsA, tsB] = await Promise.all([
      this.git.getCommitTimestamp(cwd, shaA),
      this.git.getCommitTimestamp(cwd, shaB),
    ]);
    return tsA >= tsB ? shaA : shaB;
  }

  /** The newest source commit named on the branch, for a database from before it stored that
   *  itself. */
  public async resolveNewestSourceTrailerSha(
    cwd: string,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
  ): Promise<string | undefined> {
    const log = await this.git.getCommitLog(
      cwd,
      branchName,
      GitConstants.KNOWLEDGE_LOG_SCAN_LIMIT,
    );
    for (const entry of log) {
      const sourceSha = parseSourceTrailer(entry.message);
      if (sourceSha) return sourceSha;
    }
    return undefined;
  }

  public async resolveKnowledgeCommitForSource(
    cwd: string,
    sourceSha: string,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
  ): Promise<string | undefined> {
    const log = await this.git.getCommitLog(
      cwd,
      branchName,
      GitConstants.KNOWLEDGE_LOG_SCAN_LIMIT,
    );
    for (const entry of log) {
      if (parseSourceTrailer(entry.message) === sourceSha) return entry.sha;
    }
    return undefined;
  }

  public async hasSourceCommitInHistory(
    cwd: string,
    sourceSha: string,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
  ): Promise<boolean> {
    return (
      (await this.resolveKnowledgeCommitForSource(
        cwd,
        sourceSha,
        branchName,
      )) !== undefined
    );
  }

  /** Thin pass-through to `withKnowledgeBranchLock` — see `IKnowledgeGitService`'s doc comment. */
  public async runUnderKnowledgeLock<T>(
    cwd: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    return withKnowledgeBranchLock(this.git, cwd, fn);
  }
}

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
  isShellHook,
  withHookBlock,
  parseSourceTrailer,
} from "@workspace/contracts";
import { GitMessages, isDecisionsCommit } from "./git-constants.js";
import {
  l2GitPathOfKey,
  toDecisionCard,
  MARKDOWN_FILE_EXTENSION,
} from "./l3-card-renderer.js";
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

const hooks = {
  commit: {
    name: GitConstants.POST_COMMIT_HOOK_NAME,
    versions: [
      GitConstants.POST_COMMIT_HOOK_CONTENT,
      GitConstants.PREVIOUS_POST_COMMIT_HOOK_CONTENT,
      GitConstants.PATH_ONLY_POST_COMMIT_HOOK_CONTENT,
      GitConstants.PARALLEL_POST_COMMIT_HOOK_CONTENT,
      GitConstants.PRE_NOHUP_POST_COMMIT_HOOK_CONTENT,
      GitConstants.PRE_FLUSH_L3_POST_COMMIT_HOOK_CONTENT,
      GitConstants.LEGACY_POST_COMMIT_HOOK_CONTENT,
    ],
    markers: [
      GitConstants.POST_COMMIT_HOOK_MARKER,
      GitConstants.POST_COMMIT_FLUSH_L3_MARKER,
      GitConstants.POST_COMMIT_SEQUENTIAL_MARKER,
    ],
    present: (hook: string) =>
      hook.includes(GitConstants.POST_COMMIT_HOOK_MARKER) ||
      hook.includes(GitConstants.LEGACY_POST_COMMIT_HOOK_MARKER),
    upgraded: (hook: string) => {
      if (hook.includes(GitConstants.LEGACY_POST_COMMIT_HOOK_MARKER))
        return GitMessages.UPGRADED_LEGACY_POST_COMMIT_HOOK;
      if (!hook.includes(GitConstants.POST_COMMIT_FLUSH_L3_MARKER))
        return GitMessages.UPGRADED_POST_COMMIT_HOOK_FLUSH_L3;
      if (
        !hook.includes(GitConstants.POST_COMMIT_NOHUP_MARKER) &&
        !hook.includes(GitConstants.POST_COMMIT_SEQUENTIAL_MARKER)
      )
        return GitMessages.UPGRADED_POST_COMMIT_HOOK_NOHUP;
      return GitMessages.UPGRADED_POST_COMMIT_HOOK_SEQUENTIAL;
    },
    alreadyInstalled: GitMessages.POST_COMMIT_HOOK_ALREADY_INSTALLED,
    concurrent: GitMessages.CONCURRENT_HOOK_INSTALL_SKIPPED,
    installed: GitMessages.INSTALLED_POST_COMMIT_HOOK,
    failed: GitMessages.FAILED_TO_INSTALL_HOOK,
    absent: GitMessages.NO_POST_COMMIT_HOOK_TO_REMOVE,
    removed: GitMessages.REMOVED_POST_COMMIT_HOOK,
    removalFailed: GitMessages.FAILED_TO_REMOVE_POST_COMMIT_HOOK,
  },
  merge: {
    name: GitConstants.POST_MERGE_HOOK_NAME,
    versions: [GitConstants.POST_MERGE_HOOK_CONTENT],
    markers: [GitConstants.POST_COMMIT_HOOK_MARKER],
    present: (hook: string) =>
      hook.includes(GitConstants.POST_COMMIT_HOOK_MARKER),
    upgraded: () => GitMessages.UPGRADED_POST_MERGE_HOOK,
    alreadyInstalled: GitMessages.POST_MERGE_HOOK_ALREADY_INSTALLED,
    concurrent: GitMessages.CONCURRENT_POST_MERGE_HOOK_INSTALL_SKIPPED,
    installed: GitMessages.INSTALLED_POST_MERGE_HOOK,
    failed: GitMessages.FAILED_TO_INSTALL_POST_MERGE_HOOK,
    absent: GitMessages.NO_POST_MERGE_HOOK_TO_REMOVE,
    removed: GitMessages.REMOVED_POST_MERGE_HOOK,
    removalFailed: GitMessages.FAILED_TO_REMOVE_POST_MERGE_HOOK,
  },
  push: {
    name: GitConstants.PRE_PUSH_HOOK_NAME,
    versions: [
      GitConstants.PRE_PUSH_HOOK_CONTENT,
      GitConstants.APPENDED_PRE_PUSH_HOOK_CONTENT,
      GitConstants.PREVIOUS_PRE_PUSH_HOOK_CONTENT,
      GitConstants.NPX_ONLY_PRE_PUSH_HOOK_CONTENT,
      GitConstants.HOOKS_CHECK_PRE_PUSH_HOOK_CONTENT,
      GitConstants.ENV_GATE_PRE_PUSH_HOOK_CONTENT,
      GitConstants.SYNC_KNOWLEDGE_PRE_PUSH_HOOK_CONTENT,
      GitConstants.LEGACY_PRE_PUSH_HOOK_CONTENT,
    ],
    markers: [
      GitConstants.PRE_PUSH_HOOK_MARKER,
      GitConstants.PRE_PUSH_SYNC_KNOWLEDGE_MARKER,
      GitConstants.PRE_PUSH_ENV_GATE_MARKER,
      GitConstants.PRE_PUSH_HOOKS_CHECK_MARKER,
      GitConstants.PRE_PUSH_FAILURE_HINT_MARKER,
    ],
    present: (hook: string) => hook.includes(GitConstants.PRE_PUSH_HOOK_MARKER),
    upgraded: () => GitMessages.UPGRADED_LEGACY_PRE_PUSH_HOOK,
    alreadyInstalled: GitMessages.PRE_PUSH_HOOK_ALREADY_INSTALLED,
    concurrent: GitMessages.CONCURRENT_PRE_PUSH_HOOK_INSTALL_SKIPPED,
    installed: GitMessages.INSTALLED_PRE_PUSH_HOOK,
    failed: GitMessages.FAILED_TO_INSTALL_PRE_PUSH_HOOK,
    absent: GitMessages.NO_PRE_PUSH_HOOK_TO_REMOVE,
    removed: GitMessages.REMOVED_PRE_PUSH_HOOK,
    removalFailed: GitMessages.FAILED_TO_REMOVE_PRE_PUSH_HOOK,
  },
};
type Hook = (typeof hooks)[keyof typeof hooks];

/** Git and editors can turn a tracked hook, as in `.husky/`, into CRLF; `sh` cannot run it then. */
const withCrlf = (text: string) => text.replaceAll("\n", "\r\n");

/** A second block can lack the `#!` line, which only means something at the top of a file. */
const withoutShebang = (block: string) => block.replace(/^#!.*\n/, "");

function withoutBlocks(hook: string, versions: readonly string[]): string {
  const rest = [...versions, ...versions.map(withoutShebang)]
    .flatMap((block) => [block, withCrlf(block)])
    .reduce((text, block) => text.split(block).join(""), hook);
  // The first line of the block can be the one of the project, whose lines need the same shell.
  const [shebang] = /^#!.*\n/.exec(hook) ?? [""];
  return rest.trim() === "" || rest.startsWith("#!") ? rest : shebang + rest;
}

/** True for a block of an earlier version, with CRLF, or twice, each with or without its `#!` line.
 *  One that somebody edited stays. */
function hasOutdatedBlock(hook: string, versions: readonly string[]): boolean {
  const [current, ...earlier] = versions.map(withoutShebang);
  return (
    hook.split(current).length > 2 ||
    [withCrlf(current), ...earlier, ...earlier.map(withCrlf)].some((block) =>
      hook.includes(block),
    )
  );
}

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

  public installPostCommitHook(cwd: string, hooksDir?: string) {
    return this.installHook(cwd, hooks.commit, hooksDir);
  }

  public installPostMergeHook(cwd: string, hooksDir?: string) {
    return this.installHook(cwd, hooks.merge, hooksDir);
  }

  public installPrePushHook(cwd: string, hooksDir?: string) {
    return this.installHook(cwd, hooks.push, hooksDir);
  }

  /** Recheck under the lock before appending or upgrading, preserving the user's lines. */
  private async installHook(
    cwd: string,
    hook: Hook,
    hooksDir?: string,
  ): Promise<{ installed: boolean }> {
    const { name, versions, markers } = hook;
    const dir = hooksDir ? [hooksDir] : [];
    const current = (text = "") => {
      const own = withoutBlocks(text, versions);
      return (
        markers.every((marker) => text.includes(marker)) &&
        !hasOutdatedBlock(text, versions) &&
        // Without a known block, the project calls Docuvia in its own way.
        (own === text ||
          hasHookBlock(own) ||
          text === withHookBlock(own, versions[0]))
      );
    };
    if (!(await this.git.hooksDirExists(cwd, hooksDir))) {
      this.logger.debug(GitMessages.NO_GIT_HOOKS_DIR);
      return { installed: false };
    }
    if (current(await this.git.readHookFile(cwd, name, hooksDir))) {
      this.logger.debug(hook.alreadyInstalled);
      return { installed: false };
    }

    return withKnowledgeBranchLock(this.git, cwd, async () => {
      const text = (await this.git.readHookFile(cwd, name, hooksDir)) ?? "";
      if (current(text)) {
        this.logger.warn(hook.concurrent);
        return { installed: false };
      }
      const rest = withoutBlocks(text, versions);
      if (hasHookBlock(rest)) {
        this.logger.warn(GitMessages.HOOK_EDITED_BY_HAND(name));
        return { installed: false };
      }
      const upgrade = hook.present(text);
      try {
        if (!isShellHook(rest)) {
          // Lines of `sh` broke it (#832), so what an earlier version added goes.
          if (rest !== text)
            await this.git.writeHookFile(cwd, name, rest, ...dir);
          this.logger.warn(GitMessages.HOOK_NOT_SHELL(name));
          return { installed: false };
        }
        if (text === "") {
          await this.git.appendHookFile(cwd, name, versions[0], ...dir);
        } else {
          await this.git.writeHookFile(
            cwd,
            name,
            withHookBlock(rest, versions[0]),
            ...dir,
          );
        }
        await this.git.makeHookExecutable(cwd, name, ...dir);
      } catch (err) {
        this.logger.warn(hook.failed, { error: String(err) });
        return { installed: false };
      }
      this.logger.info(upgrade ? hook.upgraded(text) : hook.installed);
      return { installed: true };
    });
  }

  public removePostCommitHook(cwd: string) {
    return this.removeHook(cwd, hooks.commit);
  }

  public removePostMergeHook(cwd: string) {
    return this.removeHook(cwd, hooks.merge);
  }

  public removePrePushHook(cwd: string) {
    return this.removeHook(cwd, hooks.push);
  }

  private async removeHook(cwd: string, hook: Hook): Promise<HookRemoval> {
    const { name, versions, present } = hook;
    if (!present((await this.git.readHookFile(cwd, name)) ?? "")) {
      this.logger.debug(hook.absent);
      return { removed: false };
    }
    return withKnowledgeBranchLock(this.git, cwd, async () => {
      const text = (await this.git.readHookFile(cwd, name)) ?? "";
      if (!present(text)) return { removed: false };
      try {
        const remainder = withoutBlocks(text, versions);
        if (remainder !== text) await this.writeRemainder(cwd, name, remainder);
        if (present(remainder)) {
          this.logger.warn(GitMessages.HOOK_EDITED_BY_HAND(name));
          return { removed: false, isLeft: true };
        }
      } catch (err) {
        this.logger.warn(hook.removalFailed, { error: String(err) });
        return { removed: false, isLeft: true };
      }
      this.logger.info(hook.removed);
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

  /** Leaves one block: an edited one if there is one, otherwise the current version. Only when the
   *  step of an old version is left next to a newer one, edited blocks go too. Checks under the
   *  lock that there still are two, so a healthy hook is never changed. */
  public async repairDuplicatePostCommitHook(
    cwd: string,
    hookName: string = GitConstants.POST_COMMIT_HOOK_NAME,
  ): Promise<{ repaired: boolean }> {
    const versions =
      hookName === GitConstants.POST_MERGE_HOOK_NAME
        ? hooks.merge.versions
        : hooks.commit.versions;

    return withKnowledgeBranchLock(this.git, cwd, async () => {
      const recheckHook = await this.git.readHookFile(cwd, hookName);
      if (!recheckHook || !hasDuplicatePostCommitBlock(recheckHook)) {
        this.logger.debug(GitMessages.NOTHING_TO_REPAIR);
        return { repaired: false };
      }

      try {
        let rest = withoutBlocks(recheckHook, versions);
        if (rest.includes(GitConstants.LEGACY_POST_COMMIT_HOOK_MARKER)) {
          rest = rest.replace(DOCUVIA_HOOK_BLOCK_PATTERN, "");
        }
        if (hasDuplicatePostCommitBlock(rest)) {
          this.logger.warn(GitMessages.HOOK_EDITED_BY_HAND(hookName));
          return { repaired: false };
        }
        const repaired = hasHookBlock(rest)
          ? rest
          : withHookBlock(rest, versions[0]);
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
      const directories = new Map<string, string[]>();
      for (const decision of decisions) {
        const card = toDecisionCard(decision);
        if (!card || saved.has(card.path)) continue;
        const target = decision.nodeKey && l2GitPathOfKey(decision.nodeKey);
        if (!target) {
          cards.set(card.path, card.content);
          continue;
        }
        const dir = path.posix.dirname(target);
        const files =
          directories.get(dir) ?? (await this.filesInFolder(cwd, tip, dir));
        directories.set(dir, files);
        cards.set(card.path, toDecisionCard(decision, files)!.content);
      }
      return this.addCards(cwd, branchName, tip, cards);
    });
  }

  /** A folder can be stored with another case, see `foldersByOneName`. */
  private async filesInFolder(cwd: string, sha: string, folder: string) {
    const files = await this.git.listFilesAtRef(cwd, sha, folder);
    if (files.length > 0) return files;
    let [stored, ...parts] = folder.split("/");
    for (const part of parts) {
      const wanted = `${stored}/${part}`.toLowerCase();
      const entries = await this.git.listFilesAtRef(cwd, sha, stored);
      const match = entries.find((entry) => entry.toLowerCase() === wanted);
      if (!match) return [];
      stored = match;
    }
    return this.git.listFilesAtRef(cwd, sha, stored);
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

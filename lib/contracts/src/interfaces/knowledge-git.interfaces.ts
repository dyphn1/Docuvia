import type { L3NodeRow } from "./graph-store.interfaces.js";
export const KnowledgeBranchSyncStatuses = {
  NO_REMOTE: "no-remote",
  UP_TO_DATE: "up-to-date",
  FAST_FORWARDED_LOCAL: "fast-forwarded-local",
  PUSHED_LOCAL: "pushed-local",
  MERGED: "merged",
} as const;
export type KnowledgeBranchSyncStatus =
  (typeof KnowledgeBranchSyncStatuses)[keyof typeof KnowledgeBranchSyncStatuses];

/** Outcome of `IKnowledgeGitService.syncKnowledgeBranch()` (STOR-001 point 3). */
export interface KnowledgeBranchSyncResult {
  /**
   * `no-remote`: no `origin` configured, or the fetch failed (offline) — purely local, not an
   * error. `up-to-date`: local and remote already match. `fast-forwarded-local`: local moved to
   * match a strictly-ahead remote (or adopted the remote wholesale when no local copy existed).
   * `pushed-local`: local was strictly ahead (or the remote had no copy yet) and was pushed.
   * `merged`: local and remote had genuinely diverged; a tree-adoption merge commit was created
   * and pushed.
   */
  status: KnowledgeBranchSyncStatus;
  /** The branch's resulting tip sha. Undefined when there is no branch, or for `no-remote`. */
  branchTipSha?: string;
  /** Why the remote did not take the branch. The local one is complete in that case. */
  pushError?: string;
}

/** `isLeft`: Docuvia's lines are still in the hook, because they were edited or cannot be written. */
export interface HookRemoval {
  removed: boolean;
  isLeft?: boolean;
}

/**
 * Docuvia-specific git behavior — implemented by `lib/core/git` on top of `IGitProvider`.
 * This is the "generating knowledge branches" example named directly in
 * docs/gitbook/architecture/virtual-contracts-architecture.md's Domain Core section.
 */
export interface SavableDecision {
  row: L3NodeRow;
  /** The node that it belongs to; `undefined` when that is no longer in the graph. */
  nodeKey: string | undefined;
}

export interface IKnowledgeGitService {
  ensureKnowledgeBranch(
    cwd: string,
    branchName?: string,
  ): Promise<{ created: boolean }>;
  installPostCommitHook(
    cwd: string,
    hooksDir?: string,
  ): Promise<{ installed: boolean }>;
  installPostMergeHook(
    cwd: string,
    hooksDir?: string,
  ): Promise<{ installed: boolean }>;
  /**
   * Installs the pre-push hook that fires the Tier B batch (`docuvia analyze --escalate-to-lsp
   * && docuvia snapshot`, phase1-decision-integration.md §8h) — the "share code, share knowledge"
   * trigger PLAT-007 settles on for Phase 1 (no idle timer). Mirrors
   * `installPostCommitHook`'s marker, lock and upgrade behavior. Non-fatal by design, same reasoning as `installPostCommitHook`.
   */
  installPrePushHook(
    cwd: string,
    hooksDir?: string,
  ): Promise<{ installed: boolean }>;
  /**
   * Removes the Docuvia post-commit hook block (both the current and, if also present, the
   * legacy pre-Slice-2b content) from `.git/hooks/post-commit`, preserving any non-Docuvia
   * content in the same file byte-for-byte (phase1-decision-integration.md §10a) — `uninstall`'s
   * symmetric counterpart to `installPostCommitHook`. A hook file that's absent or doesn't carry
   * either marker is a clean no-op (`{ removed: false }`). Never throws — non-fatal by the same
   * convention as the install methods.
   */
  removePostCommitHook(cwd: string): Promise<HookRemoval>;
  removePostMergeHook(cwd: string): Promise<HookRemoval>;
  /**
   * Removes the Docuvia pre-push hook block from `.git/hooks/pre-push`, preserving any
   * non-Docuvia content in the same file byte-for-byte (phase1-decision-integration.md §10a) —
   * `uninstall`'s symmetric counterpart to `installPrePushHook`. A hook file that's absent or
   * doesn't carry the marker is a clean no-op (`{ removed: false }`). Never throws.
   */
  removePrePushHook(cwd: string): Promise<HookRemoval>;
  /**
   * `uninstall`'s teardown of the hidden knowledge branch itself — the orphan branch
   * `ensureKnowledgeBranch` creates. `{ deleted: false }` (never throws) when the branch doesn't
   * exist, matching every other uninstall step's non-fatal, idempotent shape.
   */
  deleteKnowledgeBranch(
    cwd: string,
    branchName?: string,
  ): Promise<{ deleted: boolean }>;
  /**
   * `doctor --fix`'s explicit, opt-in repair of the legacy-hook duplicate-block case
   * (phase1-decision-integration.md §10d): re-checks (TOCTOU-safe) that `.git/hooks/post-commit`
   * still carries both the current and legacy Docuvia blocks, strips every Docuvia-authored block
   * via a marker-bounded extraction (robust to minor hand-edits, unlike `installPostCommitHook`'s
   * exact-content-match upgrade path), and appends exactly one canonical
   * `POST_COMMIT_HOOK_CONTENT` block. Never silently mutates a healthy hook — `{ repaired: false }`
   * when the re-check finds nothing to repair. Never throws.
   */
  repairDuplicatePostCommitHook(
    cwd: string,
    hookName?: string,
  ): Promise<{ repaired: boolean }>;
  /** Reports unsupported versions at the branch tip without changing the branch. */
  checkSnapshotVersion?(cwd: string, branchName?: string): Promise<void>;
  /** Packs a rendered snapshot directory (see `ISnapshotRenderer`) onto the hidden knowledge branch, wholesale replacing its tree. `sourceSha` is the commit the graph was built from; `HEAD` when it is not known. */
  packSnapshotToKnowledgeBranch(
    cwd: string,
    sourceDir: string,
    branchName?: string,
    sourceSha?: string,
    allowOutsideWorkspace?: boolean,
  ): Promise<void | "decisions-only">;
  /**
   * Adds the decisions that the branch does not have yet, without rendering the graph again (#730).
   * Returns how many. Does nothing without a knowledge branch. Optional for test doubles.
   */
  saveDecisions?(
    cwd: string,
    decisions: readonly SavableDecision[],
    branchName?: string,
  ): Promise<number>;
  /**
   * Cross-clone reconciliation (STOR-001 point 3): fetches `origin`'s copy of the knowledge
   * branch and reconciles it with the local one — a plain fast-forward in either direction when
   * possible, or a tree-adoption merge (winner = the side whose stamped source commit is a
   * descendant of the other's, falling back to committer timestamp) when they've genuinely
   * diverged. A no-op (`status: "no-remote"`) when there's no `origin`, or the fetch fails
   * (offline) — this never fails a caller's `snapshot`/`hydrate` over a network hiccup.
   */
  syncKnowledgeBranch(
    cwd: string,
    branchName?: string,
    remote?: string,
  ): Promise<KnowledgeBranchSyncResult>;
  /**
   * The `Docuvia-Source` trailer sha stamped on the knowledge branch's most recent commit that
   * carries one (STOR-001 point 4) — `analyze` auto mode's delta-baseline fallback for pre-Slice-2
   * workspaces where `docuvia_meta`'s `lastIngestedSourceSha` key hasn't been written yet
   * (phase1-decision-integration.md §6a's fallback order). Undefined if the branch doesn't exist
   * or none of its commits carry the trailer.
   */
  resolveNewestSourceTrailerSha(
    cwd: string,
    branchName?: string,
  ): Promise<string | undefined>;
  /**
   * Resolves the newest knowledge-branch commit whose `Docuvia-Source` trailer exactly matches
   * `sourceSha`. Snapshot skip checks use the returned commit so restore metadata is verified on
   * the snapshot that actually represents the current source HEAD, not merely on the branch tip.
   */
  resolveKnowledgeCommitForSource?(
    cwd: string,
    sourceSha: string,
    branchName?: string,
  ): Promise<string | undefined>;
  /**
   * Scans the knowledge branch's history to check if a specific source commit sha has already
   * been snapshotted (has a corresponding commit with a matching `Docuvia-Source` trailer).
   */
  hasSourceCommitInHistory?(
    cwd: string,
    sourceSha: string,
    branchName?: string,
  ): Promise<boolean>;
  /**
   * Runs `fn` while holding the knowledge-branch lock (the same advisory
   * `.git/docuvia-knowledge.lock` `packSnapshotToKnowledgeBranch`/`syncKnowledgeBranch` use,
   * STOR-001/PLAT-006) — `analyze` auto mode's delta persist step takes this lock for its
   * local.db writes (phase1-decision-integration.md §6b's locking requirement; PLAT-007's
   * reliability section), even though it doesn't itself mutate the knowledge branch ref, so it
   * can't race a concurrent `snapshot`'s read-then-pack of the same local.db. Exposed as a
   * generic method (rather than requiring `lib/ui-core` to import `lib/core`'s
   * `withKnowledgeBranchLock` helper directly) to keep the Orchestration layer resolving
   * everything by token, per the Virtual Contracts architecture.
   */
  runUnderKnowledgeLock<T>(cwd: string, fn: () => Promise<T>): Promise<T>;
}

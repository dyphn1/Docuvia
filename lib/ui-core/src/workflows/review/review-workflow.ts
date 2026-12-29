import {
  docuviaFactory,
  TOKENS,
  DocuviaError,
  ErrorCodes,
  type IGitProvider,
  type ILogger,
} from "@workspace/contracts";
import { REVIEW_EVENTS, REVIEW_MESSAGES } from "./review-messages.js";
import { appendReviewLogLine } from "./review-log-writer.js";
import type { ReviewResult } from "./review-result.js";
import {
  collectBriefInput,
  type BriefComparison,
} from "./collect-brief-input.js";
import { missingDecision } from "./find-recorded-decision.js";
import { resolveDbPath } from "../../utils/resolve-db-path.js";
import { ensureHydrated } from "../../utils/ensure-hydrated.js";

async function assertHeadMatchesCheckedOutCommit(
  git: Pick<IGitProvider, "getRefSha" | "getHeadSha">,
  workspaceRoot: string,
  headRef: string,
): Promise<void> {
  const [headSha, checkedOutHeadSha] = await Promise.all([
    git.getRefSha(workspaceRoot, headRef),
    git.getHeadSha(workspaceRoot),
  ]);
  if (!headSha || !checkedOutHeadSha || headSha !== checkedOutHeadSha) {
    throw new DocuviaError(
      ErrorCodes.INVALID_INPUT,
      REVIEW_MESSAGES.HEAD_MUST_MATCH_CHECKED_OUT_HEAD,
    );
  }
}

/** Without this, Git's failure to compare would read as "nothing changed, low risk" (#687). */
async function assertBaseExists(
  git: Pick<IGitProvider, "getRefSha">,
  workspaceRoot: string,
  baseRef: string,
): Promise<void> {
  if (await git.getRefSha(workspaceRoot, baseRef)) return;
  throw new DocuviaError(
    ErrorCodes.INVALID_INPUT,
    REVIEW_MESSAGES.BASE_NOT_FOUND(baseRef),
  );
}

/** Resolves both ends of the review and the files changed between them. */
async function resolveComparison(
  git: IGitProvider,
  workspaceRoot: string,
  baseRef: string | undefined,
  headRef: string | undefined,
): Promise<BriefComparison> {
  if (baseRef && headRef) {
    const mergeBase = await git.getMergeBase(workspaceRoot, baseRef, headRef);
    return {
      baseSha: mergeBase,
      headSha: (await git.getHeadSha(workspaceRoot)) ?? null,
      changes: await git.getChangedFilesSince(
        workspaceRoot,
        mergeBase,
        headRef,
      ),
    };
  }
  const baseSha = baseRef
    ? await git.getRefSha(workspaceRoot, baseRef)
    : await git.getHeadSha(workspaceRoot);
  return {
    baseSha: baseSha ?? null,
    headSha: null,
    changes: await git.getChangedFilesSince(workspaceRoot, baseRef),
  };
}

/**
 * The `review` workflow (file-level change detection) — resolves the changed-file set via
 * `IGitProvider.getChangedFilesSince`, opens `.docuvia/local.db` readonly, then delegates
 * blast-radius resolution + risk aggregation to the Domain Core's `IChangeDetectionService`
 * (mirrors old Docuvia's `ChangeDetectionService.detectChanges`, split across the
 * orchestration/domain boundary per the Two-Layer Virtual Contracts architecture).
 */
export class ReviewWorkflow {
  constructor(
    private readonly workspaceRoot: string,
    private readonly logger: ILogger,
  ) {}

  public async execute(
    baseRef?: string,
    headRef?: string,
    request?: string,
  ): Promise<ReviewResult> {
    const { workspaceRoot, logger } = this;
    const git = docuviaFactory.resolve(TOKENS.GitProvider);

    if (headRef) {
      if (!baseRef) {
        throw new DocuviaError(
          ErrorCodes.INVALID_INPUT,
          REVIEW_MESSAGES.HEAD_REQUIRES_BASE_REF,
        );
      }

      await assertHeadMatchesCheckedOutCommit(git, workspaceRoot, headRef);
    }
    if (baseRef) await assertBaseExists(git, workspaceRoot, baseRef);

    logger.info(REVIEW_MESSAGES.DETECTING_CHANGES);
    await appendReviewLogLine(workspaceRoot, {
      event: REVIEW_EVENTS.START,
      baseRef: baseRef ?? null,
    });

    const comparison = await resolveComparison(
      git,
      workspaceRoot,
      baseRef,
      headRef,
    );
    const filesChanged = comparison.changes.map((c) => ({
      file: c.file,
      status: c.status,
      ...(c.oldFile ? { oldFile: c.oldFile } : {}),
      ...(c.unreadable ? { unreadable: c.unreadable } : {}),
    }));

    await ensureHydrated(workspaceRoot, logger);

    const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
    let store;
    try {
      store = await openStore({
        dbPath: resolveDbPath(workspaceRoot),
        readonly: true,
      });
    } catch (err) {
      if (err instanceof DocuviaError && err.code === ErrorCodes.DB_NOT_FOUND) {
        await appendReviewLogLine(workspaceRoot, {
          event: REVIEW_EVENTS.ERROR,
          message: REVIEW_MESSAGES.DB_NOT_FOUND,
        });
        throw new DocuviaError(
          ErrorCodes.DB_NOT_FOUND,
          REVIEW_MESSAGES.DB_NOT_FOUND,
          err,
        );
      }
      throw err;
    }

    try {
      const changeDetectionService = docuviaFactory.resolve(
        TOKENS.ChangeDetectionService,
        { logger },
      );
      const result = changeDetectionService.detectChanges({
        store,
        baseRef: baseRef ?? null,
        filesChanged,
      });
      const brief = docuviaFactory
        .resolve(TOKENS.DecisionBriefService)
        .buildBrief({
          ...(await collectBriefInput(workspaceRoot, git, store, comparison)),
          request,
        });

      await appendReviewLogLine(workspaceRoot, {
        event: REVIEW_EVENTS.SUMMARY,
        baseRef: baseRef ?? null,
        riskLevel: result.riskLevel,
        filesChanged: result.filesChanged.length,
        affectedNodes: result.affectedNodes.length,
        decisions: brief.decisions.length,
      });

      return {
        ...result,
        brief,
        ...(await missingDecision(git, workspaceRoot, store, comparison)),
      };
    } finally {
      await store.close();
    }
  }
}

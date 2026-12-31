import {
  BlastRadiusEdgeSources,
  DynamicEvidenceAvailabilityStates,
  LinkTypes,
  docuviaFactory,
  TOKENS,
  DocuviaError,
  ErrorCodes,
  UTF8_ENCODING,
  type BlastRadiusEntry,
  type CallResolutionSummary,
  type DynamicDependencyEvidence,
  type IGraphStore,
  type IImpactService,
  type ILogger,
  type RiskLevel,
  type TierBCoverageHint,
  CallCertainties,
} from "@workspace/contracts";
import { resolveTierBCoverageHint } from "@workspace/contracts";
import { IMPACT_EVENTS, IMPACT_MESSAGES } from "./impact-messages.js";
import { appendImpactLogLine } from "./impact-log-writer.js";
import {
  pickBackCompatCoverageNote,
  resolveImpactEpistemic,
  type TargetFileResolution,
} from "./resolve-impact-epistemic.js";
import { readCallResolution } from "../analyze/call-resolution-stats.js";
import type { ImpactGraphFreshness, ImpactResult } from "./impact-result.js";
import { resolveDbPath } from "../../utils/resolve-db-path.js";
import { ensureHydrated } from "../../utils/ensure-hydrated.js";
import {
  GraphFreshnessStates,
  resolveGraphFreshness,
} from "../../utils/resolve-graph-freshness.js";
import {
  listDirtyFiles,
  selectRelevantDirtyFiles,
} from "../../utils/resolve-dirty-worktree.js";
import { readUnprovenFiles } from "../../utils/read-unproven-files.js";
import { openWorktreeGraph } from "../../utils/open-worktree-graph.js";
import { listMissingSubmodules } from "../../utils/list-missing-submodules.js";
import * as path from "path";
import * as fs from "fs/promises";

/** Issue #508 Phase 2 (D1/D5): the additive `dynamicEvidenceUnavailable` field, or undefined
 *  when the evidence is available. An absent accessor (pre-#508 test doubles) means available. */
function resolveEvidenceUnavailable(
  impactService: IImpactService,
  store: IGraphStore,
): ImpactResult["dynamicEvidenceUnavailable"] {
  const availability = impactService.getDynamicEvidenceAvailability?.(store);
  return availability?.state === DynamicEvidenceAvailabilityStates.UNAVAILABLE
    ? { reason: availability.reason }
    : undefined;
}

function resolveCallSiteFallbackUnavailableReason(
  impactService: IImpactService,
  store: IGraphStore,
  target: string,
): string | undefined {
  return impactService.getCallSiteFallbackUnavailableReason?.(store, target);
}

/** Issue #508 Phase 3 (D8): the additive `graphFreshness` field, ready to spread -- only a stale
 *  graph is reported; `fresh` and fail-open `unknown` are omitted, matching #193's `status`. */
async function resolveStaleGraph(
  workspaceRoot: string,
  store: IGraphStore,
): Promise<{ graphFreshness?: ImpactGraphFreshness }> {
  const freshness = await resolveGraphFreshness(workspaceRoot, store);
  if (
    freshness.state !== GraphFreshnessStates.STALE ||
    !freshness.graphSourceSha ||
    !freshness.headSha
  ) {
    return {};
  }
  return {
    graphFreshness: {
      state: GraphFreshnessStates.STALE,
      graphSourceSha: freshness.graphSourceSha,
      headSha: freshness.headSha,
    },
  };
}

/** Finds the dependents, and the store to use for everything else said about the target. */
function lookUp(
  impactService: IImpactService,
  store: IGraphStore,
  target: string,
  options: ImpactOptions | undefined,
) {
  const callers =
    impactService.getCallersOfUndefinedName?.(store, target) ?? [];
  return callers.length > 0
    ? {
        store: withoutName(store, target),
        isUndefined: true,
        initialBlastRadius: callers,
      }
    : {
        store,
        isUndefined: false,
        initialBlastRadius: impactService.getBlastRadius(
          store,
          target,
          options,
        ),
      };
}

/** The same store, where a name that nothing defines is not matched to one that contains it. Notes
 *  about that other symbol would otherwise be added to the answer. */
function withoutName(store: IGraphStore, target: string): IGraphStore {
  const graph = Object.create(store.graph, {
    findNodeByName: {
      value: (name: string) =>
        name === target ? undefined : store.graph.findNodeByName(name),
    },
  }) as IGraphStore["graph"];
  return Object.create(store, { graph: { value: graph } }) as IGraphStore;
}

/** Says so when the answer is not about a symbol or file with exactly the requested name. */
function resolveTargetMatch(
  store: IGraphStore,
  target: string,
  isUndefined: boolean,
): Pick<ImpactResult, "targetUndefined" | "matchedName"> {
  if (isUndefined) return { targetUndefined: true };
  const name = store.graph.findNodeByName(target)?.name;
  return name === undefined || name === target ? {} : { matchedName: name };
}

/** Issue #626: the additive `missingSubmodules` field, ready to spread. */
async function resolveMissingSubmodules(
  workspaceRoot: string,
): Promise<Pick<ImpactResult, "missingSubmodules">> {
  const missingSubmodules = await listMissingSubmodules(workspaceRoot);
  return missingSubmodules.length > 0 ? { missingSubmodules } : {};
}

/** Issue #523: the additive `dirtyWorktree` field, ready to spread; a clean tree omits it. */
async function resolveDirtyWorktree(
  workspaceRoot: string,
  store: IGraphStore,
  target: string,
  options: { ignoreUncommitted?: boolean } | undefined,
  included: boolean,
): Promise<Pick<ImpactResult, "dirtyWorktree">> {
  if (options?.ignoreUncommitted) return {};
  const dirtyFiles = await listDirtyFiles(workspaceRoot);
  if (dirtyFiles.length === 0) return {};
  return {
    dirtyWorktree: {
      changedFiles: dirtyFiles.length,
      ...(included
        ? { relevantFiles: [], included }
        : {
            relevantFiles: selectRelevantDirtyFiles(store, target, dirtyFiles),
          }),
    },
  };
}

/**
 * Issue #508 Phase 2 (D7): confirmed entries that are real dependents. IMPT-001 keeps a symbol
 * target's own containing-file `contains` row in the reported radius (and in the risk-band count),
 * but that row is context, not evidence that anything depends on the symbol -- counting it made a
 * symbol with no real dependent read as an exact, non-empty answer (a verified zero-impact claim).
 * File targets never list themselves, so only symbol targets are adjusted.
 */
function countRealDependents(
  store: IGraphStore,
  target: string,
  confirmedEntries: readonly BlastRadiusEntry[],
): number {
  const node = store.graph.findNodeByName(target);
  const ownFile =
    node?.filePath !== undefined && node.name !== node.filePath
      ? node.filePath
      : undefined;
  return confirmedEntries.filter((entry) => entry.name !== ownFile).length;
}

interface ImpactOptions {
  explainResolution?: boolean;
  ignoreUncommitted?: boolean;
}

/**
 * The `impact` workflow — 1-hop blast-radius lookup by target name (exact-then-LIKE), via the
 * Domain Core's `IImpactService` (mirrors old Docuvia's `QueryService.getImpact`, minus the
 * dead-code Postgres `ImpactAnalysisService`, which old Docuvia never wired to this command
 * either).
 */
export class ImpactWorkflow {
  constructor(
    private readonly workspaceRoot: string,
    private readonly logger: ILogger,
  ) {}

  public async execute(
    target: string,
    options?: ImpactOptions,
  ): Promise<ImpactResult | null> {
    const { workspaceRoot, logger } = this;

    logger.info(IMPACT_MESSAGES.RESOLVING);
    await appendImpactLogLine(workspaceRoot, {
      event: IMPACT_EVENTS.START,
      target,
    });

    await ensureHydrated(workspaceRoot, logger);

    const { store: worktreeStore } = options?.ignoreUncommitted
      ? {}
      : await openWorktreeGraph(workspaceRoot, target, logger);
    if (worktreeStore) {
      const result = await this.answer(worktreeStore, target, options, true);
      if (result) return result;
    }

    const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
    let store;
    try {
      store = await openStore({
        dbPath: resolveDbPath(workspaceRoot),
        readonly: true,
      });
    } catch (err) {
      if (err instanceof DocuviaError && err.code === ErrorCodes.DB_NOT_FOUND) {
        await appendImpactLogLine(workspaceRoot, {
          event: IMPACT_EVENTS.ERROR,
          target,
          message: IMPACT_MESSAGES.DB_NOT_FOUND,
        });
        throw new DocuviaError(
          ErrorCodes.DB_NOT_FOUND,
          IMPACT_MESSAGES.DB_NOT_FOUND,
          err,
        );
      }
      throw err;
    }
    return this.answer(store, target, options, false);
  }

  /** Answers from one graph and closes it. */
  private async answer(
    graphStore: IGraphStore,
    target: string,
    options: ImpactOptions | undefined,
    includesWorktree: boolean,
  ): Promise<ImpactResult | null> {
    const { workspaceRoot, logger } = this;
    try {
      const impactService = docuviaFactory.resolve(TOKENS.ImpactService, {
        logger,
      });
      const { store, isUndefined, initialBlastRadius } = lookUp(
        impactService,
        graphStore,
        target,
        options,
      );

      if (!initialBlastRadius) {
        await appendImpactLogLine(workspaceRoot, {
          event: IMPACT_EVENTS.SUMMARY,
          target,
          found: false,
          blastRadiusCount: 0,
          riskLevel: null,
        });
        // Read from the graph that gave this answer; a later look could find it updated meanwhile.
        const { graphFreshness } = await resolveStaleGraph(
          workspaceRoot,
          store,
        );
        if (graphFreshness) logger.warn(IMPACT_MESSAGES.NOT_FOUND_GRAPH_STALE);
        return null;
      }

      const blastRadius = attachCallResolutionCertainty(
        store,
        impactService,
        target,
        initialBlastRadius,
        options,
      );

      const dynamicEvidence =
        impactService.getDynamicEvidence?.(store, target) ?? [];
      const dynamicEvidenceUnavailable = resolveEvidenceUnavailable(
        impactService,
        store,
      );
      const callSiteFallbackUnavailableReason =
        resolveCallSiteFallbackUnavailableReason(impactService, store, target);
      // #508 D8: resolved once -- it feeds both the epistemic ladder and the result field.
      const freshnessField = await resolveStaleGraph(workspaceRoot, store);
      const submodulesField = await resolveMissingSubmodules(workspaceRoot);
      const dirtyField = await resolveDirtyWorktree(
        workspaceRoot,
        store,
        target,
        options,
        includesWorktree,
      );
      // Issue #393: candidate entries are intentionally visible in the blast-radius table but do
      // not count as confirmed dependents for risk scoring. If candidates are the only evidence,
      // the epistemic layer below returns UNKNOWN rather than manufacturing MEDIUM risk from a
      // dependency that may not occur at runtime.
      // Issue #592: a same-named call site (`lsp-fallback`) is a guess too, so any entry with an
      // `edgeSource` is unconfirmed.
      const confirmedEntries = blastRadius.filter(
        (entry) => entry.edgeSource === undefined,
      );
      const confirmedBlastRadiusCount = confirmedEntries.length;
      const riskLevel = impactService.computeRiskLevel(
        store,
        confirmedBlastRadiusCount,
      );
      await appendImpactLogLine(workspaceRoot, {
        event: IMPACT_EVENTS.SUMMARY,
        target,
        found: true,
        blastRadiusCount: blastRadius.length,
        riskLevel,
      });

      return {
        blastRadius,
        ...resolveTargetMatch(store, target, isUndefined),
        ...resolveCallResolutionBreakdownField(blastRadius),
        ...freshnessField,
        ...dirtyField,
        ...submodulesField,
        ...(dynamicEvidence.length > 0 ? { dynamicEvidence } : {}),
        ...(dynamicEvidenceUnavailable ? { dynamicEvidenceUnavailable } : {}),
        ...(await this.resolveEpistemicFields(
          store,
          target,
          confirmedBlastRadiusCount,
          blastRadius.length - confirmedBlastRadiusCount,
          countRealDependents(store, target, confirmedEntries),
          riskLevel,
          dynamicEvidence,
          dynamicEvidenceUnavailable?.reason,
          callSiteFallbackUnavailableReason,
          freshnessField.graphFreshness,
          dirtyField.dirtyWorktree,
          submodulesField.missingSubmodules,
        )),
      };
    } finally {
      await graphStore.close();
    }
  }

  /** Issue #192/#136/#393: resolves every confidence-adjacent field of the result -- the
   *  epistemic verdict, back-compat coverage note, Tier B coverage, dynamic evidence, and (#508
   *  D8) graph freshness. */
  private async resolveEpistemicFields(
    store: IGraphStore,
    target: string,
    confirmedBlastRadiusCount: number,
    unconfirmedCount: number,
    realDependentCount: number,
    computedRiskLevel: RiskLevel,
    dynamicEvidence: DynamicDependencyEvidence[],
    dynamicEvidenceUnavailableReason: string | undefined,
    callSiteFallbackUnavailableReason: string | undefined,
    graphFreshness: ImpactGraphFreshness | undefined,
    dirtyWorktree: ImpactResult["dirtyWorktree"],
    missingSubmodules: readonly string[] | undefined,
  ): Promise<
    Omit<
      ImpactResult,
      "blastRadius" | "dynamicEvidence" | "dynamicEvidenceUnavailable"
    >
  > {
    const { tierBCoverage, registryMediated, targetFileResolution } =
      await this.resolveTargetContext(store, target, confirmedBlastRadiusCount);

    // Issue #192: raw workspace Tier B counts feed the epistemic verdict directly (unlike
    // `tierBCoverage`, which only fires on empty results) so a non-empty-but-partial graph is
    // flagged too -- a partially-populated graph must never read as a complete answer.
    const coverage = store.files.getTierBCoverage();

    // #508 D7: "is the confirmed set empty?" ignores the symbol's own containing-file row; the
    // risk band itself (`computedRiskLevel`) stays on IMPT-001's count.
    const epistemicResult = resolveImpactEpistemic({
      blastRadiusCount: realDependentCount,
      unconfirmedCount,
      computedRiskLevel,
      workspaceFilesProcessed: coverage?.processedFiles,
      workspaceFilesTotal: coverage?.totalFiles,
      registryMediated,
      targetFileResolution,
      dynamicEvidence,
      dynamicEvidenceUnavailableReason,
      callSiteFallbackUnavailableReason,
      graphStale: graphFreshness,
      dirtyWorktree,
      missingSubmodules,
      unprovenFiles: readUnprovenFiles(store).length,
    });

    // Issue #192: partialCoverage flag -- true when Tier B coverage is incomplete. This remains
    // distinct from #393 dynamic evidence: one is ingestion completeness, the other is a modeled
    // runtime-analysis boundary.
    const hasPartialCoverage =
      coverage != null &&
      coverage.totalFiles > 0 &&
      coverage.processedFiles < coverage.totalFiles;

    const coverageNote = pickBackCompatCoverageNote(
      registryMediated,
      epistemicResult.riskNote,
    );

    return {
      riskLevel: epistemicResult.riskLevel,
      ...(epistemicResult.epistemic
        ? { epistemic: epistemicResult.epistemic }
        : {}),
      ...(epistemicResult.riskNote
        ? {
            riskNote: epistemicResult.riskNote,
            lowerBoundReasons: epistemicResult.lowerBoundReasons,
          }
        : {}),
      ...(coverageNote ? { coverageNote } : {}),
      ...(tierBCoverage ? { tierBCoverage } : {}),
      ...(hasPartialCoverage ? { partialCoverage: true } : {}),
    };
  }

  /** Resolves the target's node metadata: the Tier B hint (empty-result-only gating lives in
   *  `resolveTierBCoverageHint`), the issue #136 registry-mediated signal, and issue #221 P2''s
   *  own-file call-resolution counters. */
  private async resolveTargetContext(
    store: IGraphStore,
    target: string,
    confirmedBlastRadiusCount: number,
  ): Promise<{
    tierBCoverage?: TierBCoverageHint;
    registryMediated: boolean;
    targetFileResolution?: TargetFileResolution;
  }> {
    const node = store.graph.findNodeByName(target);
    const tierBCoverage = docuviaFactory
      .resolve(TOKENS.TierBCoverageHintProvider)
      .resolve(store, node?.filePath, confirmedBlastRadiusCount === 0, false);

    // Issue #136: a factory/registry-mediated dependency is invisible to the static edge graph.
    const registryMediated =
      confirmedBlastRadiusCount === 0 &&
      !!node?.filePath &&
      (await this.fileUsesFactoryRegistry(node.filePath));

    let targetFileResolution: TargetFileResolution | undefined;
    if (node?.filePath) {
      const stats = readCallResolution(store)[node.filePath];
      if (stats) {
        targetFileResolution = {
          resolved: stats.resolved,
          applicable: stats.total - stats.selfDiscarded,
        };
      }
    }

    return { tierBCoverage, registryMediated, targetFileResolution };
  }

  /** Issue #136: `true` when `filePath` contains the docuviaFactory registry pattern. */
  private async fileUsesFactoryRegistry(filePath: string): Promise<boolean> {
    let content: string;
    try {
      content = await fs.readFile(
        path.join(this.workspaceRoot, filePath),
        UTF8_ENCODING,
      );
    } catch {
      return false;
    }
    return /docuviaFactory|TOKENS\./.test(content);
  }
}

function attachCallResolutionCertainty(
  store: IGraphStore,
  impactService: IImpactService,
  target: string,
  entries: BlastRadiusEntry[],
  options?: { explainResolution?: boolean },
): BlastRadiusEntry[] {
  const targetNode = store.graph.findNodeByName(target);
  if (!targetNode) return entries;
  const isFileTarget =
    targetNode.filePath !== undefined &&
    targetNode.name === targetNode.filePath;
  const targetIds = getCallTargetIds(store, targetNode.id, isFileTarget);
  const result = [...entries];
  for (const targetId of targetIds) {
    attachCallCertaintyForTarget(
      result,
      store,
      impactService,
      targetId,
      isFileTarget,
      options,
    );
  }
  return result;
}

function getCallTargetIds(
  store: IGraphStore,
  targetNodeId: number,
  isFileTarget: boolean,
): number[] {
  if (!isFileTarget) return [targetNodeId];
  const containingSymbols = (
    store.graph.getOutgoingRelations(targetNodeId) ?? []
  )
    .filter((relation) => relation.linkType === LinkTypes.CONTAINS)
    .map((relation) => relation.id);
  return [targetNodeId, ...containingSymbols];
}

function attachCallCertaintyForTarget(
  entries: BlastRadiusEntry[],
  store: IGraphStore,
  impactService: IImpactService,
  targetId: number,
  isFileTarget: boolean,
  options?: { explainResolution?: boolean },
): void {
  const targetNodeKey = store.graph.getNodeKeyById?.(targetId);
  for (const relation of store.graph.getIncomingRelations(targetId) ?? []) {
    if (relation.linkType !== LinkTypes.CALLS) continue;
    const dependent = getCallDependent(store, relation, isFileTarget);
    const entryIndex = entries.findIndex(
      (entry) => entry.name === dependent.name && entry.type === dependent.type,
    );
    if (entryIndex < 0) continue;
    const callResolutions = getCallEdgeSummaries(
      store,
      impactService,
      relation.id,
      targetNodeKey,
      options,
    );
    entries[entryIndex] = mergeCallEdgeSummaries(
      entries[entryIndex]!,
      callResolutions,
    );
  }
}

function getCallDependent(
  store: IGraphStore,
  relation: NonNullable<
    ReturnType<IGraphStore["graph"]["getIncomingRelations"]>
  >[number],
  isFileTarget: boolean,
) {
  if (!isFileTarget) return relation;
  return (
    store.graph
      .getIncomingRelations(relation.id)
      ?.find((edge) => edge.linkType === LinkTypes.CONTAINS) ?? relation
  );
}

function getCallEdgeSummaries(
  store: IGraphStore,
  impactService: IImpactService,
  callerId: number,
  targetNodeKey: string | undefined,
  options?: { explainResolution?: boolean },
): CallResolutionSummary[] {
  return (
    impactService.getCallResolutionForEdge?.(
      store,
      store.graph.getNodeKeyById?.(callerId),
      targetNodeKey,
      options,
    ) ?? [unknownImpactCallResolution()]
  );
}

function mergeCallEdgeSummaries(
  entry: BlastRadiusEntry,
  callResolutions: CallResolutionSummary[],
): BlastRadiusEntry {
  const existingResolutions = entry.callResolutions ?? [];
  const knownKeys = new Set(
    existingResolutions.map((resolution) => resolution.callSiteKey),
  );
  const newResolutions = callResolutions.filter((resolution) => {
    if (knownKeys.has(resolution.callSiteKey)) return false;
    knownKeys.add(resolution.callSiteKey);
    return true;
  });
  const mergedResolutions = [...existingResolutions, ...newResolutions];
  return {
    ...entry,
    callResolutions: mergedResolutions,
  };
}

function resolveCallResolutionBreakdownField(
  entries: BlastRadiusEntry[],
): Pick<ImpactResult, "callResolutionBreakdown"> | Record<string, never> {
  const callResolutionBreakdown = resolveCallResolutionBreakdown(entries);
  if (!callResolutionBreakdown) return {};
  return { callResolutionBreakdown };
}

function unknownImpactCallResolution() {
  return {
    callSiteKey: null,
    certainty: CallCertainties.FOUND,
    selectedTargetNodeKey: null,
    isStale: false,
    alternatives: [],
    candidates: [],
  };
}

const BREAKDOWN_KEYS = {
  [CallCertainties.VERIFIED]: "verified",
  [CallCertainties.FOUND]: "foundInCode",
  [CallCertainties.POSSIBLE]: "possible",
} as const;

function resolveCallResolutionBreakdown(
  entries: BlastRadiusEntry[],
): ImpactResult["callResolutionBreakdown"] {
  const breakdown = { verified: 0, foundInCode: 0, possible: 0 };
  let foundCallContribution = false;
  for (const entry of entries) {
    if (entry.edgeSource === BlastRadiusEdgeSources.DYNAMIC_CANDIDATE) {
      continue;
    }
    if (entry.callResolutions && entry.callResolutions.length > 0) {
      foundCallContribution = true;
      for (const resolution of entry.callResolutions) {
        breakdown[BREAKDOWN_KEYS[resolution.certainty]]++;
      }
      continue;
    }
    if (entry.edgeSource === BlastRadiusEdgeSources.LSP_FALLBACK) {
      foundCallContribution = true;
      breakdown.possible++;
    }
  }
  return foundCallContribution ? breakdown : undefined;
}

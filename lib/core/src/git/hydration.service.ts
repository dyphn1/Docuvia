import path from "node:path";
import { readSnapshotHeader, warnIfNewerSnapshot } from "./snapshot-version.js";
import type {
  HydrationResult,
  IGitProvider,
  IGraphStore,
  IHydrationService,
  ILogger,
  SnapshotMetadata,
  SnapshotCallSiteRow,
  SnapshotCallResolutionRow,
} from "@workspace/contracts";
import { forgetCBindings } from "../graph/c-header-calls.js";
import { forgetProofInventory } from "../graph/persist-ast-graph.js";
import { createNoopLogger } from "@workspace/contracts";
import {
  DYNAMIC_DEPENDENCY_EVIDENCE_META_KEY_PREFIX,
  GitConstants,
  KNOWLEDGE_SNAPSHOT_FORMAT_VERSION,
  parseSourceTrailer,
  DocuviaError,
  ErrorCodes,
  SNAPSHOT_CALL_SITES_AVAILABILITY_META_KEY_PREFIX,
  SNAPSHOT_CALL_SITES_JSONL_FILE_NAME,
  SNAPSHOT_CALL_SITES_VERSION,
  SNAPSHOT_CALL_RESOLUTIONS_AVAILABILITY_META_KEY_PREFIX,
  SNAPSHOT_CALL_RESOLUTIONS_JSONL_FILE_NAME,
  SNAPSHOT_CALL_RESOLUTIONS_VERSION,
  CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX,
  CallsProjectionCallerPolicies,
  isCallsProjectionCallerPolicy,
  SNAPSHOT_CALLS_PROJECTION_CALLER_POLICY_VERSION,
  SNAPSHOT_DYNAMIC_EVIDENCE_VERSION,
  SnapshotCallSiteAvailabilityStates,
  SnapshotCallResolutionAvailabilityStates,
  CallSiteResolutionClasses,
  CallSiteVerificationStatuses,
} from "@workspace/contracts";
import {
  GitMessages,
  isDecisionsCommit,
  isLocalWinner,
  isKnowledgeMerge,
} from "./git-constants.js";
import {
  importL3CardsFromKnowledgeBranch,
  importNewDecisions,
  readNewDecisions,
} from "./l3-import.service.js";
import { readDynamicDependencyEvidenceState } from "../impact/dynamic-dependency-evidence.js";

/** Bounds the source-HEAD ancestry walk during nearest-ancestor resolution. */
const SOURCE_ANCESTRY_WALK_LIMIT = 2000;
/** Below this many current nodes, the shrink guard never triggers -- a tiny/test-scale graph
 *  swinging in size between hydrations is normal and low-stakes. Unvalidated; tune if real
 *  usage shows it's off (matches this file's own DEFAULT_TIER_B_COMMIT_CAP_BYTES precedent for
 *  an honestly-unvalidated heuristic constant). */
const MIN_NODES_FOR_SHRINK_GUARD = 50;
/** Refuses an automatic (non-force) hydrate that would drop total node count below this
 *  fraction of what's already in local.db. Unvalidated; a >90% reduction (this session's
 *  reported case) is nowhere near this threshold either way. */
const SHRINK_GUARD_MAX_RATIO = 0.5;

interface RenderedNode {
  id: string;
  type: "file" | "symbol";
  name: string;
  filePath?: string;
}

interface RenderedEdge {
  source: string;
  target: string;
  type: string;
}

interface ParsedSnapshotMetadata {
  project?: SnapshotMetadata["project"];
  files: SnapshotMetadata["files"];
  lastIngestedSourceSha?: string;
  snapshotVersion?: unknown;
  capabilities?: unknown;
  counts?: unknown;
}

/** Line by line: splitting the text first keeps every line in memory a second time. */
function* jsonLines(raw: string): Generator<unknown> {
  for (let at = 0; at < raw.length;) {
    const newline = raw.indexOf("\n", at);
    const end = newline === -1 ? raw.length : newline;
    const line = raw.slice(at, end).trim();
    if (line) yield JSON.parse(line) as unknown;
    at = end + 1;
  }
}

function parseNodesJsonl(
  raw: string | undefined,
): Array<{ nodeKey: string; name: string; filePath?: string }> {
  if (!raw) return [];
  const nodes = [];
  for (const line of jsonLines(raw)) {
    const node = line as RenderedNode;
    nodes.push({ nodeKey: node.id, name: node.name, filePath: node.filePath });
  }
  return nodes;
}

function parseEdgesJsonl(
  raw: string | undefined,
): Array<{ source: string; target: string; type: string }> {
  if (!raw) return [];
  return [...jsonLines(raw)] as RenderedEdge[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function isNonEmptyString(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !value.includes("\0")
  );
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isSnapshotCallSiteRow(value: unknown): value is SnapshotCallSiteRow {
  if (!isRecord(value)) return false;
  return (
    isNonEmptyString(value.filePath) &&
    isNonEmptyString(value.targetFunction) &&
    isNonNegativeSafeInteger(value.startLine) &&
    isNonNegativeSafeInteger(value.startColumn) &&
    isNullableString(value.calleeName) &&
    isNullableString(value.receiverText) &&
    isNullableString(value.calleeKind)
  );
}

function parseCallSitesJsonl(
  raw: string | undefined,
): SnapshotCallSiteRow[] | undefined {
  if (raw === undefined) return undefined;
  if (raw.trim() === "") return [];

  let rows: unknown[];
  try {
    rows = [...jsonLines(raw)];
  } catch {
    return undefined;
  }
  return rows.every(isSnapshotCallSiteRow)
    ? (rows as SnapshotCallSiteRow[])
    : undefined;
}

function isValidResolutionCandidate(candidate: unknown): boolean {
  if (!isRecord(candidate)) return false;
  return (
    isNonEmptyString(candidate.targetNodeKey) &&
    isNonNegativeSafeInteger(candidate.ordinal) &&
    typeof candidate.evidenceJson === "string" &&
    isValidJson(candidate.evidenceJson)
  );
}

function hasValidResolutionCandidates(value: Record<string, unknown>): boolean {
  if (!Array.isArray(value.candidates)) return false;
  if (!value.candidates.every(isValidResolutionCandidate)) return false;
  const candidates = value.candidates as Record<string, unknown>[];
  return (
    new Set(candidates.map((candidate) => candidate.ordinal)).size ===
      candidates.length &&
    new Set(candidates.map((candidate) => candidate.targetNodeKey)).size ===
      candidates.length
  );
}

function isValidResolutionDependency(dependency: unknown): boolean {
  return (
    isRecord(dependency) &&
    isWorkspaceRelativePath(dependency.filePath) &&
    isNullableHash(dependency.contentHash)
  );
}

function hasValidResolutionDependencies(
  value: Record<string, unknown>,
): boolean {
  if (!Array.isArray(value.dependencies)) return false;
  if (!value.dependencies.every(isValidResolutionDependency)) return false;
  const dependencies = value.dependencies as Record<string, unknown>[];
  return (
    new Set(dependencies.map((dependency) => dependency.filePath)).size ===
    dependencies.length
  );
}

function isValidResolutionVerification(
  value: Record<string, unknown>,
): boolean {
  const statuses = Object.values(CallSiteVerificationStatuses) as string[];
  if (
    typeof value.verificationStatus !== "string" ||
    !statuses.includes(value.verificationStatus)
  ) {
    return false;
  }
  if (
    value.verificationStatus === CallSiteVerificationStatuses.CORRECTED &&
    (value.resolutionClass !== CallSiteResolutionClasses.PROVEN ||
      value.selectedTargetNodeKey !== value.verifiedTargetNodeKey)
  )
    return false;
  return value.verificationStatus === CallSiteVerificationStatuses.UNVERIFIED
    ? value.verifiedTargetNodeKey === null
    : isNonEmptyString(value.verifiedTargetNodeKey);
}

function isValidResolutionSelection(value: Record<string, unknown>): boolean {
  const classes = Object.values(CallSiteResolutionClasses) as string[];
  if (
    typeof value.resolutionClass !== "string" ||
    !classes.includes(value.resolutionClass)
  ) {
    return false;
  }
  const hasSelectedTarget = isNonEmptyString(value.selectedTargetNodeKey);
  if (
    value.resolutionClass === CallSiteResolutionClasses.PROVEN ||
    value.resolutionClass === CallSiteResolutionClasses.LIKELY
  ) {
    return hasSelectedTarget;
  }
  return (
    !hasSelectedTarget ||
    (value.verificationStatus === CallSiteVerificationStatuses.VERIFIED &&
      value.selectedTargetNodeKey === value.verifiedTargetNodeKey)
  );
}

function isValidResolutionConfidence(value: Record<string, unknown>): boolean {
  if (value.resolutionClass !== CallSiteResolutionClasses.LIKELY) {
    return value.confidence === null;
  }
  return (
    typeof value.confidence === "number" &&
    Number.isFinite(value.confidence) &&
    value.confidence >= 0 &&
    value.confidence <= 1
  );
}

function isValidPortableCallSiteKey(value: Record<string, unknown>): boolean {
  return (
    typeof value.callSiteKey === "string" &&
    /^call-site:v1:[a-f0-9]{64}$/.test(value.callSiteKey) &&
    value.identityVersion === 1
  );
}

function isValidResolutionSourceLocation(
  value: Record<string, unknown>,
): boolean {
  return (
    isWorkspaceRelativePath(value.filePath) &&
    isHash(value.sourceContentHash) &&
    isNonNegativeSafeInteger(value.startLine) &&
    isNonNegativeSafeInteger(value.startColumn) &&
    isNonEmptyString(value.calleeKind) &&
    isNonEmptyString(value.calleeName) &&
    isNonEmptyString(value.callerNodeKey) &&
    (value.projectionCallerNodeKey === null ||
      isNonEmptyString(value.projectionCallerNodeKey))
  );
}

function isValidResolutionIdentity(value: Record<string, unknown>): boolean {
  return (
    isValidPortableCallSiteKey(value) && isValidResolutionSourceLocation(value)
  );
}

function isValidResolutionEvidence(value: Record<string, unknown>): boolean {
  return (
    isNonEmptyString(value.resolver) &&
    isNonEmptyString(value.ruleSignature) &&
    isHash(value.dependencyFingerprint) &&
    hasValidResolutionDependencies(value) &&
    hasValidResolutionCandidates(value)
  );
}

function isSnapshotCallResolutionRow(
  value: unknown,
): value is SnapshotCallResolutionRow {
  if (!isRecord(value)) return false;
  return (
    isValidSnapshotResolutionOutput(value) && isValidResolutionEvidence(value)
  );
}

function isValidSnapshotResolutionOutput(
  value: Record<string, unknown>,
): boolean {
  return (
    isValidResolutionIdentity(value) &&
    isValidResolutionSelection(value) &&
    isValidResolutionConfidence(value) &&
    isValidResolutionVerification(value) &&
    (value.selectedTargetNodeKey === null ||
      isNonEmptyString(value.selectedTargetNodeKey)) &&
    (value.verifiedTargetNodeKey === null ||
      isNonEmptyString(value.verifiedTargetNodeKey)) &&
    typeof value.isStale === "boolean"
  );
}

function isWorkspaceRelativePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !value.startsWith("/") &&
    !value.endsWith("/") &&
    !value.includes("\\") &&
    !value.includes("\0") &&
    !/^[a-zA-Z]:/.test(value) &&
    value
      .split("/")
      .every(
        (segment) => segment.length > 0 && segment !== "." && segment !== "..",
      )
  );
}

function isHash(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function isNullableHash(value: unknown): value is string | null {
  return value === null || isHash(value);
}

function isValidJson(value: string): boolean {
  try {
    JSON.parse(value) as unknown;
    return true;
  } catch {
    return false;
  }
}

const LEGACY_CALL_RESOLUTIONS_VERSION = 1;

function parseCallResolutionsJsonl(
  raw: string | undefined,
  version: unknown,
): SnapshotCallResolutionRow[] | undefined {
  if (raw === undefined) return undefined;
  if (raw.trim() === "") return [];
  let rows: unknown[];
  try {
    rows = [...jsonLines(raw)];
  } catch {
    return undefined;
  }
  if (!rows.every(isSnapshotCallResolutionRow)) return undefined;
  const typedRows = (rows as SnapshotCallResolutionRow[]).map((row) =>
    version === LEGACY_CALL_RESOLUTIONS_VERSION &&
    row.verificationStatus === CallSiteVerificationStatuses.CONTRADICTED &&
    row.resolutionClass === CallSiteResolutionClasses.PROVEN &&
    row.selectedTargetNodeKey === row.verifiedTargetNodeKey
      ? { ...row, verificationStatus: CallSiteVerificationStatuses.CORRECTED }
      : row,
  );
  return new Set(typedRows.map((row) => row.callSiteKey)).size ===
    typedRows.length
    ? typedRows
    : undefined;
}

function parseSnapshotMetadata(
  raw: string | undefined,
): ParsedSnapshotMetadata | undefined {
  const parsed = readSnapshotHeader(raw);
  if (parsed === undefined) return undefined;
  if (!isRecord(parsed)) return { files: [] };

  const projectValue = parsed.project;
  const project =
    isRecord(projectValue) &&
    typeof projectValue.name === "string" &&
    typeof projectValue.repoUrl === "string"
      ? { name: projectValue.name, repoUrl: projectValue.repoUrl }
      : undefined;

  const files = Array.isArray(parsed.files)
    ? parsed.files.flatMap((value) => {
        if (!isRecord(value) || typeof value.filePath !== "string") return [];
        return [
          {
            filePath: value.filePath,
            contentHash: nullableString(value.contentHash),
            lastTierBProcessedAt: nullableString(value.lastTierBProcessedAt),
            lastTierBCommitSha: nullableString(value.lastTierBCommitSha),
          },
        ];
      })
    : [];

  return {
    project,
    files,
    lastIngestedSourceSha:
      typeof parsed.lastIngestedSourceSha === "string"
        ? parsed.lastIngestedSourceSha
        : undefined,
    snapshotVersion: parsed.snapshotVersion,
    capabilities: parsed.capabilities,
    counts: parsed.counts,
  };
}

/** A file that is missing or could not be read looks like an empty one (#757). Snapshots from before
 *  1.39.10 do not say how much they hold. */
function assertComplete(
  metadata: ParsedSnapshotMetadata | undefined,
  found: { nodes: number; edges: number },
): void {
  const { counts } = metadata ?? {};
  if (!isRecord(counts)) return;
  for (const kind of ["nodes", "edges"] as const) {
    if (typeof counts[kind] === "number" && counts[kind] !== found[kind]) {
      throw new DocuviaError(
        ErrorCodes.GIT_COMMAND_FAILED,
        GitMessages.snapshotIncomplete(kind, counts[kind], found[kind]),
      );
    }
  }
}

function getSnapshotDynamicEvidence(
  metadata: ParsedSnapshotMetadata | undefined,
): unknown | undefined {
  if (metadata?.snapshotVersion !== KNOWLEDGE_SNAPSHOT_FORMAT_VERSION) {
    return undefined;
  }
  if (!isRecord(metadata.capabilities)) return undefined;
  return metadata.capabilities.dynamicDependencyEvidence;
}

function isVersionedDynamicEvidence(
  value: unknown,
): value is { version: number; payload: string } {
  return (
    isRecord(value) &&
    value.version === SNAPSHOT_DYNAMIC_EVIDENCE_VERSION &&
    typeof value.payload === "string"
  );
}

function isSnapshotCallSitesPayloadAvailable(
  metadata: ParsedSnapshotMetadata | undefined,
  callSites: SnapshotCallSiteRow[] | undefined,
): boolean {
  if (metadata?.snapshotVersion !== KNOWLEDGE_SNAPSHOT_FORMAT_VERSION) {
    return false;
  }
  if (!isRecord(metadata.capabilities)) return false;
  const callSitesCapability = metadata.capabilities.callSites;
  return (
    isRecord(callSitesCapability) &&
    callSitesCapability.version === SNAPSHOT_CALL_SITES_VERSION &&
    callSites !== undefined
  );
}

function isSnapshotCallResolutionsPayloadAvailable(
  metadata: ParsedSnapshotMetadata | undefined,
  callSitesAvailable: boolean,
  callResolutions: SnapshotCallResolutionRow[] | undefined,
): boolean {
  if (!callSitesAvailable || callResolutions === undefined) return false;
  if (metadata?.snapshotVersion !== KNOWLEDGE_SNAPSHOT_FORMAT_VERSION) {
    return false;
  }
  const version = callResolutionsVersion(metadata);
  return (
    version === LEGACY_CALL_RESOLUTIONS_VERSION ||
    version === SNAPSHOT_CALL_RESOLUTIONS_VERSION
  );
}

function callResolutionsVersion(
  metadata: ParsedSnapshotMetadata | undefined,
): unknown {
  const capabilities = metadata?.capabilities;
  if (!isRecord(capabilities) || !isRecord(capabilities.callResolutions))
    return undefined;
  return capabilities.callResolutions.version;
}

type KnowledgeCommit = Awaited<
  ReturnType<IGitProvider["getCommitLog"]>
>[number];

/** Finds the snapshot whose graph a commit has: decisions are made on one, a merge takes the graph
 *  of one side. */
function snapshotsBelow(
  log: readonly KnowledgeCommit[],
): (sha: string) => KnowledgeCommit | undefined {
  const commits = new Map(log.map((commit) => [commit.sha, commit]));
  const found = new Map<string, KnowledgeCommit | undefined>();
  return (sha) => {
    const passed: string[] = [];
    let at = commits.get(sha);
    while (at && !found.has(at.sha)) {
      const below = graphParent(at);
      if (below === at.sha) found.set(at.sha, at);
      else {
        passed.push(at.sha);
        at = below === undefined ? undefined : commits.get(below);
      }
    }
    const snapshot = at && found.get(at.sha);
    for (const one of passed) found.set(one, snapshot);
    return snapshot;
  };
}

/** The commit itself when it is a snapshot. */
function graphParent({
  sha,
  message,
  parents = [],
}: KnowledgeCommit): string | undefined {
  if (isKnowledgeMerge(message)) return parents[isLocalWinner(message) ? 0 : 1];
  return isDecisionsCommit(message) ? parents[0] : sha;
}

interface ParsedSnapshot {
  sourceSha: string | undefined;
  nodes: ReturnType<typeof parseNodesJsonl>;
  edges: ReturnType<typeof parseEdgesJsonl>;
  metadata: ParsedSnapshotMetadata | undefined;
  callSites: SnapshotCallSiteRow[] | undefined;
  callResolutions: SnapshotCallResolutionRow[] | undefined;
}

function refused(
  refusalReason: HydrationResult["refusalReason"],
): HydrationResult {
  return {
    hydrated: false,
    refused: true,
    refusalReason,
    nodesLoaded: 0,
    edgesLoaded: 0,
    edgesDropped: 0,
  };
}

/**
 * Git-to-SQLite hydration (STOR-002), built entirely on `IGitProvider`'s raw primitives — the
 * reverse direction of `KnowledgeGitService`'s SQLite-to-Git snapshot write path.
 */
export class HydrationService implements IHydrationService {
  constructor(
    private readonly git: IGitProvider,
    private readonly logger: ILogger = createNoopLogger(),
  ) {}

  /**
   * "Given current source HEAD, which knowledge commit describes it (or its nearest analyzed
   * ancestor)?" (STOR-002's Source-Commit Lookup). One pass over the knowledge branch's own log
   * builds `sourceSha -> knowledgeSha` from `Docuvia-Source` trailers (newest entry per source sha
   * wins — covers rollback re-analysis); one pass over source HEAD's ancestry finds the first
   * match. Falls back to the branch tip when nothing is stamped (e.g. all-legacy history) or
   * nothing in `HEAD`'s ancestry was ever analyzed.
   */
  public async resolveHydrationCommit(
    cwd: string,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
  ): Promise<string | undefined> {
    const tip = await this.knowledgeTip(cwd, branchName);
    if (!tip) return undefined;

    const log = await this.git.getCommitLog(
      cwd,
      branchName,
      GitConstants.KNOWLEDGE_LOG_SCAN_LIMIT,
    );
    const sourceToKnowledge = new Map<string, string>();
    for (const entry of log) {
      const sourceSha = parseSourceTrailer(entry.message);
      if (sourceSha && !sourceToKnowledge.has(sourceSha)) {
        sourceToKnowledge.set(sourceSha, entry.sha);
      }
    }
    const newest = newestSnapshotSha(log) ?? tip;
    if (sourceToKnowledge.size === 0) return newest;

    const ancestry = await this.git.getCommitAncestry(
      cwd,
      GitConstants.HEAD_REF,
      SOURCE_ANCESTRY_WALK_LIMIT,
    );
    for (const sourceSha of ancestry) {
      const match = sourceToKnowledge.get(sourceSha);
      if (match) return match;
    }
    return newest;
  }

  /** `git clone` brings the branch, but only as the one of the remote (#793). */
  private async knowledgeTip(
    cwd: string,
    branchName: string,
  ): Promise<string | undefined> {
    const tip = await this.git.getBranchTipSha(cwd, branchName);
    if (tip) return tip;
    const sha = await this.git.getRefSha(
      cwd,
      `${GitConstants.REMOTE_REF_PREFIX}${GitConstants.DEFAULT_REMOTE_NAME}/${branchName}`,
    );
    if (sha) await this.git.updateBranchRef(cwd, branchName, sha);
    return sha;
  }

  /**
   * The newest commit with decisions for the source commit of the snapshot, or the snapshot. Only
   * the parents tell whose decisions they are: the order of the log mixes clones that have met.
   */
  private async withSavedDecisions(
    cwd: string,
    branchName: string,
    knowledgeSha: string,
  ): Promise<string> {
    const log = await this.git.getCommitLog(
      cwd,
      branchName,
      GitConstants.KNOWLEDGE_LOG_SCAN_LIMIT,
    );
    const snapshotOf = snapshotsBelow(log);
    const wanted = log.find(({ sha }) => sha === knowledgeSha);
    const source = wanted && parseSourceTrailer(wanted.message);
    const newest = log.find(({ sha }) => {
      const snapshot = snapshotOf(sha);
      return (
        snapshot !== undefined &&
        (snapshot.sha === knowledgeSha ||
          // One source commit can have several snapshots, for example one of each clone.
          (source !== undefined &&
            parseSourceTrailer(snapshot.message) === source))
      );
    });
    return newest?.sha ?? knowledgeSha;
  }

  /**
   * Resolves the hydration commit, reads graph payloads off it, and bulk-loads them into `store`
   * via `bulkLoadGraph` (rebuild-not-upsert, per STOR-002). Records the hydrated commit sha in
   * `store.meta` so callers can cheaply detect staleness later. A no-op when there's nothing to
   * hydrate from yet (knowledge branch doesn't exist).
   */
  public async hydrate(
    cwd: string,
    store: IGraphStore,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
    options?: { force?: boolean },
  ): Promise<HydrationResult> {
    const knowledgeSha = await this.resolveHydrationCommit(cwd, branchName);
    if (!knowledgeSha) {
      this.logger.debug(GitMessages.NOTHING_TO_HYDRATE, {
        branchName,
      });
      return {
        hydrated: false,
        nodesLoaded: 0,
        edgesLoaded: 0,
        edgesDropped: 0,
      };
    }

    // One after the other, so that the text of a file is gone before the next one is read.
    const read = (name: string) =>
      this.git.readFileAtRef(
        cwd,
        knowledgeSha,
        path.posix.join(GitConstants.GRAPH_DIR_NAME, name),
      );
    const nodes = parseNodesJsonl(await read(GitConstants.NODES_JSONL_NAME));
    const edges = parseEdgesJsonl(await read(GitConstants.EDGES_JSONL_NAME));
    const metadata = parseSnapshotMetadata(
      await read(GitConstants.METADATA_JSON_NAME),
    );
    warnIfNewerSnapshot(metadata, this.logger);
    assertComplete(metadata, { nodes: nodes.length, edges: edges.length });
    const callSites = parseCallSitesJsonl(
      await read(SNAPSHOT_CALL_SITES_JSONL_FILE_NAME),
    );
    const callResolutions = parseCallResolutionsJsonl(
      await read(SNAPSHOT_CALL_RESOLUTIONS_JSONL_FILE_NAME),
      callResolutionsVersion(metadata),
    );

    const snapshotSha = await this.sourceShaOf(cwd, knowledgeSha, metadata);
    const decisionsSha = await this.withSavedDecisions(
      cwd,
      branchName,
      knowledgeSha,
    );
    const force = options?.force ?? false;
    const localSha = store.meta.get(
      GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
    );
    if (!force) {
      const refusal = this.checkDestructiveRebuildGuard(store, nodes.length);
      if (refusal) {
        this.logger.warn(refusal.message, {
          knowledgeSha,
          incomingNodes: nodes.length,
        });
        return refused(refusal.reason);
      }
      if (
        snapshotSha &&
        (await this.keepsLocalGraph(cwd, store, snapshotSha))
      ) {
        await this.skipSnapshotGraph(
          cwd,
          store,
          knowledgeSha,
          snapshotSha,
          decisionsSha,
        );
        return refused("local-graph-newer");
      }
    }

    const bulkResult = await store.withWriteLock(async () => {
      // One transaction, so that no other process writes between this look and the load (#651).
      const loaded = store.withTransaction(() =>
        !force &&
        store.meta.get(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA) !==
          localSha
          ? undefined
          : this.loadSnapshot(store, {
              sourceSha: snapshotSha,
              nodes,
              edges,
              metadata,
              callSites,
              callResolutions,
            }),
      );
      if (!loaded) return undefined;
      // L3DIST-007: the other half of the union (git -> local.db), absorbing any card this
      // developer never authored locally (a teammate's decision, or their own on a fresh clone).
      await importL3CardsFromKnowledgeBranch(
        this.git,
        cwd,
        decisionsSha,
        store,
        this.logger,
      );
      store.meta.set(GitConstants.META_KEY_KNOWLEDGE_TIP_SHA, knowledgeSha);
      return loaded;
    });
    if (!bulkResult) {
      this.logger.warn(GitMessages.HYDRATE_REFUSED_LOCAL_CHANGED, {
        knowledgeSha,
      });
      return refused("local-graph-changed");
    }

    this.logger.info(GitMessages.HYDRATED_KNOWLEDGE_GRAPH, {
      knowledgeSha,
      ...bulkResult,
    });
    return {
      hydrated: true,
      knowledgeSha,
      sourceSha: snapshotSha,
      ...bulkResult,
    };
  }

  private loadSnapshot(store: IGraphStore, snapshot: ParsedSnapshot) {
    const { nodes, edges, metadata, callSites, callResolutions } = snapshot;
    const projectId = this.restoreSnapshotMetadata(
      store,
      metadata,
      snapshot.sourceSha,
    );
    store.callSiteResolutions?.invalidateAll(projectId);
    // It describes the graph that this snapshot replaces.
    forgetCBindings(store, projectId);
    forgetProofInventory(store, projectId);
    this.restoreSnapshotCallSites(store, projectId, metadata, callSites);
    const loaded = store.graph.bulkLoadGraph({ projectId, nodes, edges });
    this.restoreSnapshotCallResolutions(
      store,
      projectId,
      metadata,
      callSites,
      callResolutions,
    );
    return loaded;
  }

  /**
   * True when the snapshot does not build on local.db, whose source commit is on HEAD's history
   * (#650): it is older, or from a line of work that local.db does not have. Decided by commit
   * ancestry, never by time. Without both commits, the snapshot is loaded as before.
   */
  private async keepsLocalGraph(
    cwd: string,
    store: IGraphStore,
    snapshotSha: string | undefined,
  ): Promise<boolean> {
    const localSha = store.meta.get(
      GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
    );
    if (!localSha || !snapshotSha || localSha === snapshotSha) return false;
    if (store.graph.count().l2Nodes === 0) return false;
    return (
      (await this.isKnownAncestor(cwd, localSha, GitConstants.HEAD_REF)) &&
      !(await this.isKnownAncestor(cwd, localSha, snapshotSha))
    );
  }

  /** Snapshots written before their metadata named the source commit have it in the trailer only. */
  private async sourceShaOf(
    cwd: string,
    knowledgeSha: string,
    metadata: ParsedSnapshotMetadata | undefined,
  ): Promise<string | undefined> {
    if (metadata?.lastIngestedSourceSha) return metadata.lastIngestedSourceSha;
    const [entry] = await this.git.getCommitLog(cwd, knowledgeSha, 1);
    return entry && parseSourceTrailer(entry.message);
  }

  /** A commit this clone does not have is not on its history, so `git` failing means `false`. */
  private async isKnownAncestor(
    cwd: string,
    ancestor: string,
    descendant: string,
  ): Promise<boolean> {
    try {
      return await this.git.isAncestor(cwd, ancestor, descendant);
    } catch {
      return false;
    }
  }

  /**
   * Takes the snapshot's decisions but not its graph. The snapshot is remembered as skipped, not as
   * loaded, so that `isStale` can offer it again after another branch is checked out.
   */
  private async skipSnapshotGraph(
    cwd: string,
    store: IGraphStore,
    knowledgeSha: string,
    snapshotSha: string,
    decisionsSha: string,
  ): Promise<void> {
    const { cardsFound, imported } = await store.withWriteLock(async () => {
      store.meta.set(
        GitConstants.META_KEY_SKIPPED_SNAPSHOT,
        `${knowledgeSha} ${snapshotSha}`,
      );
      return importL3CardsFromKnowledgeBranch(
        this.git,
        cwd,
        decisionsSha,
        store,
        this.logger,
      );
    });
    this.logger.warn(GitMessages.HYDRATE_REFUSED_LOCAL_NEWER, {
      knowledgeSha,
      snapshotSha,
      cardsFound,
      imported,
    });
  }

  private restoreSnapshotMetadata(
    store: IGraphStore,
    metadata: ParsedSnapshotMetadata | undefined,
    sourceSha: string | undefined,
  ): number {
    const projectId = this.resolveHydratedProjectId(store, metadata?.project);
    for (const file of metadata?.files ?? []) {
      this.restoreFileMetadata(store, projectId, file);
    }
    // Always replaced: the old value belongs to the graph that is being replaced (#652).
    if (sourceSha) {
      store.meta.set(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA, sourceSha);
    } else {
      store.meta.delete?.(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA);
    }
    store.meta.set(
      `${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}${projectId}`,
      snapshotCallerPolicy(metadata),
    );
    this.restoreDynamicEvidence(store, projectId, metadata);
    return projectId;
  }

  private restoreDynamicEvidence(
    store: IGraphStore,
    projectId: number,
    metadata: ParsedSnapshotMetadata | undefined,
  ): void {
    const key = `${DYNAMIC_DEPENDENCY_EVIDENCE_META_KEY_PREFIX}${projectId}`;
    const evidencePayload = getSnapshotDynamicEvidence(metadata);

    if (evidencePayload === undefined) {
      this.clearDynamicEvidence(store, key, metadata);
      return;
    }

    if (!isVersionedDynamicEvidence(evidencePayload)) {
      store.meta.set(key, JSON.stringify(evidencePayload) ?? "null");
      readDynamicDependencyEvidenceState(store, projectId);
      return;
    }

    store.meta.set(key, evidencePayload.payload);
    // The strict #508 decoder is the authority for malformed, wrong-shaped, and unavailable rows.
    readDynamicDependencyEvidenceState(store, projectId);
  }

  private clearDynamicEvidence(
    store: IGraphStore,
    key: string,
    metadata: ParsedSnapshotMetadata | undefined,
  ): void {
    if (store.meta.delete) {
      store.meta.delete(key);
      return;
    }
    store.meta.set(
      key,
      JSON.stringify({ snapshotVersion: metadata?.snapshotVersion ?? null }),
    );
  }

  private restoreSnapshotCallSites(
    store: IGraphStore,
    projectId: number,
    metadata: ParsedSnapshotMetadata | undefined,
    callSites: SnapshotCallSiteRow[] | undefined,
  ): void {
    const payloadAvailable = isSnapshotCallSitesPayloadAvailable(
      metadata,
      callSites,
    );
    const replaceForProject = store.callSites.replaceForProject;
    const canReplace = typeof replaceForProject === "function";

    if (canReplace) {
      replaceForProject.call(
        store.callSites,
        projectId,
        payloadAvailable ? (callSites ?? []) : [],
      );
    }

    store.meta.set(
      `${SNAPSHOT_CALL_SITES_AVAILABILITY_META_KEY_PREFIX}${projectId}`,
      payloadAvailable && canReplace
        ? SnapshotCallSiteAvailabilityStates.AVAILABLE
        : SnapshotCallSiteAvailabilityStates.UNAVAILABLE,
    );
  }

  private restoreSnapshotCallResolutions(
    store: IGraphStore,
    projectId: number,
    metadata: ParsedSnapshotMetadata | undefined,
    callSites: SnapshotCallSiteRow[] | undefined,
    callResolutions: SnapshotCallResolutionRow[] | undefined,
  ): void {
    const callSitesAvailable = isSnapshotCallSitesPayloadAvailable(
      metadata,
      callSites,
    );
    const payloadAvailable = isSnapshotCallResolutionsPayloadAvailable(
      metadata,
      callSitesAvailable,
      callResolutions,
    );
    const replaceForProject = store.callSiteResolutions?.replaceForProject;
    const canReplace = typeof replaceForProject === "function";
    if (canReplace) {
      replaceForProject.call(
        store.callSiteResolutions,
        projectId,
        payloadAvailable ? (callResolutions ?? []) : [],
      );
    }
    store.meta.set(
      `${SNAPSHOT_CALL_RESOLUTIONS_AVAILABILITY_META_KEY_PREFIX}${projectId}`,
      payloadAvailable && canReplace
        ? SnapshotCallResolutionAvailabilityStates.AVAILABLE
        : SnapshotCallResolutionAvailabilityStates.UNAVAILABLE,
    );
  }

  private resolveHydratedProjectId(
    store: IGraphStore,
    project: SnapshotMetadata["project"],
  ): number {
    if (project) {
      return store.projects.getOrInsert({
        name: project.name,
        repoUrl: project.repoUrl,
      }).id;
    }
    return (
      store.projects.getFirst()?.id ?? GitConstants.DEFAULT_LOCAL_PROJECT_ID
    );
  }

  private restoreFileMetadata(
    store: IGraphStore,
    projectId: number,
    file: SnapshotMetadata["files"][number],
  ): void {
    store.files.upsertFile({
      projectId,
      filePath: file.filePath,
      contentHash: file.contentHash,
    });
    if (file.lastTierBProcessedAt === null) return;
    store.files.markTierBProcessed({
      projectId,
      filePath: file.filePath,
      commitSha: file.lastTierBCommitSha,
      processedAt: file.lastTierBProcessedAt,
    });
  }

  /**
   * Same-workspace destructive-rebuild guard (2026-08 vscode-scale data-loss finding): `hydrate()`
   * is a rebuild-not-upsert per STOR-002, which is safe for cross-clone staleness (a different
   * clone's local.db legitimately catching up to a git branch someone else advanced) but unsafe
   * when *this* local.db's own most recent knowledge-branch write attempt hasn't been confirmed,
   * or when the incoming graph is a catastrophic reduction from what's already here -- either can
   * mean the resolved git commit is stale/corrupt/incomplete relative to strictly-newer local
   * data, not genuinely newer. Returns `undefined` (safe to proceed) unless a guard trips.
   */
  private checkDestructiveRebuildGuard(
    store: IGraphStore,
    incomingNodeCount: number,
  ):
    | { reason: "pending-local-write" | "catastrophic-shrink"; message: string }
    | undefined {
    if (store.meta.get(GitConstants.META_KEY_KNOWLEDGE_PACK_PENDING)) {
      return {
        reason: "pending-local-write",
        message: GitMessages.HYDRATE_REFUSED_PENDING_WRITE,
      };
    }
    const currentNodes = store.graph.count().l2Nodes;
    if (
      currentNodes >= MIN_NODES_FOR_SHRINK_GUARD &&
      incomingNodeCount < currentNodes * SHRINK_GUARD_MAX_RATIO
    ) {
      return {
        reason: "catastrophic-shrink",
        message: GitMessages.hydrateRefusedCatastrophicShrink(
          currentNodes,
          incomingNodeCount,
        ),
      };
    }
    return undefined;
  }

  public async isStale(
    cwd: string,
    store: IGraphStore,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
  ): Promise<boolean> {
    const resolved = await this.resolveHydrationCommit(cwd, branchName);
    if (!resolved) return false;
    const hydratedFrom = store.meta.get(
      GitConstants.META_KEY_KNOWLEDGE_TIP_SHA,
    );
    if (hydratedFrom === resolved) return false;
    const [skipped, snapshotSha] =
      store.meta.get(GitConstants.META_KEY_SKIPPED_SNAPSHOT)?.split(" ") ?? [];
    return (
      skipped !== resolved ||
      !(await this.keepsLocalGraph(cwd, store, snapshotSha))
    );
  }

  public async markSynced(
    cwd: string,
    store: IGraphStore,
    branchName: string = GitConstants.KNOWLEDGE_ROOT,
  ): Promise<void> {
    const resolved = await this.resolveHydrationCommit(cwd, branchName);
    if (!resolved) return;
    await store.withWriteLock(() => {
      store.meta.set(GitConstants.META_KEY_KNOWLEDGE_TIP_SHA, resolved);
    });
  }

  /** Delegates to the shared `importL3CardsFromKnowledgeBranch` — the store write-lock is
   *  acquired internally; the knowledge-branch lock is the caller's responsibility. */
  public async importL3Cards(
    cwd: string,
    knowledgeSha: string,
    store: IGraphStore,
  ): Promise<{ cardsFound: number; imported: number }> {
    return store.withWriteLock(() =>
      importL3CardsFromKnowledgeBranch(
        this.git,
        cwd,
        knowledgeSha,
        store,
        this.logger,
      ),
    );
  }

  /** See `IHydrationService.loadNewDecisions`. */
  public async loadNewDecisions(
    cwd: string,
    store: IGraphStore,
  ): Promise<void> {
    const branchName = GitConstants.KNOWLEDGE_ROOT;
    const key = GitConstants.META_KEY_DECISIONS_LOADED_FROM;
    const [tip, headSha] = await Promise.all([
      this.git.getBranchTipSha(cwd, branchName),
      this.git.getHeadSha(cwd),
    ]);
    // Every query comes here, and usually nothing has moved since the last one.
    const state = `${tip} ${headSha}`;
    if (!tip || !headSha || store.meta.get(key) === state) return;
    const cards = await readNewDecisions(this.git, cwd, tip, store);
    // Does not wait for another command that writes: the next query tries again.
    store.tryTransaction?.(() => {
      importNewDecisions(store, cards, headSha);
      store.meta.set(key, state);
    });
  }
}

/** Decisions saved on top of a snapshot leave its graph as it is. */
function newestSnapshotSha(
  log: ReadonlyArray<{ sha: string; message: string }>,
): string | undefined {
  return log.find(({ message }) => !isDecisionsCommit(message))?.sha;
}

function snapshotCallerPolicy(
  metadata: ParsedSnapshotMetadata | undefined,
): string {
  if (
    metadata?.snapshotVersion !== KNOWLEDGE_SNAPSHOT_FORMAT_VERSION ||
    !isRecord(metadata.capabilities)
  ) {
    return CallsProjectionCallerPolicies.SCOPE_RESOLVER_V1;
  }
  const capability = metadata.capabilities.callsProjectionCallerPolicy;
  if (
    !isRecord(capability) ||
    capability.version !== SNAPSHOT_CALLS_PROJECTION_CALLER_POLICY_VERSION ||
    !isCallsProjectionCallerPolicy(capability.policy)
  ) {
    return CallsProjectionCallerPolicies.SCOPE_RESOLVER_V1;
  }
  return capability.policy;
}

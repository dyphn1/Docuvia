/** The rows of the local database. `lib/schema` maps to them, and nothing else depends on its
 *  own types (Virtual Contracts). SQLite has no booleans, hence `0 | 1`. */
export const ProjectStatuses = {
  ACTIVE: "active",
  ARCHIVED: "archived",
} as const;
export type ProjectStatus =
  (typeof ProjectStatuses)[keyof typeof ProjectStatuses];

export interface ProjectRow {
  id: number;
  name: string;
  repo_url: string;
  description: string | null;
  status: ProjectStatus;
  vcs_type: string;
  svn_url: string | null;
  last_git_ingested_at: string | null;
  last_svn_revision: number | null;
  last_ast_ingested_at: string | null;
  owner_id: number;
  created_at: string;
  updated_at: string;
}

export interface ProjectFileRow {
  id: number;
  project_id: number;
  file_path: string;
  content_hash: string | null;
  last_parsed_at: string | null;
  created_at: string;
  /** Tier B analogue of `last_parsed_at` (Tier A) — null means this file has never had its
   *  outgoing `calls` edges (re)computed by a Tier B batch. See `0006_tier_b_file_status.sql`. */
  last_tier_b_processed_at: string | null;
  /** HEAD sha at the time this file was last Tier B-processed — null when
   *  `last_tier_b_processed_at` is also null, or when the batch ran on an unborn/headless HEAD. */
  last_tier_b_commit_sha: string | null;
}

export interface ProjectFileSnapshotMetadata {
  filePath: string;
  contentHash: string | null;
  lastTierBProcessedAt: string | null;
  lastTierBCommitSha: string | null;
}

export interface L1TagRow {
  id: number;
  name: string;
  slug: string;
  category: string;
  is_anchored: 0 | 1;
  usage_count: number;
  description: string | null;
  created_at: string;
}

export const L2NodeTypes = {
  MODULE: "module",
  PACKAGE: "package",
  PCD: "pcd",
} as const;
export type L2NodeType = (typeof L2NodeTypes)[keyof typeof L2NodeTypes];

export interface L2NodeRow {
  id: number;
  project_id: number;
  name: string;
  type: L2NodeType;
  is_system: 0 | 1;
  description: string | null;
  ai_generated: 0 | 1;
  needs_review: 0 | 1;
  created_at: string;
  last_verified_at: string | null;
  path_patterns: string | null;
  reindex_required: 0 | 1;
  is_bootstrap_confirmed: 0 | 1;
  content_hash: string | null;
  updated_at: string;
  /** Deterministic `<file_path>` / `<file_path>#<symbolName>` identity (STOR-005). Null on rows inserted before this column existed. */
  node_key: string | null;
}

export const LinkTypes = {
  CONTAINS: "contains",
  LEXICAL_PARENT: "lexical_parent",
  LEXICAL_OWNER: "lexical_owner",
  CALLS: "calls",
  IMPLEMENTS: "implements",
  EXTENDS: "extends",
  IMPORTS: "imports",
  DEPENDS_ON: "depends_on",
  DECISION: "decision",
} as const;
export type LinkType = (typeof LinkTypes)[keyof typeof LinkTypes];

/** Relationships that describe graph structure rather than dependency edges. */
export const StructuralLinkTypes: readonly string[] = [
  LinkTypes.CONTAINS,
  LinkTypes.LEXICAL_PARENT,
  LinkTypes.LEXICAL_OWNER,
];

export interface NodeLinkRow {
  id: number;
  source_node_id: number;
  target_node_id: number;
  link_type: LinkType;
  commit_sha: string | null;
  diff_summary: string | null;
  created_at: string;
}

export interface L2NodeL1TagRow {
  l2_node_id: number;
  l1_tag_id: number;
  created_at: string;
}

export const L3NodeTypes = {
  CHANGE: "change",
  RULE: "rule",
  DECISION: "decision",
  CONTEXT: "context",
} as const;
export type L3NodeType = (typeof L3NodeTypes)[keyof typeof L3NodeTypes];

export const ValidityStatuses = {
  PENDING: "pending",
  ACTIVE: "active",
  DRAFT: "draft",
  GARBAGE: "garbage",
} as const;
export type ValidityStatus =
  (typeof ValidityStatuses)[keyof typeof ValidityStatuses];

/** Who wrote a decision: the LLM pipeline, an agent (word for word), or a card from the
 *  knowledge branch. */
/** `l3_nodes.source` of a decision that came from the knowledge branch. */
export const L3_IMPORT_SOURCE = "git-import";

export const L3DecisionSources = {
  ANALYZE: "analyze",
  AGENT_AUTHORED: "agent-authored",
} as const;
export type L3DecisionSource =
  (typeof L3DecisionSources)[keyof typeof L3DecisionSources];

export interface L3NodeRow {
  id: number;
  l2_node_id: number;
  title: string;
  content: string | null;
  node_type: L3NodeType;
  source_commits: string;
  commit_hash: string | null;
  ai_generated: 0 | 1;
  confidence: number | null;
  noise_score: number | null;
  created_at: string;
  last_verified_at: string | null;
  occurrence_count: number;
  introduced_in_commit: string | null;
  verified_until_commit: string | null;
  validity_status: ValidityStatus;
  source: string;
  /** The `source` that an imported decision (`git-import`) had where it was written (#780); null
   *  when it was written here, or its card does not say. */
  original_source?: string | null;
  content_hash: string | null;
  /** LLM model id used for extraction (e.g. `gpt-4o-mini`) — null on rows inserted before this column existed, or when the extraction path never set it. */
  extraction_model: string | null;
  /** JSON array of workspace-relative source file paths the decision was extracted from — null on rows inserted before this column existed. */
  source_files: string | null;
  /** JSON array of the commits when the row was inserted, never changed afterwards. The card on
   *  the knowledge branch uses it, so that it stays byte-identical while `source_commits` grows.
   *  Null in older rows; use `source_commits` then. */
  initial_source_commits: string | null;
  /** JSON array of `L3AnchorRange`: what the writing commit changed in the files of the decision
   *  (#68). Null means unknown, not empty. */
  anchor_ranges: string | null;
}

/** Lines that the writing commit changed in a file of the decision; from 0, both ends included. */
export interface L3AnchorRange {
  /** Workspace-relative file path (node_key form, forward slashes). */
  path: string;
  /** The name at the commit of the decision, when the file was renamed since. */
  originalPath?: string;
  startRow: number;
  endRow: number;
  /** Fingerprints of the lines at write time (#587); absent on rows written before that. */
  lines?: string[];
  /** Functions the region lies in or contains, as `Container.name(parameters)` (#612). */
  functions?: string[];
}

/** Keys and values that belong to the whole database, such as the commit the graph describes. */
export interface IMetaRepo {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  /** Deletes one key when restoring a snapshot that predates a capability. Optional for
   *  compatibility with alternate providers; callers must fail closed when it is absent. */
  delete?(key: string): void;
}

export interface IProjectsRepo {
  getFirst(): ProjectRow | undefined;
  insert(input: { name: string; repoUrl: string }): ProjectRow;
  /** Returns the project and inserts it when there is none, in one transaction: two `docuvia
   *  init` at once must not insert two. */
  getOrInsert(input: { name: string; repoUrl: string }): ProjectRow;
  /** Row count of the `projects` table — used by `status`. */
  count(): number;
}

export interface IProjectFilesRepo {
  getAllHashes(): Array<{ filePath: string; contentHash: string | null }>;
  /** All files with what a snapshot needs to restore them. */
  getAllSnapshotMetadata(): ProjectFileSnapshotMetadata[];
  upsertFile(input: {
    projectId: number;
    filePath: string;
    contentHash: string | null;
  }): void;
  /** Forgets a file that was deleted or renamed. It would otherwise still count as unchecked and
   *  could be offered as an import (#508). */
  deleteFile(projectId: number, filePath: string): void;
  /** Notes that a language server checked this file, as soon as its links are stored. Inserts
   *  the file if it is missing. */
  markTierBProcessed(input: {
    projectId: number;
    filePath: string;
    commitSha: string | null;
    /** Optional persisted timestamp used only when restoring snapshot metadata. */
    processedAt?: string;
  }): void;
  /** Whether a language server checked this file; `undefined` for a file that was never parsed. */
  getTierBFileStatus(
    filePath: string,
  ):
    | { lastProcessedAt: string | null; lastProcessedCommitSha: string | null }
    | undefined;
  /** Files in total and checked by a language server. Two counts, so cheap enough for every
   *  query. */
  getTierBCoverage(): { totalFiles: number; processedFiles: number };
}

export interface ITagsRepo {
  upsertTag(name: string): void;
  getIdByName(name: string): number | undefined;
  linkNodeToTag(l2NodeId: number, l1TagId: number): void;
  /** Every tag of every node. */
  getAllTagLinks(): Array<{ l2NodeId: number; name: string }>;
}

/** One `l2_nodes` row plus its child `l3_nodes` rows — the shape `sync` needs to decide what to push. */
export interface L2NodeWithL3Children {
  l2Node: L2NodeRow;
  l3Nodes: L3NodeRow[];
}

/** A link into a file that is parsed again, from a file that is not. By node key, because the id
 *  of the target changes. */
export interface ExternalIncomingLink {
  sourceNodeId: number;
  targetNodeKey: string;
  linkType: string;
}

export interface IGraphNodesRepo {
  /** Deletes the nodes of a file, their tags and all links from and to them. To keep the links
   *  from other files, read them first with `getExternalIncomingLinks`. Returns the deleted ids. */
  deleteNodesForPath(filePath: string): number[];
  /** The links into `filePaths` from other files, without `contains` and lexical context. Uses
   *  indexes only, so it is fast in a large graph. */
  getExternalIncomingLinks(
    filePaths: readonly string[],
  ): ExternalIncomingLink[];
  insertNode(input: {
    projectId: number;
    name: string;
    type?: string;
    description?: string;
    pathPatterns: string[];
    /** `<path>` or `<path>#<symbol>` (STOR-005). Derived from the path and the name when
     *  missing. */
    nodeKey?: string;
    /** Feature hash of the node's own content (STOR-005) — the file's own hash for file nodes, a hash of the symbol's exact source span for function/class nodes. */
    contentHash?: string;
  }): number;
  /** Local evidence tied to the lifetime of a single link. */
  recordLspCall?(
    projectId: number,
    sourceId: number,
    targetId: number,
    site: NonNullable<
      import("./edge-resolution.interfaces.js").ResolvedCallEdge["site"]
    >,
  ): void;
  /** Forgets what a language server confirmed about the calls in these files. */
  forgetLspCalls?(callerFiles: readonly string[]): void;
  getLspCallKeys?(
    callerNodeKey: string,
    targetNodeKey: string,
  ): string[] | undefined;
  insertCallIfMissing?(
    sourceId: number,
    targetId: number,
    requireEvidence: boolean,
  ): boolean;
  insertLink(input: {
    sourceNodeId: number;
    targetNodeId: number;
    linkType: string;
  }): void;
  /** Removes the links of one type between two nodes. */
  deleteLink?(
    sourceNodeId: number,
    targetNodeId: number,
    linkType: string,
  ): void;
  findNodeIdByName(filePath: string, name: string): number | undefined;
  /** The nodes of one file and its symbols, oldest first. */
  getSymbolNodes?(
    filePath: string,
  ): Array<{ id: number; nodeKey: string; contentHash?: string | null }>;
  /** Row counts of `l2_nodes`/`l3_nodes` — used by `status`. */
  count(): { l2Nodes: number; l3Nodes: number };
  /** The nodes of the changed files with their decisions. */
  findNodesForChangedFiles(changedFiles: string[]): L2NodeWithL3Children[];
  /** Whether a symbol, not a file, has this name, on its own or as a member (`Type.name`). */
  hasSymbolNamed?(name: string): boolean;
  /** Every class or function with exactly this name; not the members of a class. */
  findTopLevelSymbolsNamed?(
    name: string,
  ): Array<{ id: number; filePath: string }>;
  /** The node with exactly this name, or else one whose name contains it. */
  findNodeByName(
    target: string,
    path?: string,
  ):
    | {
        id: number;
        name: string;
        type: string;
        filePath?: string;
      }
    | undefined;
  /** Exact exported node identity for a row id, optional for alternate graph providers. */
  getNodeKeyById?(nodeId: number): string | undefined;
  /** The id of the node with exactly this key. */
  findNodeIdByNodeKey(nodeKey: string): number | undefined;
  /** What depends on `nodeId`, one entry per neighbour, with the file that contains it. `type`
   *  is the kind of the neighbour, not of the link. Lexical context is left out;
   *  `getIncomingRelations()` has it. */
  /** How many symbols have a description (#135). */
  getSemanticCoverage(): { totalNodes: number; describedNodes: number };
  /** A few names that are in the graph, always the same ones, for the self-test of `doctor`. */
  getCanarySample(limit: number): Array<{ name: string }>;
  getIncomingEdges(
    nodeId: number,
  ): Array<{ id: number; name: string; type: string }>;
  /** Nodes `nodeId` links out to, excluding v2 lexical context links. */
  getOutgoingEdges(
    nodeId: number,
  ): Array<{ id: number; name: string; type: string }>;
  /** Like `getIncomingEdges()`, but one entry per neighbour and kind of link. */
  getIncomingRelations(
    nodeId: number,
  ): Array<{ id: number; name: string; type: string; linkType: string }>;
  /** Nodes `nodeId` links out to, with `linkType`. See `getIncomingRelations()`'s doc comment. */
  getOutgoingRelations(
    nodeId: number,
  ): Array<{ id: number; name: string; type: string; linkType: string }>;
  /** Every `l2_nodes` row — used by `export-topology`. */
  getAllNodes(): L2NodeRow[];
  /** Names only: to update one file, loading whole rows of the graph took too much memory. */
  getNamesInFiles(
    extensions: readonly string[],
  ): Iterable<{ id: number; name: string; file: string; nodeKey: string }>;
  /** Every `node_links` row — used by `export-topology`. */
  getAllLinks(): NodeLinkRow[];
  /** Replaces the whole graph in one transaction. Links refer to node keys; a link whose end is
   *  missing is dropped. */
  bulkLoadGraph(input: {
    projectId: number;
    nodes: Array<{ nodeKey: string; name: string; filePath?: string }>;
    edges: Array<{ source: string; target: string; type: string }>;
  }): { nodesLoaded: number; edgesLoaded: number; edgesDropped: number };
  /** Removes links whose end no longer exists, which only databases from before #508 have.
   *  Returns how many. */
  pruneOrphanedLinks(): number;
  /** Turns off the update of the search index while `fn` runs and rebuilds it once. Needed
   *  around every loop that inserts nodes: updating it per row dominates the time in a large
   *  graph. */
  withFtsSyncSuspended<T>(fn: () => T): T;
}

export interface IL3NodesRepo {
  getById(id: number): L3NodeRow | undefined;
  /** All decisions except the obsolete ones. */
  getAllExportable(): L3NodeRow[];
  /** Every decision that was judged obsolete (`garbage`). */
  getAllObsolete?(): L3NodeRow[];
  /** Decisions of which the code is known, a region or whole files, whatever their status, for the
   *  validity pass. */
  getAllAnchored(): L3NodeRow[];
  /** The decisions of one node. */
  getByL2NodeId(l2NodeId: number): L3NodeRow[];
  /** Points decisions whose node was replaced at the current node of their file (#620); returns how
   *  many. Call it after replacing nodes. Optional for alternate stores and test doubles. */
  reattachDetached?(): number;
  /** How many decisions `reattachDetached` would repair. */
  countReattachable?(): number;
  /** After files were renamed, their decisions belong to the new names (#788). All at once, because
   *  two files can trade their names. `reattachDetached` links them. */
  renameSourceFiles?(newPathByOldPath: ReadonlyMap<string, string>): void;
  /** Valid decisions of which no source file is in the graph any more (#767); with `id`, only that
   *  one if it is among them. */
  listWithoutFile?(id?: number): { id: number; title: string }[];
  /** Stores a decision. Same type, title and text as an existing one: counts it, adds the
   *  commit, and keeps who wrote it first. Otherwise a new row. */
  upsertDecision(input: {
    projectId: number;
    l2NodeId: number;
    title: string;
    content: string;
    nodeType: string;
    confidence: number;
    /** HEAD sha at extraction time, or `null` on an unborn/headless HEAD (no commits yet). */
    commitSha: string | null;
    extractionModel: string | null;
    /** Workspace-relative source file paths the decision was extracted from. */
    sourceFiles: string[];
    /** Who wrote it; the LLM pipeline by default. Ignored when the decision exists. */
    source?: L3DecisionSource;
    /** Ignored when the decision exists. */
    anchorRanges?: L3AnchorRange[] | null;
  }): { id: number; deduped: boolean };
  /** Stores a decision from a card of the knowledge branch, with the dates and commits of the
   *  card. One that exists here stays as it is, because it knows more (`imported: false`). */
  importCard(input: {
    /** Null when no file of the decision is in the graph. */
    l2NodeId: number | null;
    contentHash: string;
    title: string;
    content: string;
    nodeType: string;
    sourceCommits: string[];
    extractionModel: string | null;
    sourceFiles: string[];
    createdAt: string;
    /** `source` and `confidence` where it was written; not on cards from before #780. */
    originalSource?: string;
    confidence?: number;
    /** The code it was written about, by which this clone can judge it itself (#747). */
    anchorRanges?: L3AnchorRange[];
    /** Judged obsolete where the card was written. */
    isObsolete?: boolean;
  }): { id: number; imported: boolean };
  /** `active` while the lines still belong to a commit of the decision, `garbage` when they do
   *  not (#68). */
  updateValidityStatus(id: number, status: ValidityStatus): void;
}

export interface IFtsRepo {
  /** Full-text search in name, description and paths, best first. */
  searchL2Nodes(keywords: string[], limit: number): L2NodeRow[];
  /** FTS5 keyword search over `l3_nodes` (title/content), ranked by `rank`. */
  searchL3Nodes(keywords: string[], limit: number): L3NodeRow[];
}

export interface AstCallSiteRow {
  id: number;
  project_id: number;
  file_path: string;
  target_function: string;
  start_line: number;
  start_column: number;
  created_at: string;
  /** Terminal callee identifier (`"doSomething"` of `"service.doSomething"`), issue #192's
   *  name-based-resolution evidence column. NULL on pre-0012 rows. */
  callee_name: string | null;
  /** Receiver expression text (`"service"`, `"this.logger"`). NULL for bare calls. */
  receiver_text: string | null;
  /** Shape classifier: 'bare' | 'member' | 'this' | 'arg-chain' | 'computed'. NULL = unknown. */
  callee_kind: string | null;
}

/** Project-portable call-site data exported in a knowledge snapshot. It deliberately excludes
 *  SQLite row ids and project ids, which are local to each clone. */
export interface SnapshotCallSiteRow {
  filePath: string;
  targetFunction: string;
  startLine: number;
  startColumn: number;
  calleeName: string | null;
  receiverText: string | null;
  calleeKind: string | null;
}

export interface ICallSitesRepo {
  /** Deletes the call sites of a file, before it is stored again. */
  deleteForFile(projectId: number, filePath: string): void;
  /** Stores the call sites of a file. What is not known about a call is stored as null. */
  insertMany(
    projectId: number,
    filePath: string,
    callSites: Array<{
      targetFunction: string;
      startLine: number;
      startColumn: number;
      calleeName?: string;
      receiverText?: string;
      calleeKind?: string;
    }>,
  ): void;
  /** The call sites of these files. A file without any is missing in the map. */
  getForFiles(
    projectId: number,
    filePaths: string[],
  ): Map<
    string,
    Array<{ targetFunction: string; startLine: number; startColumn: number }>
  >;
  /** The call sites that call one of these names, by file (#217). Finds callers that could not
   *  be linked, for example through a plugin path that is only known at runtime. */
  getByTargetFunctions(
    projectId: number,
    targetFunctions: string[],
  ): Map<string, Array<{ startLine: number; startColumn: number }>>;
  /** Stable, project-portable snapshot read, ordered by every exported field. Optional so older
   *  alternate providers can still run; snapshot packing omits the capability when absent. */
  getAllForProject?(projectId: number): SnapshotCallSiteRow[];
  /** Replaces the project's complete call-site set during hydration. Optional for older
   *  providers; hydration marks the capability unavailable when it is not implemented. */
  replaceForProject?(projectId: number, callSites: SnapshotCallSiteRow[]): void;
}

export const CallSiteResolutionClasses = {
  PROVEN: "proven",
  LIKELY: "likely",
  AMBIGUOUS: "ambiguous",
  UNRESOLVED: "unresolved",
  EXTERNAL: "external",
  UNSUPPORTED: "unsupported",
} as const;
export type CallSiteResolutionClass =
  (typeof CallSiteResolutionClasses)[keyof typeof CallSiteResolutionClasses];

/** Tier B response tied to an exact stored site, source snapshot and selected target. Results that
 *  do not name exactly one local definition never carry a target node key. */
export type CallSiteLspResolutionResult =
  | {
      callSiteKey: string;
      sourceContentHash: string;
      ruleSignature: string;
      verificationPolicyVersion: string;
      expectedTargetNodeKey: string | null;
      resolutionClass: CallSiteResolutionClass;
      verificationMode: "tier-b" | "canary";
      outcome: "unique-local";
      targetNodeKey: string;
    }
  | {
      callSiteKey: string;
      sourceContentHash: string;
      ruleSignature: string;
      verificationPolicyVersion: string;
      expectedTargetNodeKey: string | null;
      resolutionClass: CallSiteResolutionClass;
      verificationMode: "tier-b" | "canary";
      outcome: "no-result" | "timeout" | "external" | "multi-location";
    };

export const CallSiteRuleQuarantineReasons = {
  TIER_B_TARGET_MISMATCH: "tier-b-target-mismatch",
} as const;

export interface CallSiteRuleQuarantine {
  ruleSignature: string;
  policyVersion: string;
  reason: (typeof CallSiteRuleQuarantineReasons)[keyof typeof CallSiteRuleQuarantineReasons];
  callSiteKey: string;
  sourceContentHash: string;
  expectedTargetNodeKey: string;
  observedTargetNodeKey: string;
  /** Null only for rows created before migration 0018 or by legacy callers without a hash. */
  ruleConfigurationSha256: string | null;
  createdAt: string;
}

export type CallSiteRuleQuarantineClearEvidence =
  | {
      kind: "certification";
      evidenceSha256: string;
      resultsRecordedAt: string;
    }
  | {
      kind: "operator";
      operator: string;
      reason: string;
    };

export interface CallSiteRuleQuarantineClearRequest {
  newRuleConfigurationSha256: string;
  evidence: CallSiteRuleQuarantineClearEvidence;
}

export interface CallSiteRuleQuarantineClearAudit {
  id: number;
  ruleSignature: string;
  quarantinePolicyVersion: string;
  quarantineReason: CallSiteRuleQuarantine["reason"];
  quarantineCallSiteKey: string;
  quarantineSourceContentHash: string;
  expectedTargetNodeKey: string;
  observedTargetNodeKey: string;
  quarantineCreatedAt: string;
  clearedAt: string;
  method: CallSiteRuleQuarantineClearEvidence["kind"];
  evidenceSha256: string | null;
  operator: string | null;
  reason: string | null;
  previousRuleConfigurationSha256: string;
  newRuleConfigurationSha256: string;
}

export type CallSiteRuleQuarantineClearResult =
  | { status: "cleared"; audit: CallSiteRuleQuarantineClearAudit }
  | { status: "already-cleared"; audit: CallSiteRuleQuarantineClearAudit };

export type CallResolutionQuarantineClearEvidenceInput =
  | {
      kind: "operator";
      operator: string;
      reason: string;
    }
  | {
      kind: "certification";
      artifact: string;
      trustedInputsJson: string;
    };

export interface CallResolutionQuarantineListResult {
  currentRuleConfigurationSha256: string;
  active: CallSiteRuleQuarantine[];
  clearAudits: CallSiteRuleQuarantineClearAudit[];
}

export interface CallSiteVerificationApplyResult {
  updatedCallSiteKeys: string[];
  affectedFilePaths: string[];
  quarantinedRuleSignatures: string[];
}

export const CallSiteVerificationStatuses = {
  UNVERIFIED: "unverified",
  VERIFIED: "verified",
  CORRECTED: "corrected",
  CONTRADICTED: "contradicted",
} as const;
export type CallSiteVerificationStatus =
  (typeof CallSiteVerificationStatuses)[keyof typeof CallSiteVerificationStatuses];

export const CALL_SITE_VERIFICATION_POLICY_VERSION =
  "sha256-callsite-rule-v2" as const;

export const CallSiteResolutionObservationSources = {
  SCOPE_RESOLVER: "scope-resolver",
  STRICT_PROOF: "strict-proof",
  HYPOTHESIS: "hypothesis",
  TIER_B: "tier-b",
} as const;
export type CallSiteResolutionObservationSource =
  (typeof CallSiteResolutionObservationSources)[keyof typeof CallSiteResolutionObservationSources];

export interface CallSiteResolutionCandidate {
  targetNodeKey: string;
  ordinal: number;
  evidenceJson: string;
}

/** File inputs whose hashes contributed to the current resolution's dependency fingerprint. */
export interface CallSiteResolutionDependency {
  filePath: string;
  contentHash: string | null;
}

/** Caller files whose collapsed calls projections were rebuilt by an atomic invalidation pass. */
export interface CallSiteResolutionInvalidationResult {
  invalidatedCount: number;
  affectedFilePaths: string[];
}

/** Current content-scoped resolution for one call site. Candidates are normalized separately. */
export interface CallSiteResolutionRecord {
  callSiteKey: string;
  identityVersion: 1;
  filePath: string;
  sourceContentHash: string;
  startLine: number;
  startColumn: number;
  calleeKind: string;
  calleeName: string;
  callerNodeKey: string;
  resolutionClass: CallSiteResolutionClass;
  selectedTargetNodeKey: string | null;
  confidence: number | null;
  resolver: string;
  ruleSignature: string;
  dependencyFingerprint: string;
  dependencies: CallSiteResolutionDependency[];
  verificationStatus: CallSiteVerificationStatus;
  /** Unique local target observed by Tier B for verified or corrected calls. Legacy contradictions may retain a different target. */
  verifiedTargetNodeKey: string | null;
  isStale: boolean;
  candidates: CallSiteResolutionCandidate[];
}

/** What is known about a call, without ids of this database. */
export interface SnapshotCallResolutionRow extends CallSiteResolutionRecord {
  projectionCallerNodeKey: string | null;
}

/** ScopeResolver's caller node for the derived `calls` projection. This stays separate from the
 *  exact enclosing caller identity stored in `CallSiteResolutionRecord.callerNodeKey`. */
export interface CallSiteResolutionProjectionCallerInput {
  callSiteKey: string;
  callerNodeKey: string;
}

export interface CallSiteResolutionObservationInput {
  callSiteKey: string;
  filePath: string;
  sourceContentHash: string;
  source: CallSiteResolutionObservationSource;
  targetNodeKey: string | null;
  evidenceJson: string;
  resolutionClass?: CallSiteResolutionClass | null;
  resolver?: string | null;
  ruleSignature?: string | null;
}

export interface CallSiteResolutionObservation extends CallSiteResolutionObservationInput {
  id: number;
  createdAt: string;
}

export interface ICallSiteResolutionsRepo {
  /** Atomically replaces current resolutions and candidates for one caller file. */
  replaceForFile(
    projectId: number,
    filePath: string,
    resolutions: CallSiteResolutionRecord[],
    projectionCallers?: CallSiteResolutionProjectionCallerInput[],
  ): void;
  /** Deletes current per-site resolutions and derived candidates for one file, retaining history. */
  deleteForFile(projectId: number, filePath: string): void;
  /** Returns current resolutions in portable-key order, with ordinal-ordered candidates. */
  getForFile(projectId: number, filePath: string): CallSiteResolutionRecord[];
  /** Stable portable read for snapshot packing. Optional for alternate providers. */
  getAllForProject?(projectId: number): SnapshotCallResolutionRow[];
  /** Only the call sites behind one `calls` edge, in portable-key order. */
  getForEdge?(
    projectId: number,
    callerNodeKey: string,
    targetNodeKey: string,
  ): SnapshotCallResolutionRow[];
  /** Replaces portable current state without rebuilding graph edges during hydration. */
  replaceForProject?(
    projectId: number,
    resolutions: SnapshotCallResolutionRow[],
  ): void;
  /** Applies site-bound Tier B responses and atomically rebuilds affected calls projections. */
  applyTierBVerificationResults(
    projectId: number,
    results: CallSiteLspResolutionResult[],
    ruleConfigurationSha256?: string,
  ): CallSiteVerificationApplyResult;
  /** Locally quarantined signatures survive batches and force future replacement rows to Tier B. */
  getQuarantinedRuleSignatures(projectId: number): string[];
  /** Local-only quarantine evidence; excluded from portable snapshots. */
  getRuleQuarantines(projectId: number): CallSiteRuleQuarantine[];
  /** Immutable local history for explicit quarantine clears. */
  getRuleQuarantineClearAudits(
    projectId: number,
  ): CallSiteRuleQuarantineClearAudit[];
  /** Clears an active quarantine only after a newer, changed configuration is evidenced. */
  clearRuleQuarantine(
    projectId: number,
    ruleSignature: string,
    request: CallSiteRuleQuarantineClearRequest,
  ): CallSiteRuleQuarantineClearResult;
  /** Marks current resolutions stale when a dependency's observed hash differs from current content. */
  invalidateChangedDependencies(
    projectId: number,
    changedDependencies: CallSiteResolutionDependency[],
  ): CallSiteResolutionInvalidationResult;
  /** Marks every current resolution stale before a full graph replacement or hydration. */
  invalidateAll(projectId: number): CallSiteResolutionInvalidationResult;
  /** Appends immutable resolver/proof/ranking/Tier B evidence for a call site. */
  appendObservation(
    projectId: number,
    observation: CallSiteResolutionObservationInput,
  ): void;
  /** Returns all history for the caller file, including observations for prior source versions. */
  getObservations(
    projectId: number,
    filePath: string,
  ): CallSiteResolutionObservation[];
}

/** The database of one project. Opened and closed by `lib/ui-core` only. */
export interface IGraphStore {
  readonly projects: IProjectsRepo;
  readonly files: IProjectFilesRepo;
  readonly tags: ITagsRepo;
  readonly graph: IGraphNodesRepo;
  readonly l3: IL3NodesRepo;
  readonly fts: IFtsRepo;
  readonly meta: IMetaRepo;
  readonly callSites: ICallSitesRepo;
  /** Optional while alternate GraphStore providers migrate to per-call-site resolution storage. */
  readonly callSiteResolutions?: ICallSiteResolutionsRepo;
  withWriteLock<T>(fn: () => Promise<T> | T): Promise<T>;
  withReadLock<T>(fn: () => Promise<T> | T): Promise<T>;
  /** Runs `fn` in one transaction; it must not be async. Without it every row is written to disk
   *  by itself, which practically never ends for 12,000 files. It does not replace
   *  `withWriteLock`. */
  withTransaction<T>(fn: () => T): T;
  /** The same, but gives up at once and returns false when another process is writing. */
  tryTransaction?(fn: () => void): boolean;
  /** Writes a consistent copy of the whole database to a new file. */
  copyTo?(dbPath: string): Promise<void>;
  close(): Promise<void>;
  /** Removes the files that are not in `activeFiles`. Not used by any command. */
  pruneMissingFiles(activeFiles: string[]): {
    prunedFiles: number;
    prunedNodes: number;
  };
}

export interface GraphStoreOpenOptions {
  dbPath: string;
  readonly?: boolean;
}

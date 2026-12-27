export type { ILogger, LogEvent, LogLevel } from "./logging/types.js";
export { LogLevels } from "./logging/types.js";
export { Logger, createNoopLogger } from "./logging/logger.js";
export type { IIpcLogMessage } from "./logging/ipc-log-message.js";
export {
  isIpcLogMessage,
  IpcLogMessageType,
} from "./logging/ipc-log-message.js";
export { IpcLoggerClient } from "./logging/ipc-logger-client.js";
export { IpcLogRouter } from "./logging/ipc-log-router.js";

export { ErrorCodes } from "./errors/error-codes.js";
export type { ErrorCode } from "./errors/error-codes.js";
export { DocuviaError } from "./errors/docuvia-error.js";

export {
  DocuviaMemory,
  docuviaMemory,
  MemoryKeys,
} from "./memory/docuvia-memory.js";
export type { MemoryKey } from "./memory/docuvia-memory.js";

export { DocuviaFactory, docuviaFactory } from "./factory/docuvia-factory.js";
export type { Provider } from "./factory/docuvia-factory.js";
export { TOKENS, createToken } from "./factory/tokens.js";
export type { Token } from "./factory/tokens.js";

export type {
  ChangedFileEntry,
  ChangedFileStatus,
  DiffLineRange,
  IGitProvider,
  WorktreeEntry,
} from "./interfaces/git.interfaces.js";
export { ChangedFileStatuses } from "./interfaces/git.interfaces.js";
export type {
  SemanticPruningLevel,
  SemanticDiffModifiedNode,
  ISemanticDiffAnalyzer,
} from "./interfaces/semantic-diff.interfaces.js";
export type {
  HookRemoval,
  IKnowledgeGitService,
  SavableDecision,
  KnowledgeBranchSyncResult,
  KnowledgeBranchSyncStatus,
} from "./interfaces/knowledge-git.interfaces.js";
export type {
  EdgeResolutionAvailability,
  EdgeResolutionCallSite,
  CallResolutionCanaryRequestMetadata,
  EdgeResolutionFileFailure,
  EdgeResolutionOutcome,
  EdgeResolutionProviderConfig,
  EdgeResolutionRequest,
  EdgeResolutionSource,
  IEdgeResolutionProvider,
  ResolvedCallEdge,
  TierBLanguageId,
} from "./interfaces/edge-resolution.interfaces.js";
export {
  EdgeResolutionSources,
  TIER_B_LANGUAGE_IDS,
} from "./interfaces/edge-resolution.interfaces.js";
export type {
  ISemanticDecisionProvider,
  ISemanticDecisionValidator,
  SemanticDecisionCallOptions,
  SemanticDecisionCapability,
  SemanticDecisionEvidenceIdentity,
  SemanticDecisionRequestIdentity,
  SemanticDecisionScoredOutcome,
  SemanticDecisionUnavailableOutcome,
  SemanticDecisionPolicyResult,
  SemanticDecisionAttributeValue,
  SemanticDecisionAvailability,
  SemanticDecisionContext,
  SemanticDecisionModelIdentity,
  SemanticDecisionOption,
  SemanticDecisionOptionKind,
  SemanticDecisionOutcome,
  SemanticDecisionRequest,
  SemanticDecisionScore,
  SemanticDecisionTask,
} from "./interfaces/semantic-decision.interfaces.js";
export {
  SemanticDecisionSchemaVersion,
  SemanticDecisionLimits,
  SemanticDecisionStatuses,
  SemanticDecisionScoreKinds,
  SemanticDecisionUnavailableCodes,
  SemanticDecisionTaskSemantics,
  SemanticDecisionOptionKinds,
  SemanticDecisionTasks,
} from "./interfaces/semantic-decision.interfaces.js";
export { KnowledgeBranchSyncStatuses } from "./interfaces/knowledge-git.interfaces.js";
export type {
  DiscoveredFile,
  DiscoveryResult,
  FileHashLookup,
  IFileDiscovery,
  IConfigScanner,
  IVcsScanner,
} from "./interfaces/discovery.interfaces.js";
export type { IDiscoverableSourceFileProvider } from "./interfaces/discovery.interfaces.js";
export type {
  AstExportKind,
  AstExportDescriptor,
  AstImportDescriptor,
  AstReexportDescriptor,
  ParsedAstFileData,
  ParsedAstFileResult,
  AstParseFailure,
  AstProcessResult,
  IAstProcessor,
} from "./interfaces/ast.interfaces.js";
export { AstExportKinds } from "./interfaces/ast.interfaces.js";
export type {
  AstDeclaredCallableArity,
  AstDeclaredDeclaration,
  AstDeclaredDeclarationKind,
  AstDeclaredOwnerInventory,
  AstDeclaredTypeFact,
  AstDeclaredTypeFactKind,
  AstDeclaredTypeFacts,
  AstDeclaredTypeLanguage,
  AstDeclaredTypeOwner,
  AstDeclaredTypeOwnerKind,
  AstQ3NewReceiverBindingFact,
  AstQ3ClassDeclarationFact,
  AstQ3ReceiverFacts,
  AstQ3TypeAliasFact,
  AstDeclaredUnsupportedReason,
  AstDeclaredVisibility,
  AstUtf16Span,
} from "./interfaces/declared-type-facts.interfaces.js";
export { AST_DECLARED_TYPE_FACTS_SCHEMA_VERSION } from "./interfaces/declared-type-facts.interfaces.js";
export { AST_Q3_RECEIVER_FACTS_SCHEMA_VERSION } from "./interfaces/declared-type-facts.interfaces.js";
export type {
  AstCallCalleeBinding,
  AstCallArgumentKind,
  AstCallReceiverBinding,
  AstCallReceiverBindingKind,
  AstCallSiteShapeFact,
  AstCallSiteShapeFacts,
} from "./interfaces/call-site-shape-facts.interfaces.js";
export { AST_CALL_SITE_SHAPE_SCHEMA_VERSION } from "./interfaces/call-site-shape-facts.interfaces.js";
export {
  createPortableCallSiteKey,
  type PortableCallSiteKeyInput,
} from "./graph/call-site-identity.js";
export type {
  CallResolutionCalibrationFamilyMetric,
  CallResolutionCalibrationRecord,
  CallResolutionHypothesisCandidate,
  CallResolutionStrictProof,
  CallResolutionStrictProofReason,
  CallResolutionHypothesisFilterStage,
  CallResolutionHypothesisReason,
  CallResolutionHypothesisRequest,
  CallResolutionHypothesisResult,
  CallResolutionHypothesisServiceOptions,
  CallResolutionHypothesisSourceFile,
  CallResolutionConfiguredPathAliases,
  CallResolutionHypothesisWorkspaceIndex,
  CallResolutionHypothesisWorkspaceInput,
  ICallResolutionHypothesisService,
} from "./interfaces/call-resolution-hypothesis.interfaces.js";
export {
  CALL_RESOLUTION_CANDIDATE_GENERATOR_VERSION,
  CALL_RESOLUTION_Q1_NAMED_IMPORT_RULE_SIGNATURE,
  CALL_RESOLUTION_Q2_REEXPORT_RULE_SIGNATURE,
  CALL_RESOLUTION_Q3_SUPER_CALL_RULE_SIGNATURE,
  CALL_RESOLUTION_Q3_THIS_INHERITED_RULE_SIGNATURE,
  CALL_RESOLUTION_Q3_TYPED_RECEIVER_RULE_SIGNATURE,
  CALL_RESOLUTION_Q3_NEW_RECEIVER_RULE_SIGNATURE,
  CALL_RESOLUTION_RULE_CONFIGURATION_VERSION,
  CALL_RESOLUTION_RULE_SIGNATURES,
  CALL_RESOLUTION_RULE_CONFIGURATION_SHA256,
  CALL_RESOLUTION_RANKING_POLICY_VERSION,
  CALL_RESOLUTION_HYPOTHESIS_SCHEMA_VERSION,
} from "./interfaces/call-resolution-hypothesis.interfaces.js";
export type {
  ProjectRow,
  ProjectFileRow,
  ProjectFileSnapshotMetadata,
  L1TagRow,
  L2NodeRow,
  NodeLinkRow,
  L2NodeL1TagRow,
  L3NodeRow,
  L3AnchorRange,
  L2NodeWithL3Children,
  IProjectsRepo,
  IProjectFilesRepo,
  ITagsRepo,
  IGraphNodesRepo,
  ExternalIncomingLink,
  IL3NodesRepo,
  IFtsRepo,
  IMetaRepo,
  IGraphStore,
  GraphStoreOpenOptions,
  ProjectStatus,
  L2NodeType,
  LinkType,
  L3NodeType,
  ValidityStatus,
  AstCallSiteRow,
  SnapshotCallSiteRow,
  ICallSitesRepo,
  CallSiteResolutionClass,
  CallSiteVerificationStatus,
  CallSiteResolutionObservationSource,
  CallSiteResolutionCandidate,
  CallSiteResolutionDependency,
  CallSiteResolutionInvalidationResult,
  CallSiteResolutionRecord,
  SnapshotCallResolutionRow,
  CallSiteResolutionProjectionCallerInput,
  CallSiteResolutionObservationInput,
  CallSiteResolutionObservation,
  CallSiteLspResolutionResult,
  CallSiteRuleQuarantine,
  CallSiteRuleQuarantineClearEvidence,
  CallSiteRuleQuarantineClearRequest,
  CallSiteRuleQuarantineClearAudit,
  CallSiteRuleQuarantineClearResult,
  CallResolutionQuarantineClearEvidenceInput,
  CallResolutionQuarantineListResult,
  CallSiteVerificationApplyResult,
  ICallSiteResolutionsRepo,
  L3DecisionSource,
} from "./interfaces/graph-store.interfaces.js";
export {
  ProjectStatuses,
  L2NodeTypes,
  LinkTypes,
  StructuralLinkTypes,
  L3NodeTypes,
  ValidityStatuses,
  L3DecisionSources,
  CallSiteResolutionClasses,
  CallSiteVerificationStatuses,
  CallSiteResolutionObservationSources,
  CallSiteRuleQuarantineReasons,
  CALL_SITE_VERIFICATION_POLICY_VERSION,
} from "./interfaces/graph-store.interfaces.js";
export type {
  ExtractedDecision,
  NotAttachedReason,
} from "./interfaces/analyze.interfaces.js";
export {
  DecisionNodeType,
  AnalyzeResultKind,
  NotAttachedReasons,
} from "./interfaces/analyze.interfaces.js";
export type {
  HydrationResult,
  IHydrationService,
} from "./interfaces/hydration.interfaces.js";
export type {
  IGraphPersister,
  CallResolutionStats,
} from "./interfaces/graph-persister.interfaces.js";
export type {
  RemoteL2NodeSummary,
  CreateL3EventPayload,
  SyncPushEvent,
  SyncPushEventType,
  SyncPushResult,
  RemoteSyncClientConfig,
  IRemoteSyncClient,
} from "./interfaces/remote-sync.interfaces.js";
export { SyncPushEventTypes } from "./interfaces/remote-sync.interfaces.js";
export type {
  LlmClientConfig,
  ChatMessageRole,
  ChatToolCall,
  ChatMessage,
  ChatToolDefinition,
  ChatCompletionRequest,
  ChatCompletionChoice,
  ChatCompletionResult,
  ChatCompletionChunkDelta,
  ChatCompletionChunkChoice,
  ChatCompletionChunk,
  ILlmClient,
  LlmClientAvailability,
} from "./interfaces/llm-client.interfaces.js";
export {
  ChatMessageRoles,
  CHAT_TOOL_TYPE,
  ChatToolChoiceModes,
} from "./interfaces/llm-client.interfaces.js";
export {
  RiskLevels,
  EpistemicLevels,
  DynamicDependencyStatuses,
  DynamicDependencyKinds,
  DynamicEvidenceUnavailableReasons,
  DynamicEvidenceAvailabilityStates,
  BlastRadiusEdgeSources,
} from "./interfaces/impact.interfaces.js";
export type {
  RiskLevel,
  EpistemicLevel,
  DynamicDependencyStatus,
  DynamicDependencyKind,
  DynamicDependencyEvidence,
  DynamicEvidenceUnavailableReason,
  DynamicEvidenceAvailability,
  BlastRadiusEdgeSource,
  BlastRadiusEntry,
  IImpactService,
} from "./interfaces/impact.interfaces.js";
export type {
  ChangeDetectionResult,
  IChangeDetectionService,
} from "./interfaces/change-detection.interfaces.js";
export { DecisionKinds } from "./interfaces/decision-brief.interfaces.js";
export type {
  DecisionBrief,
  DecisionBriefInput,
  DecisionEvidence,
  DecisionItem,
  DecisionKind,
  FileSides,
  IDecisionBriefService,
} from "./interfaces/decision-brief.interfaces.js";
export type {
  GraphEdgeRef,
  GraphContext,
  TierBCoverageHint,
  LocalSearchResult,
  LocalQueryResult,
  LocalQueryResultL3Entry,
  QueryResultLayer,
  QueryMatchType,
  IQueryService,
  ITierBCoverageHintProvider,
} from "./interfaces/query.interfaces.js";
export { CallCertainties } from "./interfaces/call-resolution-output.interfaces.js";
export type {
  CallCertainty,
  CallResolutionSummary,
  CallResolutionImpactBreakdown,
} from "./interfaces/call-resolution-output.interfaces.js";
export { QueryResultLayers } from "./interfaces/query.interfaces.js";
export { TOPOLOGY_VERSION } from "./interfaces/topology.interfaces.js";
export type {
  TopologyNodeKind,
  TopologyCollapseMode,
  TopologyGroupSource,
  TopologyNode,
  TopologyLink,
  TopologyGroup,
  TopologyStats,
  TopologyGraph,
  TopologyExportOptions,
  TopologyBuildInput,
  ITopologyBuilder,
} from "./interfaces/topology.interfaces.js";
export {
  TopologyNodeKinds,
  TopologyCollapseModes,
  TopologyGroupSources,
} from "./interfaces/topology.interfaces.js";
export type {
  SnapshotRenderInput,
  SnapshotRenderResult,
  SnapshotMetadata,
  SnapshotVersionedPayload,
  SnapshotCapabilities,
  ISnapshotRenderer,
} from "./interfaces/snapshot.interfaces.js";
export type { HookName, HooksConfig } from "./interfaces/hooks.interfaces.js";
export {
  HookNames,
  DEFAULT_HOOKS_CONFIG,
} from "./interfaces/hooks.interfaces.js";
export type {
  TierCCommitMessageEntry,
  TierCContractSymbolEntry,
  TierCQueueEntry,
} from "./interfaces/tier-c-queue.interfaces.js";
export { TierCCandidateKinds } from "./constants/tier-c-queue.js";
export type { TierCCandidateKind } from "./constants/tier-c-queue.js";
export { decodeTierCQueue } from "./utils/tier-c-queue.js";
export type { TierCQueueDecodeResult } from "./utils/tier-c-queue.js";

export { createMockLogger, resetFactoryForTests } from "./testing/mocks.js";
export type { MockLogger } from "./testing/mocks.js";

export type { ITempFileManager } from "./interfaces/temp-file-manager.interfaces.js";

export {
  DOCUVIA_DIR_NAME,
  DOCUVIA_LOGS_DIR_NAME,
  INIT_LOG_FILE_NAME,
  CLEAN_LOG_FILE_NAME,
  STATUS_LOG_FILE_NAME,
  SYNC_LOG_FILE_NAME,
  ANALYZE_LOG_FILE_NAME,
  REVIEW_LOG_FILE_NAME,
  IMPACT_LOG_FILE_NAME,
  QUERY_LOG_FILE_NAME,
  EXPORT_TOPOLOGY_LOG_FILE_NAME,
  SNAPSHOT_LOG_FILE_NAME,
  HYDRATE_LOG_FILE_NAME,
  SYNC_KNOWLEDGE_LOG_FILE_NAME,
  LOCAL_DB_FILE_NAME,
  SYNC_STATE_FILE_NAME,
  INIT_COMMAND_LOCK_FILE_NAME,
  TIER_C_LOCK_FILE_NAME,
  HOOKS_CONFIG_FILE_NAME,
  PENDING_L3_DECISIONS_FILE_NAME,
  NODE_MODULES_DIR_NAME,
  MAX_FILE_SIZE_BYTES,
} from "./constants/paths.js";

export {
  ConfigTags,
  ProjectTypes,
  GENERAL_TAG,
  ConfigDetectionTags,
} from "./constants/discovery-tags.js";

export {
  UTF8_ENCODING,
  ENCODING_HEX,
  ENCODING_BASE64,
  HASH_ALGO_SHA256,
  HASH_ALGO_MD5,
} from "./constants/encoding.js";
export {
  GIT_DEFAULT_REMOTE_NAME,
  GitConstants,
} from "./constants/git-conventions.js";
export { SUPPORTED_LANGUAGES } from "./constants/languages.js";
export type { SupportedLanguage } from "./constants/languages.js";
export {
  TYPESCRIPT_EXTENSIONS,
  JAVASCRIPT_EXTENSIONS,
  PYTHON_EXTENSIONS,
  RUST_EXTENSIONS,
  GO_EXTENSIONS,
  JAVA_EXTENSIONS,
  C_EXTENSIONS,
  CPP_EXTENSIONS,
  RUBY_EXTENSIONS,
  PHP_EXTENSIONS,
  CSHARP_EXTENSIONS,
  RUBY_EXTENSIONLESS_BASENAMES,
  isSupportedSourceFile,
  detectLanguageForFile,
  getSupportedGlobExtensions,
  isDiscoverableSourceFile,
} from "./constants/source-files.js";
export {
  CURRENT_NODE_KEY_FORMAT_VERSION,
  NODE_KEY_SYMBOL_SEPARATOR,
  splitNodeKey,
} from "./constants/node-keys.js";
export {
  KNOWLEDGE_SNAPSHOT_FORMAT_VERSION,
  SNAPSHOT_DYNAMIC_EVIDENCE_VERSION,
  SNAPSHOT_CALL_SITES_VERSION,
  SNAPSHOT_CALL_SITES_JSONL_FILE_NAME,
  SNAPSHOT_CALL_RESOLUTIONS_VERSION,
  SNAPSHOT_CALL_RESOLUTIONS_JSONL_FILE_NAME,
  DYNAMIC_DEPENDENCY_EVIDENCE_META_KEY_PREFIX,
  SNAPSHOT_CALL_SITES_AVAILABILITY_META_KEY_PREFIX,
  SnapshotCallSiteAvailabilityStates,
  SNAPSHOT_CALL_SITE_UNAVAILABLE_REASON,
  SNAPSHOT_CALL_RESOLUTIONS_AVAILABILITY_META_KEY_PREFIX,
  SnapshotCallResolutionAvailabilityStates,
} from "./constants/knowledge-snapshot.js";
export {
  CallsProjectionCallerPolicies,
  isCallsProjectionCallerPolicy,
  DEFAULT_CALLS_PROJECTION_CALLER_POLICY,
  CALLS_PROJECTION_CALLER_POLICY_ENV,
  resolveActiveCallsProjectionCallerPolicy,
  CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX,
  SNAPSHOT_CALLS_PROJECTION_CALLER_POLICY_VERSION,
} from "./constants/calls-projection-policy.js";
export type { CallsProjectionCallerPolicy } from "./constants/calls-projection-policy.js";
export {
  FS_FLAG_EXCLUSIVE_CREATE_WRITE,
  ERRNO_EEXIST,
  ERRNO_ENOENT,
  ERRNO_EPERM,
  ERRNO_EACCES,
  ERRNO_EBUSY,
  PLATFORM_WIN32,
} from "./constants/fs.js";
export { ProcessLockTimeoutError } from "./utils/process-lock.js";
export type {
  AcquireProcessLock,
  ProcessLockOptions,
  ProcessLockHandle,
} from "./utils/process-lock.js";
export { parseSourceTrailer } from "./utils/git-trailers.js";
export { resolveTierBCoverageHint } from "./utils/tier-b-coverage.js";
export {
  aggregateCallResolution,
  callResolutionDenominator,
} from "./utils/call-resolution.js";
export type {
  HostEnvironmentSnapshot,
  INodeProcess,
} from "./interfaces/process.interfaces.js";
export { DiagnosticStatus } from "./interfaces/diagnostic.interfaces.js";
export type {
  DiagnosticResult,
  IDiagnosticRunner,
  DiagnosticStatusType,
} from "./interfaces/diagnostic.interfaces.js";
export type { IIntegrationManager } from "./interfaces/integration.interfaces.js";

export {
  CLAUDE_HOOKS_DIR,
  CURSOR_HOOKS_DIR,
  DOCUVIA_HOOK_JS_FILENAME,
  DOCUVIA_HOOK_CJS_FILENAME,
  isDocuviaGeneratedPath,
} from "./constants/hooks.js";

export type {
  SemanticCorpusManifest,
  SemanticCorpusMetrics,
  SemanticCorpusReport,
  ISemanticCorpusService,
  SemanticCorpusSample,
  SemanticCorpusLabelResult,
  SemanticCorpusLabel,
  SemanticCorpusReason,
  SemanticCorpusSplit,
} from "./interfaces/semantic-corpus.interfaces.js";
export type {
  SemanticCollectionCallSite,
  SemanticCollectionExclusion,
  SemanticCollectionGraphEdge,
  SemanticCollectionGraphNode,
  SemanticDeclarationRef,
  SemanticOracleAnswer,
  SemanticOracleOutcome,
  SemanticOracleStatus,
  SemanticSourceAuditResult,
  SemanticSplitDropReason,
  SemanticTierACandidateSet,
} from "./interfaces/semantic-corpus-collection.interfaces.js";
export { isSameLanguage } from "./utils/same-language.js";

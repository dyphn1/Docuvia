import { refreshCCallers, applyLinkChanges, BARE } from "./c-header-calls.js";
import * as path from "path";
import { PackageCallResolver } from "./package-call-resolver.js";
import {
  type ExternalIncomingLink,
  type CallSiteResolutionProjectionCallerInput,
  type ICallResolutionHypothesisService,
  type IGraphPersister,
  type IGraphStore,
  type ParsedAstFileResult,
  type CallResolutionStats,
  aggregateCallResolution,
  L2NodeTypes,
  LinkTypes,
  DocuviaError,
  ErrorCodes,
  CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX,
  CallsProjectionCallerPolicies,
  DEFAULT_CALLS_PROJECTION_CALLER_POLICY,
  type CallsProjectionCallerPolicy,
  isSameLanguage,
} from "@workspace/contracts";
import { ScopeResolver } from "./scope-resolver.js";
import {
  fileProofInventory,
  hasQ1SourceFactsExtension,
} from "../semantic/call-resolution-hypothesis-index.js";
import { isCFile, isPythonFile } from "./language-import-paths.js";
import { registerIndexedFiles, StoredNames } from "./stored-names.js";
import { indexSymbolNodes, symbolNamesOf } from "./symbol-names.js";
import { ANONYMOUS_SYMBOL_NAME } from "../constants/symbols.js";
import { buildUniqueNodeKey, buildQualifiedBaseKey } from "./node-key.js";
import {
  collectStrictCallSiteProofs,
  createFunctionNodeReference,
  exactCallerNodeForCall,
  isSha256,
  portableCallSiteKeyForCall,
  sourceContentHashForProof,
  sourceManifestFingerprint,
  type CallSiteProof,
  type FunctionNodeReference,
  type StrictCallProofExclusion,
} from "./call-resolution-graph-projection.js";

/** Mutable per-file accumulator `linkSymbolReference` increments while resolving one file's
 *  call sites (issue #221, extended by #230). `unresolved` is derived at close time (`total`
 *  minus every classified bucket) so the hot path only touches the incrementing fields. */
type CallResolutionCounters = {
  total: number;
  resolved: number;
  selfDiscarded: number;
  unresolvable: number;
  external: number;
  unknownReceiver: number;
};

function newCallResolutionCounters(): CallResolutionCounters {
  return {
    total: 0,
    resolved: 0,
    selfDiscarded: 0,
    unresolvable: 0,
    external: 0,
    unknownReceiver: 0,
  };
}

function closeCallResolutionCounters(
  counters: CallResolutionCounters,
): CallResolutionStats {
  return {
    total: counters.total,
    resolved: counters.resolved,
    selfDiscarded: counters.selfDiscarded,
    unresolvable: counters.unresolvable,
    external: counters.external,
    unknownReceiver: counters.unknownReceiver,
    unresolved:
      counters.total -
      counters.resolved -
      counters.selfDiscarded -
      counters.unresolvable -
      counters.external -
      counters.unknownReceiver,
  };
}

interface MemberCall {
  calleeName?: string;
  receiverText?: string;
  calleeKind?: "bare" | "member" | "this" | "arg-chain" | "computed";
  /** The type whose method contains the call. */
  owner?: string;
  receiverType?: string;
}

interface SymbolNode {
  id: number;
  nodeKey: string;
}

/**
 * Redistributes old `SqliteGraphRepository.persistAstGraph()`'s logic onto `IGraphStore`'s
 * named repo primitives.
 *
 * `persistLocked` runs its whole body inside `store.withTransaction()` (added specifically for
 * this class — see that method's doc comment), restoring old `persistAstGraphUnlocked`'s
 * single-`db.transaction()` all-or-nothing atomicity on top of the write-lock's serialization.
 * Previously each named repo call auto-committed on its own; at vscode-repo scale, once
 * `ScopeResolver` correctly resolved hundreds of thousands of `calls`/`extends`/`implements`
 * edges instead of silently dropping most of them, one fsync per row turned persist into a
 * practically-infinite operation (docs/cli-test-analysis/typescript-cli-benchmark.md).
 */
export class GraphPersisterService implements IGraphPersister {
  /** Names of all TypeScript and JavaScript files, which an update needs to prove a call. */
  static readonly proofInventoryKeyPrefix = "proof_inventory_v2:";
  /** Set for the run that holds the write lock. */
  private storedNames: StoredNames | undefined;

  constructor(
    private readonly hypothesisService?: ICallResolutionHypothesisService,
    private readonly callsProjectionCallerPolicy: CallsProjectionCallerPolicy = DEFAULT_CALLS_PROJECTION_CALLER_POLICY,
  ) {}

  public async persist(
    input: Parameters<IGraphPersister["persist"]>[0],
  ): Promise<{
    updatedCount: number;
    callResolution?: CallResolutionStats;
    callResolutionByFile?: Record<string, CallResolutionStats>;
    strictCallProofExclusions?: readonly StrictCallProofExclusion[];
  }> {
    const {
      store,
      workspaceRoot,
      projectId,
      parsedResults,
      tags,
      sourceIndexComplete,
    } = input;

    return store.withWriteLock(() => {
      const batch = refreshCCallers(
        store,
        workspaceRoot,
        projectId,
        parsedResults,
        sourceIndexComplete === true,
      );
      return this.persistLocked(
        store,
        workspaceRoot,
        projectId,
        parsedResults,
        tags,
        sourceIndexComplete === true,
        batch,
        input.proofInputs,
        input.proofPaths,
      );
    });
  }

  /**
   * Core of `persist()`, run inside `store.withWriteLock()`. The whole body runs inside
   * `store.withTransaction()` (one BEGIN/COMMIT instead of one autocommit per `insertNode`/
   * `insertLink` call) — restores the old `db.transaction()`-wrapped behavior this class's own
   * class-level doc comment flags as a known gap, now load-bearing: at vscode-repo scale, one
   * fsync per row made a full persist practically never finish (see `IGraphStore.withTransaction`'s
   * doc comment).
   */
  private persistLocked(
    store: IGraphStore,
    workspaceRoot: string,
    projectId: number,
    parsedResults: ParsedAstFileResult[],
    tags: string[],
    sourceIndexComplete: boolean,
    headerFiles: ReturnType<typeof refreshCCallers>,
    proofInputs?: ParsedAstFileResult[],
    proofPaths?: readonly string[],
  ): {
    updatedCount: number;
    callResolution?: CallResolutionStats;
    callResolutionByFile?: Record<string, CallResolutionStats>;
    strictCallProofExclusions?: readonly StrictCallProofExclusion[];
  } {
    return store.withTransaction(() => {
      this.storedNames = new StoredNames(store);
      const resolver = new ScopeResolver(
        workspaceRoot,
        undefined,
        sourceIndexComplete ? undefined : this.storedNames,
        !sourceIndexComplete && !proofInputs,
      );
      this.registerResolverFiles(resolver, parsedResults);
      resolver.registerHeaderCalls(headerFiles);

      if (!sourceIndexComplete) {
        registerIndexedFiles(store, resolver, parsedResults);
      }

      // #508 Phase 3 D9: incoming edges from files outside this batch point at node ids the
      // per-file replace below is about to delete. Capture them by node_key first and re-attach
      // them after the re-insert, or every unchanged dependent of a re-parsed file is lost.
      const externalIncoming = store.graph.getExternalIncomingLinks(
        parsedResults.map((result) => result.file),
      );

      const fileIdMap = new Map<string, number>();
      // Per-file map of symbol name -> l2_nodes.id, so calls/implements/extends can link to the
      // actual function/class node instead of collapsing to a file-to-file edge.
      const symbolIdMap = new Map<string, Map<string, number>>();
      const functionNodeRefsByFile = new Map<string, FunctionNodeReference[]>();

      // Issue #221: per-file Tier A call-site resolution counters, aggregated for the caller
      // (the orchestration layer stamps them into docuvia_meta / the analyze log).
      const callResolutionByFile: Record<string, CallResolutionStats> = {};

      this.upsertTags(store, tags);
      // Suspends l2_nodes_fts's sync triggers for the duration of this per-file insert/delete
      // loop (see `IGraphStore.withFtsSyncSuspended`'s doc comment) -- without it, per-row FTS5
      // tokenization across 293k+ nodes was the other half (alongside the missing transaction
      // wrap) of why a vscode-scale persist's WAL grew unboundedly and eventually failed with
      // SQLite's own "disk I/O error".
      store.graph.withFtsSyncSuspended(() => {
        this.persistFileAndSymbolNodes(
          store,
          projectId,
          parsedResults,
          tags,
          fileIdMap,
          symbolIdMap,
          functionNodeRefsByFile,
          this.callsProjectionCallerPolicy,
        );
      });
      // Before linking, which follows what unchanged files pass on from the changed ones (#680).
      this.reattachExternalIncomingLinks(store, externalIncoming);
      applyLinkChanges(store, headerFiles.changes);
      const updatedCount = this.linkParsedResults(
        store,
        resolver,
        projectId,
        parsedResults,
        fileIdMap,
        symbolIdMap,
        functionNodeRefsByFile,
        this.callsProjectionCallerPolicy,
        callResolutionByFile,
        headerFiles.uses,
      );
      headerFiles.save?.();
      const strictCallProofExclusions = this.persistStrictCallSiteProofs(
        store,
        projectId,
        parsedResults,
        sourceIndexComplete,
        fileIdMap,
        symbolIdMap,
        functionNodeRefsByFile,
        resolver,
        this.callsProjectionCallerPolicy,
        proofInputs,
        proofPaths,
      );
      store.l3?.reattachDetached?.();
      if (sourceIndexComplete) {
        store.meta.set(
          `${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}${projectId}`,
          this.callsProjectionCallerPolicy,
        );
      }

      const files = Object.keys(callResolutionByFile);
      const callResolution =
        files.length > 0
          ? aggregateCallResolution(callResolutionByFile)
          : undefined;

      return {
        updatedCount,
        callResolution,
        callResolutionByFile,
        strictCallProofExclusions,
      };
    });
  }

  /**
   * Issue #508 Phase 3 (D9): re-attaches incoming edges from files outside the batch to the
   * re-inserted nodes by `node_key` (the identity PLAT-007 already relies on for Tier B). A key
   * that no longer resolves means the symbol was removed or renamed, so its edge is correctly
   * dropped. Sources are outside the batch, so the linking pass never inserted the same edge.
   */
  private reattachExternalIncomingLinks(
    store: IGraphStore,
    links: readonly ExternalIncomingLink[],
  ): void {
    for (const link of links) {
      const targetNodeId = store.graph.findNodeIdByNodeKey(link.targetNodeKey);
      if (targetNodeId === undefined) continue;
      store.graph.insertLink({
        sourceNodeId: link.sourceNodeId,
        targetNodeId,
        linkType: link.linkType,
      });
    }
  }

  /** Registers every parsed file's imports/locals with the resolver up front, so cross-file
   *  call/implements/extends resolution below can see the whole batch, not just files processed
   *  so far. */
  private registerResolverFiles(
    resolver: ScopeResolver,
    parsedResults: ParsedAstFileResult[],
  ): void {
    for (const result of parsedResults) {
      const { all, exact } = symbolNamesOf(result);
      resolver.registerFile(
        result.file,
        (result.data.imports || []).filter(
          (descriptor) => !descriptor.isCombinedDefaultImport,
        ),
        [],
        all,
        exact,
      );
      resolver.registerExportAliases(result.file, result.data.reexports);
    }
  }

  private upsertTags(store: IGraphStore, tags: string[]): void {
    for (const tag of tags) {
      store.tags.upsertTag(tag);
    }
  }

  /** Inserts a file node (plus its function/class symbol nodes) for every parsed result,
   *  populating `fileIdMap`/`symbolIdMap` for the linking pass below. */
  private persistFileAndSymbolNodes(
    store: IGraphStore,
    projectId: number,
    parsedResults: ParsedAstFileResult[],
    tags: string[],
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    functionNodeRefsByFile: Map<string, FunctionNodeReference[]>,
    callerPolicy: CallsProjectionCallerPolicy,
  ): void {
    for (const result of parsedResults) {
      // Current per-site decisions are file-version scoped: retire them with the old symbols
      // before inserting the freshly parsed graph. Append-only observations remain available.
      store.callSiteResolutions?.deleteForFile(projectId, result.file);

      // Delete any stale nodes (and their links, both directions, and tag-links) for this path
      // so a re-parsed file's old graph state doesn't linger. External incoming edges were
      // captured by node_key in persistLocked and are re-attached after linking (#508 D9).
      store.graph.deleteNodesForPath(result.file);

      // Same delete-then-reinsert-on-reparse symmetry as l2_nodes above, for the raw call-site
      // positions Tier B's forward resolution pass (issue #11 plan A, Slice 3) seeds itself
      // from -- ast_call_sites holds one row per call site regardless of whether ScopeResolver
      // below manages to resolve it locally (see 0008_ast_call_sites.sql's header comment).
      store.callSites.deleteForFile(projectId, result.file);
      store.callSites.insertMany(
        projectId,
        result.file,
        (result.data.calls ?? []).map((c) => ({
          targetFunction: c.targetFunction,
          startLine: c.startLine,
          startColumn: c.startColumn,
          calleeName: c.calleeName,
          receiverText: c.receiverText,
          calleeKind: c.calleeKind,
        })),
      );

      const fileId = store.graph.insertNode({
        projectId,
        name: result.file,
        type: L2NodeTypes.MODULE,
        description: "",
        pathPatterns: [result.file],
        nodeKey: result.file,
        contentHash: result.hash,
      });
      fileIdMap.set(result.file, fileId);
      const symbolNodes: SymbolNode[] = [];
      const functionNodeRefs: FunctionNodeReference[] = [];
      functionNodeRefsByFile.set(result.file, functionNodeRefs);

      this.linkFileToTags(store, fileId, tags);

      // Two symbols in the same file can share a name (multiple truly-anonymous callbacks all
      // named "anonymous" by resolveCallableName(), overloaded functions, same-named methods on
      // different classes, chained/nested callbacks sharing a start line, ...). node_key is
      // `${file}#${name}` and UNIQUE(project_id, node_key), so a second insert under an
      // already-used key would throw. Disambiguate only on actual collision, preferring the
      // symbol's start line (readable, usually enough) and falling back to a counter for the
      // rare case where even that repeats (e.g. `x.map(() => {}).filter(() => {})` on one line) —
      // guaranteed unique, so the common non-colliding case keeps its plain `file#name` key.
      const usedNodeKeys = new Set<string>([result.file]);
      this.insertFunctionNodes(
        store,
        projectId,
        result,
        fileId,
        symbolNodes,
        usedNodeKeys,
        functionNodeRefs,
      );
      this.insertClassNodes(
        store,
        projectId,
        result,
        fileId,
        symbolNodes,
        usedNodeKeys,
      );
      this.insertVariableNodes(
        store,
        projectId,
        result,
        fileId,
        symbolNodes,
        usedNodeKeys,
      );
      const symbolsForFile = indexSymbolNodes(symbolNodes);
      symbolIdMap.set(result.file, symbolsForFile);
      if (callerPolicy === CallsProjectionCallerPolicies.EXACT_ENCLOSING_V2) {
        this.linkLexicalFunctionContainment(
          store,
          symbolsForFile,
          functionNodeRefs,
        );
      }
    }
  }

  /**
   * Persists exact-caller-v2 lexical context separately from file ownership. Nested functions use
   * `lexical_parent`; a function without an enclosing function span uses `lexical_owner` when the
   * parser identifies a class/struct owner. The owner edge is terminal for impact. Every symbol
   * keeps its file `contains` edge, and equal or crossing spans stay unlinked because caller
   * projection falls back to the file for ties.
   */
  private linkLexicalFunctionContainment(
    store: IGraphStore,
    symbolsForFile: ReadonlyMap<string, number>,
    functionNodes: readonly FunctionNodeReference[],
  ): void {
    for (const child of functionNodes) {
      if (child.graphNodeId === undefined) continue;
      const enclosingFunctions = functionNodes.filter(
        (candidate) =>
          candidate !== child &&
          candidate.graphNodeId !== undefined &&
          candidate.startLine <= child.startLine &&
          candidate.endLine >= child.endLine &&
          (candidate.startLine < child.startLine ||
            candidate.endLine > child.endLine),
      );
      if (enclosingFunctions.length > 0) {
        const smallestSpan = Math.min(
          ...enclosingFunctions.map(
            (candidate) => candidate.endLine - candidate.startLine,
          ),
        );
        const innermost = enclosingFunctions.filter(
          (candidate) =>
            candidate.endLine - candidate.startLine === smallestSpan,
        );
        const [parent] = innermost;
        if (innermost.length === 1 && parent?.graphNodeId !== undefined) {
          store.graph.insertLink({
            sourceNodeId: parent.graphNodeId,
            targetNodeId: child.graphNodeId,
            linkType: LinkTypes.LEXICAL_PARENT,
          });
        }
        continue;
      }

      // A class/struct member function or field initializer has no enclosing function span.
      // Attach it to its owner when known; ordinary top-level functions remain file children.
      if (child.containerName === undefined) continue;
      const classId = symbolsForFile.get(child.containerName);
      if (classId === undefined) continue;
      store.graph.insertLink({
        sourceNodeId: classId,
        targetNodeId: child.graphNodeId,
        linkType: LinkTypes.LEXICAL_OWNER,
      });
    }
  }

  private linkFileToTags(
    store: IGraphStore,
    fileId: number,
    tags: string[],
  ): void {
    for (const tag of tags) {
      const tagId = store.tags.getIdByName(tag);
      if (tagId !== undefined) store.tags.linkNodeToTag(fileId, tagId);
    }
  }

  private insertFunctionNodes(
    store: IGraphStore,
    projectId: number,
    result: ParsedAstFileResult,
    fileId: number,
    symbolNodes: SymbolNode[],
    usedNodeKeys: Set<string>,
    functionNodeRefs: FunctionNodeReference[],
  ): void {
    for (const fn of result.data.functions ?? []) {
      const nodeKey = buildUniqueNodeKey(
        usedNodeKeys,
        buildQualifiedBaseKey(result.file, fn.name, fn.containerName),
        fn.startLine,
      );
      usedNodeKeys.add(nodeKey);
      const fnId = store.graph.insertNode({
        projectId,
        name: fn.name,
        type: L2NodeTypes.MODULE,
        description: "",
        pathPatterns: [result.file],
        nodeKey,
        contentHash: fn.contentHash,
      });
      functionNodeRefs.push(
        createFunctionNodeReference(result, fn, nodeKey, fnId),
      );
      symbolNodes.push({ id: fnId, nodeKey });
      store.graph.insertLink({
        sourceNodeId: fileId,
        targetNodeId: fnId,
        linkType: LinkTypes.CONTAINS,
      });
    }
  }

  private insertClassNodes(
    store: IGraphStore,
    projectId: number,
    result: ParsedAstFileResult,
    fileId: number,
    symbolNodes: SymbolNode[],
    usedNodeKeys: Set<string>,
  ): void {
    for (const cls of result.data.classes ?? []) {
      const nodeKey = buildUniqueNodeKey(
        usedNodeKeys,
        `${result.file}#${cls.name}`,
        cls.startLine,
      );
      usedNodeKeys.add(nodeKey);
      const clsId = store.graph.insertNode({
        projectId,
        name: cls.name,
        type: L2NodeTypes.MODULE,
        description: "",
        pathPatterns: [result.file],
        nodeKey,
        contentHash: cls.contentHash,
      });
      symbolNodes.push({ id: clsId, nodeKey });
      store.graph.insertLink({
        sourceNodeId: fileId,
        targetNodeId: clsId,
        linkType: LinkTypes.CONTAINS,
      });
    }
  }

  /** Issue #192 gap 1: exported `const X = ...` declarations become symbol nodes (same
   *  MODULE type + `${file}#${name}` key convention as functions/classes -- identity is carried
   *  entirely by the key, so no new node type is needed) so impact/query can resolve them. */
  private insertVariableNodes(
    store: IGraphStore,
    projectId: number,
    result: ParsedAstFileResult,
    fileId: number,
    symbolNodes: SymbolNode[],
    usedNodeKeys: Set<string>,
  ): void {
    for (const variable of result.data.variables ?? []) {
      const nodeKey = buildUniqueNodeKey(
        usedNodeKeys,
        `${result.file}#${variable.name}`,
        variable.startLine,
      );
      usedNodeKeys.add(nodeKey);
      const variableId = store.graph.insertNode({
        projectId,
        name: variable.name,
        type: L2NodeTypes.MODULE,
        description: "",
        pathPatterns: [result.file],
        nodeKey,
        contentHash: variable.contentHash,
      });
      symbolNodes.push({ id: variableId, nodeKey });
      store.graph.insertLink({
        sourceNodeId: fileId,
        targetNodeId: variableId,
        linkType: LinkTypes.CONTAINS,
      });
    }
  }

  /** Links calls/implements/extends edges for every parsed result and upserts its file row.
   *  Returns the number of files processed (matches old `updatedCount` semantics). */
  private linkParsedResults(
    store: IGraphStore,
    resolver: ScopeResolver,
    projectId: number,
    parsedResults: ParsedAstFileResult[],
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    functionNodeRefsByFile: Map<string, FunctionNodeReference[]>,
    callerPolicy: CallsProjectionCallerPolicy,
    callResolutionByFile: Record<string, CallResolutionStats>,
    evidence: ReturnType<typeof refreshCCallers>["uses"],
  ): number {
    let updatedCount = 0;

    for (const result of parsedResults) {
      const sourceFileId = fileIdMap.get(result.file)!;

      const counters = newCallResolutionCounters();
      this.linkParsedResultRelations(
        store,
        resolver,
        result,
        sourceFileId,
        fileIdMap,
        symbolIdMap,
        functionNodeRefsByFile.get(result.file) ?? [],
        callerPolicy,
        counters,
        evidence.get(result.file)?.callers,
      );
      if (counters.total > 0) {
        callResolutionByFile[result.file] =
          closeCallResolutionCounters(counters);
      }

      store.files.upsertFile({
        projectId,
        filePath: result.file,
        contentHash: result.hash,
      });
      updatedCount++;
    }

    return updatedCount;
  }

  /** Persists source-bound Q1/Q2/Q3 proofs for a complete source index. Every call edge starts
   *  under the active caller policy; the per-site projection replaces a proved target and then
   *  restores unproven sites under that same policy inside the transaction. */
  private persistStrictCallSiteProofs(
    store: IGraphStore,
    projectId: number,
    parsedResults: ParsedAstFileResult[],
    sourceIndexComplete: boolean,
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    functionNodeRefsByFile: Map<string, FunctionNodeReference[]>,
    resolver: ScopeResolver,
    callerPolicy: CallsProjectionCallerPolicy,
    proofInputs?: ParsedAstFileResult[],
    proofPaths?: readonly string[],
  ): StrictCallProofExclusion[] {
    const repo = store.callSiteResolutions;
    const service = this.hypothesisService;
    const inventory = updateProofCounts(
      store,
      projectId,
      parsedResults,
      sourceIndexComplete,
    );
    if (!inventory) return [];
    const sources = parsedResults.concat(proofInputs || []);
    if (
      !repo ||
      !service ||
      (!sourceIndexComplete && !proofInputs) ||
      sources.some((result) => !isSha256(sourceContentHashForProof(result)))
    ) {
      return [];
    }

    const workspaceIndex = proofIndex(
      service,
      store,
      sources,
      sourceIndexComplete,
      proofInputs,
      proofPaths,
      inventory,
    );
    for (const result of sources.slice(parsedResults.length)) {
      functionNodeRefsByFile.set(
        result.file,
        existingFunctionRefs(store, result),
      );
    }
    const nodeKeyById = projectionNames(
      store,
      parsedResults,
      sourceIndexComplete,
    );
    const exclusions: StrictCallProofExclusion[] = [];
    for (const result of parsedResults) {
      exclusions.push(
        ...this.persistStrictCallSiteProofsForFile(
          store,
          repo,
          service,
          projectId,
          result,
          workspaceIndex,
          functionNodeRefsByFile,
          fileIdMap,
          symbolIdMap,
          nodeKeyById,
          resolver,
          callerPolicy,
        ),
      );
    }
    return exclusions;
  }

  private persistStrictCallSiteProofsForFile(
    store: IGraphStore,
    repo: NonNullable<IGraphStore["callSiteResolutions"]>,
    service: ICallResolutionHypothesisService,
    projectId: number,
    result: ParsedAstFileResult,
    workspaceIndex: ReturnType<
      ICallResolutionHypothesisService["indexWorkspace"]
    >,
    functionNodeRefsByFile: Map<string, FunctionNodeReference[]>,
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    nodeKeyById: ReadonlyMap<number, string>,
    resolver: ScopeResolver,
    callerPolicy: CallsProjectionCallerPolicy,
  ): StrictCallProofExclusion[] {
    const collection = collectStrictCallSiteProofs({
      service,
      workspaceIndex,
      result,
      functionNodes: functionNodeRefsByFile.get(result.file) ?? [],
      functionNodesByFile: functionNodeRefsByFile,
    });
    const { proofs } = collection;
    if (proofs.length === 0) return [...collection.exclusions];

    const sourceFileId = fileIdMap.get(result.file)!;
    const projectionCallers = this.projectionCallersForProofs(
      result,
      proofs,
      sourceFileId,
      symbolIdMap.get(result.file),
      nodeKeyById,
      functionNodeRefsByFile.get(result.file) ?? [],
      callerPolicy,
    );
    repo.replaceForFile(
      projectId,
      result.file,
      proofs.map(({ resolution }) => resolution),
      projectionCallers,
    );
    for (const proof of proofs) {
      repo.appendObservation(projectId, proof.strictObservation);
    }

    const provenKeys = new Set(proofs.map(({ callSiteKey }) => callSiteKey));
    this.restoreUnprovenCallsForCallerPolicy(
      store,
      resolver,
      result,
      sourceFileId,
      symbolIdMap.get(result.file),
      fileIdMap,
      symbolIdMap,
      provenKeys,
      functionNodeRefsByFile.get(result.file) ?? [],
      callerPolicy,
    );
    return [...collection.exclusions];
  }

  private restoreUnprovenCallsForCallerPolicy(
    store: IGraphStore,
    resolver: ScopeResolver,
    result: ParsedAstFileResult,
    sourceFileId: number | undefined,
    sourceSymbols: Map<string, number> | undefined,
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    provenCallSiteKeys: ReadonlySet<string>,
    functionNodes: readonly FunctionNodeReference[],
    callerPolicy: CallsProjectionCallerPolicy,
  ): void {
    if (!sourceFileId) return;
    const linked = new Set<string>();
    const restored = new Set<number>();
    for (const call of result.data.calls ?? []) {
      const callSiteKey = portableCallSiteKeyForCall(result, call);
      if (callSiteKey && provenCallSiteKeys.has(callSiteKey)) continue;

      const projectionCaller = this.resolveCallsProjectionCaller(
        callerPolicy,
        result,
        call,
        functionNodes,
        sourceSymbols,
        sourceFileId,
      );
      // A site without a proof can share the edge already projected by another site.
      const caller = projectionCaller.nodeId;
      if (!restored.has(caller)) {
        restored.add(caller);
        for (const edge of store.graph.getOutgoingRelations(caller)) {
          if (edge.linkType === LinkTypes.CALLS)
            linked.add(JSON.stringify([caller, edge.id]));
        }
      }
      this.linkSymbolReference(
        store,
        resolver,
        result.file,
        sourceFileId,
        sourceSymbols,
        fileIdMap,
        symbolIdMap,
        call.sourceFunction,
        call.targetFunction,
        LinkTypes.CALLS,
        false,
        undefined,
        {
          calleeName: call.calleeName,
          receiverText: call.receiverText,
          calleeKind: call.calleeKind,
          receiverType: call.receiverType,
          owner: ownerAt(call.startLine, functionNodes),
        },
        projectionCaller.nodeId,
        linked,
      );
    }
  }

  private projectionCallersForProofs(
    result: ParsedAstFileResult,
    proofs: readonly CallSiteProof[],
    sourceFileId: number,
    sourceSymbols: Map<string, number> | undefined,
    nodeKeyById: ReadonlyMap<number, string>,
    functionNodes: readonly FunctionNodeReference[],
    callerPolicy: CallsProjectionCallerPolicy,
  ): CallSiteResolutionProjectionCallerInput[] {
    const callBySiteKey = new Map(
      (result.data.calls ?? []).flatMap((call) => {
        const callSiteKey = portableCallSiteKeyForCall(result, call);
        return callSiteKey ? [[callSiteKey, call] as const] : [];
      }),
    );
    return proofs.map(({ callSiteKey }) => {
      const call = callBySiteKey.get(callSiteKey);
      if (!call) {
        throw new DocuviaError(
          ErrorCodes.CALL_RESOLUTION_PROJECTION_SOURCE_MISSING,
          `Strict proof call site ${callSiteKey} has no parsed call`,
        );
      }
      const caller = this.resolveCallsProjectionCaller(
        callerPolicy,
        result,
        call,
        functionNodes,
        sourceSymbols,
        sourceFileId,
        nodeKeyById,
      );
      const callerNodeKey = caller.nodeKey ?? nodeKeyById.get(caller.nodeId);
      if (!callerNodeKey) {
        throw new DocuviaError(
          ErrorCodes.CALL_RESOLUTION_PROJECTION_SOURCE_MISSING,
          `Calls projection caller node ${caller.nodeId} has no portable key`,
        );
      }
      return { callSiteKey, callerNodeKey };
    });
  }

  private linkParsedResultRelations(
    store: IGraphStore,
    resolver: ScopeResolver,
    result: ParsedAstFileResult,
    sourceFileId: number,
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    functionNodes: readonly FunctionNodeReference[],
    callerPolicy: CallsProjectionCallerPolicy,
    counters: CallResolutionCounters,
    callers?: [string, string][],
  ): void {
    const sourceSymbols = symbolIdMap.get(result.file);
    const linked = scriptCallEdges(result.file);
    const record = recordCCallers(
      result.file,
      resolver,
      functionNodes,
      callers,
    );
    for (const call of result.data.calls ?? []) {
      const projectionCaller = this.resolveCallsProjectionCaller(
        callerPolicy,
        result,
        call,
        functionNodes,
        sourceSymbols,
        sourceFileId,
      );
      record?.(call, projectionCaller.nodeId);
      this.linkSymbolReference(
        store,
        resolver,
        result.file,
        sourceFileId,
        sourceSymbols,
        fileIdMap,
        symbolIdMap,
        call.sourceFunction,
        call.targetFunction,
        LinkTypes.CALLS,
        false,
        counters,
        {
          calleeName: call.calleeName,
          receiverText: call.receiverText,
          calleeKind: call.calleeKind,
          receiverType: call.receiverType,
          owner: ownerAt(call.startLine, functionNodes),
        },
        projectionCaller.nodeId,
        linked,
      );
    }
    for (const impl of result.data.implements ?? []) {
      this.linkSymbolReference(
        store,
        resolver,
        result.file,
        sourceFileId,
        sourceSymbols,
        fileIdMap,
        symbolIdMap,
        impl.sourceClass,
        impl.targetInterface,
        LinkTypes.IMPLEMENTS,
        mayGuessBaseType(
          resolver,
          result.file,
          impl.targetInterface,
          impl.sourceClass,
        ),
      );
    }
    for (const ext of result.data.extends ?? []) {
      this.linkSymbolReference(
        store,
        resolver,
        result.file,
        sourceFileId,
        sourceSymbols,
        fileIdMap,
        symbolIdMap,
        ext.sourceClass,
        ext.targetClass,
        LinkTypes.EXTENDS,
        mayGuessBaseType(
          resolver,
          result.file,
          ext.targetClass,
          ext.sourceClass,
        ),
      );
    }
    for (const spawn of result.data.workerSpawns ?? []) {
      this.linkWorkerSpawn(
        store,
        resolver,
        result.file,
        sourceFileId,
        sourceSymbols,
        fileIdMap,
        symbolIdMap,
        spawn.sourceFunction,
        spawn.targetPath,
      );
    }
    this.linkReexports(
      store,
      resolver,
      result,
      sourceFileId,
      fileIdMap,
      symbolIdMap,
    );
  }

  private resolveCallsProjectionCaller(
    policy: CallsProjectionCallerPolicy,
    result: ParsedAstFileResult,
    call: NonNullable<ParsedAstFileResult["data"]["calls"]>[number],
    functionNodes: readonly FunctionNodeReference[],
    sourceSymbols: Map<string, number> | undefined,
    sourceFileId: number,
    nodeKeyById?: ReadonlyMap<number, string>,
  ): { readonly nodeId: number; readonly nodeKey?: string } {
    if (
      policy === CallsProjectionCallerPolicies.EXACT_ENCLOSING_V1 ||
      policy === CallsProjectionCallerPolicies.EXACT_ENCLOSING_V2
    ) {
      const caller = exactCallerNodeForCall(result, call, functionNodes);
      return {
        nodeId: caller.graphNodeId ?? sourceFileId,
        nodeKey: caller.nodeKey,
      };
    }

    const nodeId =
      namedCallerOf(call, functionNodes)?.graphNodeId ??
      this.resolveSourceNodeId(
        sourceSymbols,
        call.sourceFunction,
        sourceFileId,
      );
    return { nodeId, nodeKey: nodeKeyById?.get(nodeId) };
  }

  /** Issue #192 gap 2: a barrel re-export (`export { X } from "../deep/util"`) is a real
   *  file-level dependency -- the barrel breaks if its source moves, even though it has no call
   *  sites. Resolves the descriptor through the ScopeResolver (whose re-export chaining lands on
   *  the defining file) and inserts a `depends_on` edge from the barrel's FILE node. */
  private linkReexports(
    store: IGraphStore,
    resolver: ScopeResolver,
    result: ParsedAstFileResult,
    sourceFileId: number,
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
  ): void {
    for (const imp of result.data.imports ?? []) {
      if (!imp.viaReexport && !isCFile(result.file)) continue;
      this.linkReexport(
        store,
        resolver,
        result.file,
        sourceFileId,
        fileIdMap,
        symbolIdMap,
        imp.localName,
        imp.viaReexport ? LinkTypes.DEPENDS_ON : LinkTypes.IMPORTS,
      );
    }
  }

  private linkReexport(
    store: IGraphStore,
    resolver: ScopeResolver,
    sourceFile: string,
    sourceFileId: number,
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    localName: string,
    linkType: string,
  ): void {
    const resolved =
      linkType === LinkTypes.IMPORTS
        ? resolver.resolveImport(sourceFile.replace(/\\/g, "/"), localName)
        : resolver.resolveCall(sourceFile, localName);
    if (!resolved) return;
    const targetNodeId = this.resolveTargetNodeId(
      store,
      fileIdMap,
      symbolIdMap,
      resolved.targetFile,
      resolved.targetSymbol,
    );
    if (!targetNodeId || targetNodeId === sourceFileId) return;
    store.graph.insertLink({
      sourceNodeId: sourceFileId,
      targetNodeId,
      linkType,
    });
  }

  /** Resolves one `new Worker(<path>)` spawn site (TS/JS only — see `ast-worker.ts`'s
   *  `collectWorkerSpawns`) to its target file and, if resolved, inserts a `DEPENDS_ON` edge from
   *  the spawning function/file to the spawned worker script's file node. Mirrors
   *  `linkSymbolReference`'s shape, but resolves by relative file path
   *  (`ScopeResolver.resolveWorkerSpawnPath`) rather than by imported symbol name — a
   *  `new Worker(...)` call names a script file to run in a new thread, not an imported
   *  binding, so the target is always the whole file node (`targetFile` doubles as the
   *  `targetSymbol` argument to `resolveTargetNodeId`, hitting its file-node fallback). */
  private linkWorkerSpawn(
    store: IGraphStore,
    resolver: ScopeResolver,
    sourceFile: string,
    sourceFileId: number,
    sourceSymbols: Map<string, number> | undefined,
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    sourceFunctionName: string | undefined,
    targetPath: string,
  ): void {
    const targetFile = resolver.resolveWorkerSpawnPath(sourceFile, targetPath);
    if (!targetFile) return;

    const targetNodeId = this.resolveTargetNodeId(
      store,
      fileIdMap,
      symbolIdMap,
      targetFile,
      targetFile,
    );
    if (!targetNodeId) return;

    const sourceNodeId = this.resolveSourceNodeId(
      sourceSymbols,
      sourceFunctionName,
      sourceFileId,
    );

    if (targetNodeId !== sourceNodeId) {
      store.graph.insertLink({
        sourceNodeId,
        targetNodeId,
        linkType: LinkTypes.DEPENDS_ON,
      });
    }
  }

  /** Issue #192: a call site is structurally unresolvable by name matching when its shape has
   *  no statically nameable callee — an invocation-result receiver (`expect(x).toEqual`,
   *  `'arg-chain'`), computed access (`obj[expr]()`, `'computed'`), or (pre-0012 rows /
   *  unknown shapes) raw text carrying call parentheses. */
  private isUnresolvableCallShape(
    targetFunctionOrClass: string,
    memberCall?: {
      calleeKind?: "bare" | "member" | "this" | "arg-chain" | "computed";
    },
  ): boolean {
    const calleeKind = memberCall?.calleeKind;
    return (
      calleeKind === "arg-chain" ||
      calleeKind === "computed" ||
      (!calleeKind && targetFunctionOrClass.includes("("))
    );
  }

  private callTargets(
    resolver: ScopeResolver,
    sourceFile: string,
    targetFunctionOrClass: string,
    linkType: string,
    memberCall?: MemberCall,
  ) {
    return linkType === LinkTypes.CALLS &&
      sourceFile.endsWith(GO_FILE_EXTENSION)
      ? resolver.resolveGoCalls(
          sourceFile,
          memberCall?.receiverText ?? "",
          memberCall?.calleeName ?? targetFunctionOrClass,
          memberCall?.receiverType,
          true,
        )
      : [
          this.resolveCallTarget(
            resolver,
            sourceFile,
            targetFunctionOrClass,
            memberCall,
          ),
        ];
  }

  /** Member/this-shaped calls resolve through `resolveMemberCall` (receiver-aware); every other
   *  shape takes the classic bare-name `resolveCall`. Returns null when neither matches --
   *  still an unresolved site, never a guess.
   *
   *  Issue #230: member/this shapes no longer fall through to `resolveCall`. That fallback
   *  passed the *whole dotted callee text* (`"service.doSomething"`) to a matcher that only ever
   *  compares bare names, so it could not match anything -- dead code, measured across 13,884
   *  member/this sites on this repo. It is not re-pointed at `calleeName` instead: a bare
   *  project-wide match on a terminal method name is precisely the `Add`/`Close` false-edge
   *  hazard `useNameFallback`'s doc comment keeps off calls, and this graph's ~99% edge precision
   *  is the asset worth protecting. */
  private resolveCallTarget(
    resolver: ScopeResolver,
    sourceFile: string,
    targetFunctionOrClass: string,
    memberCall?: MemberCall,
  ): { targetFile: string; targetSymbol: string } | null {
    const calleeKind = memberCall?.calleeKind;
    if (
      (calleeKind === "member" || calleeKind === "this") &&
      memberCall?.calleeName &&
      memberCall.receiverText
    ) {
      return resolver.resolveMemberCall(
        sourceFile,
        memberCall.receiverText,
        memberCall.calleeName,
        {
          owner: memberCall.owner,
          type: memberCall.receiverType,
          isValue: !targetFunctionOrClass.endsWith(
            `::${memberCall.calleeName}`,
          ),
        },
      );
    }
    return resolver.resolveCall(sourceFile, targetFunctionOrClass);
  }

  /**
   * Issue #230: classifies an *unresolved* call site as a structural limit rather than a
   * resolution failure, so health rates measure resolver quality instead of how much of the
   * analyzed repo is test code. Returns the counter to charge, or null to leave the site
   * genuinely `unresolved`.
   *
   * Order matters: externality is proven from the binding first (a `node_modules` receiver is
   * external whether or not its declaration is visible), and only receivers with no binding and
   * no local declaration fall through to `unknownReceiver`.
   */
  private classifyUnresolvedCall(
    resolver: ScopeResolver,
    sourceFile: string,
    targetFunctionOrClass: string,
    memberCall?: MemberCall,
  ): "external" | "unknownReceiver" | null {
    const receiver =
      memberCall?.calleeKind === "member" ? memberCall.receiverText : undefined;
    // A member call's origin is decided by its receiver; a bare call's, by the callee itself.
    if (
      resolver.isExternalBinding(sourceFile, receiver ?? targetFunctionOrClass)
    ) {
      return "external";
    }
    // `this`/`super` receivers are deliberately not classified here: a missed `this.method()`
    // means the method lives in a base class elsewhere, which is a real gap, not a limit.
    if (receiver)
      return this.classifyUnresolvedReceiver(resolver, sourceFile, receiver);
    if (memberCall?.calleeKind !== "bare") return null;
    return this.classifyUnresolvedBareCallee(
      resolver,
      sourceFile,
      targetFunctionOrClass,
    );
  }

  /** A member receiver that is neither imported nor declared in the calling file has no
   *  statically knowable type — see `CallResolutionStats.unknownReceiver`. */
  private classifyUnresolvedReceiver(
    resolver: ScopeResolver,
    sourceFile: string,
    receiver: string,
  ): "unknownReceiver" | null {
    const visible =
      resolver.hasBinding(sourceFile, receiver) ||
      resolver.declaresLocal(sourceFile, receiver);
    return visible ? null : "unknownReceiver";
  }

  /** A bare callee with neither an import binding nor a local declaration is a language-level
   *  ambient global (`require`, `String`) or a runner-injected one (`describe`, `it` under
   *  vitest's globals mode). Nothing in the project could ever own a node for it. */
  private classifyUnresolvedBareCallee(
    resolver: ScopeResolver,
    sourceFile: string,
    calleeName: string,
  ): "external" | null {
    const visible =
      resolver.hasBinding(sourceFile, calleeName) ||
      resolver.declaresLocal(sourceFile, calleeName);
    return visible ? null : "external";
  }

  /** Resolves one call/implements/extends edge and, if the resolved target is a real (and
   *  distinct) node, inserts the link. Mirrors old inline `processLink` closure 1:1.
   *
   *  `useNameFallback` (implements/extends only, not calls): `ScopeResolver.resolveCall()` only
   *  resolves same-file locals and explicitly-imported names — a JS/TS-shaped model. Base
   *  classes/interfaces are routinely visible without any import in C# (same namespace), Java/Go
   *  (same package), etc., so falling back to a project-wide exact/LIKE name lookup
   *  (`findNodeByName`, the same heuristic `docuvia impact`/`query` already use — see IMPT-001)
   *  is what actually lets those languages' extends/implements edges resolve cross-file. Left off
   *  calls, where a common short method name (`Add`, `Close`, ...) would false-match far more
   *  often than a class/interface name would. */
  private linkSymbolReference(
    store: IGraphStore,
    resolver: ScopeResolver,
    sourceFile: string,
    sourceFileId: number,
    sourceSymbols: Map<string, number> | undefined,
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    sourceSymbolName: string | undefined,
    targetFunctionOrClass: string,
    linkType: string,
    useNameFallback = false,
    callCounters?: CallResolutionCounters,
    memberCall?: MemberCall,
    sourceNodeIdOverride?: number,
    linked?: Set<string>,
  ): void {
    if (callCounters) callCounters.total++;

    // Issue #192: shape-classified calls take the member-resolution path. 'arg-chain'
    // (receiver is itself an invocation) and 'computed' (`obj[expr]()`) have no statically
    // nameable callee -- counted as unresolvable (excluded from health denominators), not as
    // resolution failures.
    if (this.isUnresolvableCallShape(targetFunctionOrClass, memberCall)) {
      if (callCounters) callCounters.unresolvable++;
      return;
    }
    const targets = this.callTargets(
      resolver,
      sourceFile,
      targetFunctionOrClass,
      linkType,
      memberCall,
    );
    const outcomes = targets.map((resolved) =>
      this.insertResolvedLink(
        store,
        resolved,
        targetFunctionOrClass,
        useNameFallback,
        sourceSymbols,
        sourceSymbolName,
        sourceFileId,
        fileIdMap,
        symbolIdMap,
        linkType,
        sourceNodeIdOverride,
        linked,
      ),
    );
    if (!callCounters) return;
    if (outcomes.includes("linked")) {
      callCounters.resolved++;
      return;
    }
    if (outcomes.includes("self-discarded")) {
      callCounters.selfDiscarded++;
      return;
    }
    // Issue #230: a site that produced no edge is only a *failure* if the thing it names could
    // have had a node. Charge the structural buckets first; whatever is left stays `unresolved`
    // (derived in `closeCallResolutionCounters`).
    const structural = this.classifyUnresolvedCall(
      resolver,
      sourceFile,
      targetFunctionOrClass,
      memberCall,
    );
    if (structural === "external") callCounters.external++;
    else if (structural === "unknownReceiver") callCounters.unknownReceiver++;
  }

  /** Resolves `resolved` (or the implements/extends name fallback) to concrete node ids and
   *  inserts the edge unless it degenerates to a self-call -- which is tracked separately
   *  from unresolved (persisted nowhere by design).
   *
   *  Reports which of the three happened so `linkSymbolReference` owns all counter policy in one
   *  place (issue #230 added two more buckets, and splitting that decision across both methods
   *  is how they drift). */
  private insertResolvedLink(
    store: IGraphStore,
    resolved: { targetFile: string; targetSymbol: string } | null,
    targetFunctionOrClass: string,
    useNameFallback: boolean,
    sourceSymbols: Map<string, number> | undefined,
    sourceSymbolName: string | undefined,
    sourceFileId: number,
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    linkType: string,
    sourceNodeIdOverride?: number,
    linked?: Set<string>,
  ): "linked" | "self-discarded" | "no-target" {
    const targetNodeId = useNameFallback
      ? this.baseTypeId(
          store,
          fileIdMap,
          symbolIdMap,
          resolved,
          targetFunctionOrClass,
          sourceFileId,
        )
      : resolved
        ? this.resolveTargetNodeId(
            store,
            fileIdMap,
            symbolIdMap,
            resolved.targetFile,
            resolved.targetSymbol,
          )
        : undefined;
    // Within one file, a link to the file itself says nothing.
    if (!targetNodeId || targetNodeId === sourceFileId) return "no-target";

    const sourceNodeId =
      sourceNodeIdOverride ??
      this.resolveSourceNodeId(sourceSymbols, sourceSymbolName, sourceFileId);

    // Self-call: the site resolved to the caller's own node -- structurally unresolvable into a
    // usable edge by design (persisted nowhere), so tracked separately from unresolved and
    // excluded from health-rate denominators.
    if (targetNodeId === sourceNodeId) return "self-discarded";

    // Multiple sites share one projected caller-target edge.
    if (linked) {
      const edge = JSON.stringify([sourceNodeId, targetNodeId]);
      if (linked.has(edge)) return "linked";
      linked.add(edge);
    }
    store.graph.insertLink({ sourceNodeId, targetNodeId, linkType });
    return "linked";
  }

  /** What a class extends or implements: found through imports, or by its name. */
  private baseTypeId(
    store: IGraphStore,
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    resolved: { targetFile: string; targetSymbol: string } | null,
    name: string,
    sourceFileId: number,
  ): number | undefined {
    return resolved
      ? this.resolveTargetNodeId(
          store,
          fileIdMap,
          symbolIdMap,
          resolved.targetFile,
          resolved.targetSymbol,
        )
      : this.baseTypeNamed(store, name, sourceFileId);
  }

  /** The only type of this name in the same language; with several, which one is meant is
   *  unknown, unless one is in the same folder. */
  private baseTypeNamed(
    store: IGraphStore,
    name: string,
    sourceFileId: number,
  ): number | undefined {
    const source = store.graph.getNodeKeyById?.(sourceFileId);
    const named = store.graph.findTopLevelSymbolsNamed?.(name);
    if (!source || !named) return store.graph.findNodeByName(name)?.id;
    const candidates = named.filter(({ filePath }) =>
      isSameLanguage(filePath, source),
    );
    if (candidates.length === 1) return candidates[0]!.id;
    const inFolder = candidates.filter(
      ({ filePath }) =>
        path.posix.dirname(filePath) === path.posix.dirname(source),
    );
    return inFolder.length === 1 ? inFolder[0]!.id : undefined;
  }

  /** Prefers the specific target function/class node; falls back to the file node when the
   *  target isn't a tracked symbol (e.g. a re-exported value or namespace import). */
  private resolveTargetNodeId(
    store: IGraphStore,
    fileIdMap: Map<string, number>,
    symbolIdMap: Map<string, Map<string, number>>,
    targetFile: string,
    targetSymbol: string,
  ): number | undefined {
    const parsedNow = symbolIdMap.get(targetFile);
    return (
      (parsedNow
        ? parsedNow.get(targetSymbol)
        : this.storedNames?.symbolId(targetFile, targetSymbol)) ??
      fileIdMap.get(targetFile) ??
      store.graph.findNodeIdByName(targetFile, targetFile)
    );
  }

  /** Prefers the specific calling function/class node; falls back to the file node for
   *  module-level (top-level) call sites. */
  private resolveSourceNodeId(
    sourceSymbols: Map<string, number> | undefined,
    sourceSymbolName: string | undefined,
    sourceFileId: number,
  ): number {
    const symbolId =
      sourceSymbolName && sourceSymbolName !== ANONYMOUS_SYMBOL_NAME
        ? sourceSymbols?.get(sourceSymbolName)
        : undefined;
    return symbolId ?? sourceFileId;
  }
}

/** Languages whose imports lead to a file, so that an import from outside is known as one. */
const GO_FILE_EXTENSION = ".go";
const IMPORTS_NAME_A_FILE = /\.(?:[cm]?[jt]sx?|pyi?)$/;

function projectionNames(
  store: IGraphStore,
  results: ParsedAstFileResult[],
  complete: boolean,
) {
  const nodeKeyById = new Map<number, string>();
  const nodes = complete
    ? store.graph.getNamesInFiles([""])
    : results.flatMap(({ file }) => store.graph.getSymbolNodes?.(file) ?? []);
  for (const { id, nodeKey } of nodes) nodeKeyById.set(id, nodeKey);
  return nodeKeyById;
}

function scriptCallEdges(file: string) {
  return hasQ1SourceFactsExtension(file) ? new Set<string>() : undefined;
}

function proofIndex(
  service: ICallResolutionHypothesisService,
  store: IGraphStore,
  sources: ParsedAstFileResult[],
  sourceIndexComplete: boolean,
  proofInputs: ParsedAstFileResult[] | undefined,
  proofPaths: readonly string[] | undefined,
  inventory: NonNullable<ReturnType<typeof updateProofCounts>>,
) {
  const paths = proofInputs
    ? (proofPaths ?? store.files.getAllHashes().map((row) => row.filePath))
    : undefined;
  return service.indexWorkspace({
    sourceFingerprint: sourceManifestFingerprint(sources, sourceIndexComplete),
    sourceIndexComplete,
    proofPaths: paths,
    ...(proofInputs ? inventory : {}),
    sourceFiles: sources.map(proofSource),
  });
}

function proofSource(result: ParsedAstFileResult) {
  return {
    filePath: result.file,
    sourceContentHash: sourceContentHashForProof(result),
    imports: result.data.imports ?? [],
    exports: result.data.exports ?? [],
    reexports: result.data.reexports,
    callSiteShapeFacts: result.data.callSiteShapeFacts ?? null,
    declaredTypeFacts: result.data.declaredTypeFacts ?? null,
  };
}

function existingFunctionRefs(store: IGraphStore, result: ParsedAstFileResult) {
  const used = new Set<string>();
  const refs = [];
  for (const fn of result.data.functions) {
    const key = buildUniqueNodeKey(
      used,
      buildQualifiedBaseKey(result.file, fn.name, fn.containerName),
      fn.startLine,
    );
    used.add(key);
    if (store.graph.findNodeIdByNodeKey(key) !== undefined)
      refs.push(createFunctionNodeReference(result, fn, key));
  }
  return refs;
}

/** The names describe a graph that is being replaced, or a file could not be read. */
export function forgetProofInventory(store: IGraphStore, projectId: number) {
  store.meta.delete?.(
    GraphPersisterService.proofInventoryKeyPrefix + projectId,
  );
}

type ProofInventory = Map<
  string,
  ReturnType<typeof fileProofInventory> & { hash: string }
>;

/** The names of all script files, or nothing when that is not known for certain: a delta can keep
 *  a full inventory up to date but must never start one from a part of the files. */
function updateProofCounts(
  store: IGraphStore,
  projectId: number,
  results: ParsedAstFileResult[],
  complete: boolean,
) {
  const scripts = results.filter(({ file }) => hasQ1SourceFactsExtension(file));
  if (!scripts.length && !complete) return undefined;
  const key = GraphPersisterService.proofInventoryKeyPrefix + projectId;
  const previous = complete ? "[]" : store.meta.get(key);
  if (!previous) return undefined;
  const files: ProofInventory = new Map(JSON.parse(previous));
  for (const result of scripts) {
    files.set(result.file, {
      ...fileProofInventory(proofSource(result)),
      hash: result.hash,
    });
  }
  if (!complete && !describesGraph(files, store)) {
    store.meta.delete?.(key);
    return undefined;
  }
  store.meta.set(key, JSON.stringify([...files]));
  const entries = [...files.values()];
  return {
    proofCandidateCounts: countNames(entries.map(({ names }) => names)),
    proofNamedCounts: countNames(entries.map(({ named }) => named)),
    proofNamedComplete: entries.every(({ complete }) => complete),
  };
}

/** Whether these are the names of the files in the graph, in the same versions. They are not when
 *  the graph came from a snapshot or another process changed it. Drops files that are gone. */
function describesGraph(files: ProofInventory, store: IGraphStore): boolean {
  const tracked = new Map(
    store.files.getAllHashes().map((row) => [row.filePath, row.contentHash]),
  );
  for (const file of files.keys()) if (!tracked.has(file)) files.delete(file);
  return [...tracked].every(
    ([file, hash]) =>
      !hasQ1SourceFactsExtension(file) || files.get(file)?.hash === hash,
  );
}

function countNames(files: string[][]) {
  const counts = new Map<string, number>();
  for (const names of files) {
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

/** Whether a base type that no import led to may be looked for by its name. Not when it comes
 *  from a package, or has the name of the class itself: then the one in this project is another. */
function mayGuessBaseType(
  resolver: ScopeResolver,
  file: string,
  name: string,
  subtypeName: string,
): boolean {
  if (name === subtypeName) return false;
  return (
    !IMPORTS_NAME_A_FILE.test(file) || !resolver.isExternalBinding(file, name)
  );
}

function recordCCallers(
  file: string,
  resolver: ScopeResolver,
  functions: readonly FunctionNodeReference[],
  callers?: [string, string][],
) {
  if (!callers) return undefined;
  const keys = new Map(functions.map((fn) => [fn.graphNodeId, fn.nodeKey]));
  return (call: ParsedAstFileResult["data"]["calls"][number], id: number) => {
    if (
      call.calleeKind !== BARE ||
      resolver.declaresLocal(file, call.targetFunction)
    )
      return;
    const source = keys.get(id) ?? file;
    callers.push([call.targetFunction, source]);
  };
}

/** Of several functions with the recorded name, the innermost one around the call. */
function namedCallerOf(
  { sourceFunction, startLine }: { sourceFunction?: string; startLine: number },
  functionNodes: readonly FunctionNodeReference[],
): FunctionNodeReference | undefined {
  if (sourceFunction === ANONYMOUS_SYMBOL_NAME) return undefined;
  return innermostAt(
    startLine,
    functionNodes.filter(({ name }) => name === sourceFunction),
  );
}

/** The type whose method contains this line, also from within a nested function. */
function ownerAt(
  line: number,
  functionNodes: readonly FunctionNodeReference[],
): string | undefined {
  return innermostAt(
    line,
    functionNodes.filter(({ containerName }) => containerName),
  )?.containerName;
}

function innermostAt(
  line: number,
  functionNodes: readonly FunctionNodeReference[],
): FunctionNodeReference | undefined {
  let innermost: FunctionNodeReference | undefined;
  for (const node of functionNodes) {
    if (node.startLine > line || node.endLine < line) continue;
    const isSmaller =
      !innermost ||
      node.endLine - node.startLine < innermost.endLine - innermost.startLine;
    if (isSmaller) innermost = node;
  }
  return innermost;
}

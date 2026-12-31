import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import type {
  EdgeResolutionAvailability,
  EdgeResolutionCallSite,
  EdgeResolutionOutcome,
  EdgeResolutionProviderConfig,
  EdgeResolutionRequest,
  IEdgeResolutionProvider,
  CallSiteLspResolutionResult,
  ResolvedCallEdge,
  ILogger,
} from "@workspace/contracts";
import {
  EdgeResolutionSources,
  createNoopLogger,
  UTF8_ENCODING,
  HASH_ALGO_SHA256,
  ENCODING_HEX,
  TIER_B_LANGUAGE_IDS,
  type TierBLanguageId,
} from "@workspace/contracts";
import { LspJsonRpcClient } from "./lsp-json-rpc-client.js";
import { partitionTierBBucket } from "./tier-b-project-partitioner.js";
import type { ResolvedLspBinary } from "./lsp-binary-resolver-strategies.js";
import { LspMethods, LspSymbolKinds, LSP_MESSAGES } from "./lsp-constants.js";
import { resolveLspWorkspacePath } from "./lsp-workspace-path.js";
import {
  buildUniqueNodeKey,
  buildQualifiedBaseKey,
} from "../graph/node-key.js";
import type {
  LspDocumentSymbol,
  LspPosition,
  LspRange,
  LspSymbolInformation,
} from "./lsp-protocol-types.js";

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
/** Files kept open in one server at a time. Without a limit a batch of 12,339 files (vscode)
 *  kept every file open that was ever a caller. 200, because reopening costs more than keeping. */
const DEFAULT_MAX_OPEN_FILES = 200;

/** MB that one server process is assumed to need, to limit how many run at once. Not measured. */
const DEFAULT_PROCESS_MEMORY_ESTIMATE_MB = 512;
/** The share of the machine's memory that all server processes of a batch may use together, when
 *  nobody set a budget. */
const DEFAULT_PROCESS_MEMORY_BUDGET_RATIO = 0.25;

const CALL_SITE_KINDS: ReadonlySet<number> = new Set([
  LspSymbolKinds.FUNCTION,
  LspSymbolKinds.METHOD,
  LspSymbolKinds.CONSTRUCTOR,
  LspSymbolKinds.CLASS,
]);

/** Most servers report what encloses a method as a `Class`. rust-analyzer uses `Object`, which
 *  its provider adds itself. */
const DEFAULT_CONTAINMENT_SYMBOL_KINDS: ReadonlySet<number> = new Set([
  LspSymbolKinds.CLASS,
]);

function isContainmentKind(
  kind: number,
  containmentKinds: ReadonlySet<number>,
): boolean {
  return containmentKinds.has(kind);
}

function toNodeKey(relativePath: string): string {
  return relativePath.split("\\").join("/");
}

/** The time of the whole batch ran out while a file was processed. Unlike another error of that
 *  file, this also marks the batch as incomplete. */
class DeadlineExceededError extends Error {}

function isSymbolInformation(
  symbol: LspDocumentSymbol | LspSymbolInformation,
): symbol is LspSymbolInformation {
  return "location" in symbol;
}

function normalizeDocumentSymbols(
  raw: (LspDocumentSymbol | LspSymbolInformation)[] | null | undefined,
): LspDocumentSymbol[] {
  if (!raw) return [];
  return raw.map((symbol) =>
    isSymbolInformation(symbol)
      ? {
          name: symbol.name,
          kind: symbol.kind,
          range: symbol.location.range,
          selectionRange: symbol.location.range,
        }
      : symbol,
  );
}

type VerifiedCallSiteRequest = EdgeResolutionCallSite & {
  callSiteKey: string;
  sourceContentHash: string;
  ruleSignature: string;
  resolutionClass: NonNullable<EdgeResolutionCallSite["resolutionClass"]>;
  verificationPolicyVersion: string;
  verificationMode: "tier-b" | "canary";
  expectedTargetNodeKey: string | null;
};

type ForwardDefinitionResponse =
  | {
      result:
        | { uri: string; range: LspRange }[]
        | { uri: string; range: LspRange }
        | null;
    }
  | { timedOut: true };

function hasCallSiteVerificationIdentity(
  callSite: EdgeResolutionCallSite,
): callSite is VerifiedCallSiteRequest {
  const requiredStrings = [
    callSite.callSiteKey,
    callSite.ruleSignature,
    callSite.verificationPolicyVersion,
  ];
  const hasRequiredStrings = requiredStrings.every(isNonEmptyString);
  const hasExpectedTarget =
    callSite.expectedTargetNodeKey === null ||
    isNonEmptyString(callSite.expectedTargetNodeKey);
  const hasResolutionShape = Boolean(
    callSite.resolutionClass && callSite.verificationMode,
  );
  return (
    hasRequiredStrings &&
    hasExpectedTarget &&
    /^[\da-f]{64}$/i.test(callSite.sourceContentHash ?? "") &&
    hasResolutionShape
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function callSiteVerificationBase(
  callSite: VerifiedCallSiteRequest,
): Omit<CallSiteLspResolutionResult, "outcome" | "targetNodeKey"> {
  return {
    callSiteKey: callSite.callSiteKey,
    sourceContentHash: callSite.sourceContentHash,
    ruleSignature: callSite.ruleSignature,
    verificationPolicyVersion: callSite.verificationPolicyVersion,
    expectedTargetNodeKey: callSite.expectedTargetNodeKey,
    resolutionClass: callSite.resolutionClass,
    verificationMode: callSite.verificationMode,
  };
}

/** Applies `LspLanguageConfig.normalizeSymbolName` (when configured) to a symbol name before it
 *  feeds node_key construction. Extracted to a module-level helper (not a private method) so the
 *  base class never needs an instance to apply a pure per-language rewriting rule. */
function platformNormalizedKeyName(
  name: string,
  config: LspLanguageConfig,
): string {
  return config.normalizeSymbolName ? config.normalizeSymbolName(name) : name;
}

function containsPosition(range: LspRange, position: LspPosition): boolean {
  const afterStart =
    position.line > range.start.line ||
    (position.line === range.start.line &&
      position.character >= range.start.character);
  const beforeEnd =
    position.line < range.end.line ||
    (position.line === range.end.line &&
      position.character <= range.end.character);
  return afterStart && beforeEnd;
}

/** A symbol and the class around it, if any (GRPH-006). Read from the server, not from the
 *  parser of Tier A. */
interface EnclosedSymbol {
  symbol: LspDocumentSymbol;
  containerName?: string;
}

/** With `kinds`, symbols of another kind are passed over: in `const v = make()`, the function around
 *  it is the caller, not `v`. */
function findDeepestContainingSymbol(
  symbols: LspDocumentSymbol[],
  position: LspPosition,
  containmentKinds: ReadonlySet<number>,
  kinds?: ReadonlySet<number>,
  enclosingClassName?: string,
): EnclosedSymbol | undefined {
  for (const symbol of symbols) {
    if (!containsPosition(symbol.range, position)) continue;
    const childEnclosingClassName = isContainmentKind(
      symbol.kind,
      containmentKinds,
    )
      ? symbol.name
      : enclosingClassName;
    const child = symbol.children
      ? findDeepestContainingSymbol(
          symbol.children,
          position,
          containmentKinds,
          kinds,
          childEnclosingClassName,
        )
      : undefined;
    if (child) return child;
    return !kinds || kinds.has(symbol.kind)
      ? { symbol, containerName: enclosingClassName }
      : undefined;
  }
  return undefined;
}

function flattenCallSiteSymbols(
  symbols: LspDocumentSymbol[],
  containmentKinds: ReadonlySet<number>,
  enclosingClassName?: string,
): EnclosedSymbol[] {
  const result: EnclosedSymbol[] = [];
  for (const symbol of symbols) {
    if (CALL_SITE_KINDS.has(symbol.kind))
      result.push({ symbol, containerName: enclosingClassName });
    if (symbol.children) {
      const childEnclosingClassName = isContainmentKind(
        symbol.kind,
        containmentKinds,
      )
        ? symbol.name
        : enclosingClassName;
      result.push(
        ...flattenCallSiteSymbols(
          symbol.children,
          containmentKinds,
          childEnclosingClassName,
        ),
      );
    }
  }
  return result;
}

const GIT_BLOB_HASH = "sha1";
/** The hashes that the graph can have of this text. With `core.autocrlf`, a file has CRLF on the
 *  disk and LF in Git, which the graph takes the hash from; lines and columns are the same. */
function fileHashes(text: string): string[] {
  const versions = new Set([text, text.replaceAll("\r\n", "\n")]);
  return [...versions].flatMap((version) => [
    createHash(HASH_ALGO_SHA256).update(version).digest(ENCODING_HEX),
    createHash(GIT_BLOB_HASH)
      .update(`blob ${Buffer.byteLength(version)}\0`)
      .update(version)
      .digest(ENCODING_HEX),
  ]);
}

function edgeKey(edge: ResolvedCallEdge): string {
  // An import must not stand for the call further down in the file.
  const at = edge.site ?? edge.topLevelReference;
  return at
    ? JSON.stringify([
        edge.sourceNodeKey,
        edge.targetNodeKey,
        at.line,
        at.column,
      ])
    : `${edge.sourceNodeKey}->${edge.targetNodeKey}`;
}

function siteEvidence(
  caller: OpenFileHandle,
  target: OpenFileHandle,
  position: LspPosition,
): Pick<ResolvedCallEdge, "site"> {
  if (!caller.hashes || !target.hashes) return {};
  return {
    site: {
      file: caller.relativePath,
      line: position.line,
      column: position.character,
      targetFile: target.relativePath,
      callerHashes: caller.hashes,
      targetHashes: target.hashes,
    },
  };
}

type LspLocation = { uri: string; range: LspRange };

interface MethodCall {
  edge: ResolvedCallEdge;
  ref: LspLocation;
  symbol: LspDocumentSymbol;
}

/** gopls refuses a folder whose name is written in another way than on the disk: `RUNNER~1`, or
 *  other upper and lower case. */
function realFolder(folder: string): string {
  try {
    return realpathSync.native(folder);
  } catch {
    return folder;
  }
}

/** One part of the project that the server could not load (#823). The other parts have answers, so
 *  the whole would look complete. */
function withoutHollow(outcome: EdgeResolutionOutcome): EdgeResolutionOutcome {
  const { serverError, edges, filesProcessed, filesFailed } = outcome;
  if (!serverError || edges.length > 0) return outcome;
  const reason = LSP_MESSAGES.projectNotLoaded(serverError);
  return {
    ...outcome,
    filesProcessed: [],
    filesFailed: [
      ...filesFailed,
      ...filesProcessed.map((file) => ({ file, reason, retryable: true })),
    ],
  };
}

const firstServerError = (outcomes: EdgeResolutionOutcome[]) =>
  outcomes.find(({ serverError }) => serverError)?.serverError;

const isSameFile = (a: string, b: string) =>
  path.relative(fileURLToPath(a), fileURLToPath(b)) === "";

interface OpenFileHandle {
  hashes?: string[];
  relativePath: string;
  uri: string;
  symbols: LspDocumentSymbol[];
}

/** Per-file node_key disambiguation state, batch-scoped -- see `resolveNodeKeyForFile`. */
type UsedNodeKeysByFile = Map<
  string,
  { used: Set<string>; resolved: Map<string, string> }
>;

/** Shared by the files that are processed at the same time. Read and write it without an `await`
 *  in between. */
interface SharedBatchState {
  collectCallEvidence?: boolean;
  openFileCache: Map<string, OpenFileHandle>;
  /** Files being opened, by path. A second request for one waits for the first: opening a file
   *  twice violates the protocol. */
  inFlightOpens: Map<string, Promise<OpenFileHandle>>;
  /** relativePaths currently "owned" by an in-flight worker turn as that turn's own file (see
   *  D7) -- eviction in `openAndGetSymbols` must never pick a pinned path. Empty outside of
   *  Phase 4+. */
  pinnedPaths: Set<string>;
  usedNodeKeysByFile: UsedNodeKeysByFile;
  callSiteResults: CallSiteLspResolutionResult[];
}

/** What came out of one file. Each worker writes to its own slot, so the order of the results
 *  does not depend on timing. */
type RunOneSlotResult =
  | { ok: true; edges: ResolvedCallEdge[] }
  | {
      ok: false;
      deadlineExceeded: boolean;
      reason: string;
      notApplicable?: boolean;
    };

/** What the base class needs of a language's preflight; the result of a language may contain
 *  more. */
export interface LspPreflightOutcome {
  ready: boolean;
  /** Set when `ready` is `false` -- the first failing check, human-readable. */
  reason?: string;
}

/** What differs between the language servers. */
export interface LspLanguageConfig {
  /** The provider's name field (e.g. typescript-language-server, pyright). */
  name: string;
  /** The Tier B language bucket this provider serves (PRJ-001): feeds the project-aware
   *  partitioner's per-language marker/dependency rules when a batch shards across processes. */
  tierBLanguageId: TierBLanguageId;
  /** LSP textDocument/didOpen's languageId values, keyed by source extension. */
  languageIdByExtension: Record<string, string>;
  /** Used for any extension not present in languageIdByExtension (should not normally happen,
   *  since callers only ever pass files this language's Tier B dispatch entry already matched). */
  defaultLanguageId: string;
  resolveBinary: (
    workspaceRoot: string,
    override?: { binary?: string; args?: string[] },
  ) => ResolvedLspBinary | Promise<ResolvedLspBinary>;
  checkPreflight: (
    workspaceRoot: string,
    override?: { binary?: string; args?: string[] },
  ) => Promise<LspPreflightOutcome>;
  /** Optional classifier for a deterministic per-file server response meaning the provider is
   *  healthy but the file is not part of its semantic project/program. Such files remain at Tier
   *  A precision and are terminally skipped rather than treated as operational failures. */
  isNotApplicableFileError?: (message: string) => boolean;
  /** Whether Tier A of this language knows the class of a method (GRPH-006). Said here and never
   *  taken from the server, whose nesting can disagree with the parser. */
  supportsQualifiedContainment: boolean;
  /** The `SymbolKind`s that enclose a method, `Class` by default. Rust adds `Object`:
   *  rust-analyzer groups the methods of an `impl` that way. A wider default would change the
   *  keys of other languages. */
  containmentSymbolKinds?: ReadonlySet<number>;
  /** Turns the name that the server gives a symbol into the one of Tier A, so that the keys
   *  match. gopls reports a method as `(Receiver).Method` without nesting, rust-analyzer its
   *  container as `impl Type`. Default: the name as it is. */
  normalizeSymbolName?: (name: string) => string;
  /** Sent as `initializationOptions` of `initialize`. TypeScript sets `maxTsServerMemory` with
   *  it, which becomes the heap limit of tsserver. */
  initializationOptions?: Record<string, unknown>;
  /** "forward" (from the call to its definition) only for a language where that was checked on
   *  real code. No default, so that a new language cannot get it by accident. */
  definitionResolution: "forward" | "reverse";
  /** How long to wait after `initialize`, in ms. rust-analyzer answers `references` with nothing
   *  until it has loaded the project. Once per process;
   *  `EdgeResolutionProviderConfig.coldStartSettleMs` overrides it. */
  coldStartSettleMs?: number;
  /** Said instead of the raw npm error when `npx --no-install <package>` ends before it answers,
   *  which means that the package is missing (#32). Not for servers that are plain programs:
   *  there the start itself fails, and this reason would be wrong. */
  unavailableReasonForUnresolvableBinary?: string;
  /** MB that one server of this language needs. A cold rust-analyzer took 4.3 GB on tauri, and
   *  eight of them made a 16 GB machine swap. The configuration of the caller wins. */
  processMemoryEstimateMb?: number;
}

/** Finds the callers in a batch of files with a language server. It uses standard LSP only; a
 *  provider adds the `LspLanguageConfig` of its language. */
export class BaseLspEdgeProvider implements IEdgeResolutionProvider {
  public readonly name: string;
  private config: EdgeResolutionProviderConfig = {};
  private readonly logger: ILogger;
  private readonly createClient: () => LspJsonRpcClient;
  private readonly languageConfig: LspLanguageConfig;
  /** Per-language GRPH-006 containment boundary set — `LspLanguageConfig.containmentSymbolKinds`
   *  when a language opts in, else `Class` only (see `DEFAULT_CONTAINMENT_SYMBOL_KINDS`). */
  private readonly containmentKinds: ReadonlySet<number>;

  /** clientFactory is a test seam (defaults to a real LspJsonRpcClient per batch, per Section 8b's
   *  spawn-per-batch orchestration model) -- tests inject a fake client to exercise this class's
   *  cross-file edge-resolution logic without spawning a real process. */
  constructor(
    languageConfig: LspLanguageConfig,
    logger?: ILogger,
    clientFactory: () => LspJsonRpcClient = () => new LspJsonRpcClient(),
  ) {
    this.languageConfig = languageConfig;
    this.name = languageConfig.name;
    this.logger = logger ?? createNoopLogger();
    this.createClient = clientFactory;
    this.containmentKinds =
      languageConfig.containmentSymbolKinds ?? DEFAULT_CONTAINMENT_SYMBOL_KINDS;
  }

  configure(config: EdgeResolutionProviderConfig): void {
    this.config = config;
  }

  /** Time for one request. The same setting as for the whole batch; `0` waits without limit,
   *  because csharp-ls can take longer than any guess on a large solution. */
  private get requestTimeoutMs(): number {
    return this.config.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  /** See `DEFAULT_MAX_OPEN_FILES`/`EdgeResolutionProviderConfig.maxOpenFiles`. */
  private get maxOpenFiles(): number {
    return this.config.maxOpenFiles ?? DEFAULT_MAX_OPEN_FILES;
  }

  /** See `EdgeResolutionProviderConfig.maxConcurrentFiles` (Tier B K-way concurrency plan). `1`
   *  reproduces today's strictly-serial `processAllFiles` behavior exactly. */
  private get maxConcurrentFiles(): number {
    return this.config.maxConcurrentFiles ?? 1;
  }

  /** How many server processes to run. By default it depends on the cores and the memory. */
  private get maxProcesses(): number {
    if (this.config.maxProcesses !== undefined) return this.config.maxProcesses;
    const memoryBounded = Math.floor(
      this.maxProcessMemoryMb() / this.processMemoryEstimateMb(),
    );
    return Math.max(1, Math.min(os.availableParallelism(), memoryBounded));
  }

  /** Per-shard steady-state memory estimate (MiB) used to bound `maxProcesses` against memory. */
  private processMemoryEstimateMb(): number {
    return (
      this.config.processMemoryEstimateMb ??
      this.languageConfig.processMemoryEstimateMb ??
      DEFAULT_PROCESS_MEMORY_ESTIMATE_MB
    );
  }

  /** MB for all server processes together: what the caller set, or a share of the memory of this
   *  machine. */
  private maxProcessMemoryMb(): number {
    if (this.config.maxProcessMemoryMb !== undefined) {
      return this.config.maxProcessMemoryMb;
    }
    return Math.max(
      Math.round(
        (os.totalmem() / 1024 / 1024) * DEFAULT_PROCESS_MEMORY_BUDGET_RATIO,
      ),
      this.processMemoryEstimateMb(),
    );
  }

  /** Files processed at once: not more than there are, and few enough that their open files
   *  leave room in the cache. */
  private effectiveConcurrency(fileCount: number): number {
    const requested = this.maxConcurrentFiles;
    const clamped = Math.max(
      1,
      Math.min(requested, fileCount, this.maxOpenFiles - 1),
    );
    if (clamped !== requested) {
      this.logger.debug(LSP_MESSAGES.concurrencyClamped(requested, clamped));
    }
    return clamped;
  }

  /** Server processes: not more than files, cores, or what fits into the memory budget. Each one
   *  loads the project for itself. */
  private effectiveProcesses(fileCount: number): number {
    const requested = this.maxProcesses;
    const memoryBounded = Math.floor(
      this.maxProcessMemoryMb() / this.processMemoryEstimateMb(),
    );
    const cpuBounded = os.availableParallelism();
    const clamped = Math.max(
      1,
      Math.min(requested, fileCount, cpuBounded, memoryBounded),
    );
    if (clamped !== requested) {
      this.logger.debug(LSP_MESSAGES.processShardsClamped(requested, clamped));
      if (
        clamped < requested &&
        memoryBounded < Math.min(requested, fileCount, cpuBounded)
      ) {
        this.logger.debug(
          LSP_MESSAGES.processShardsMemoryClamped(
            requested,
            clamped,
            this.maxProcessMemoryMb(),
            this.processMemoryEstimateMb(),
          ),
        );
      }
    }
    return clamped;
  }

  async checkAvailability(
    workspaceRoot: string,
  ): Promise<EdgeResolutionAvailability> {
    const preflight = await this.languageConfig.checkPreflight(workspaceRoot, {
      binary: this.config.binaryOverride,
      args: this.config.argsOverride,
    });
    return preflight.ready
      ? { available: true }
      : { available: false, reason: preflight.reason };
  }

  async resolveEdges(
    asked: EdgeResolutionRequest,
  ): Promise<EdgeResolutionOutcome> {
    if (asked.files.length === 0) {
      return { edges: [], filesProcessed: [], filesFailed: [] };
    }
    const request = {
      ...asked,
      workspaceRoot: realFolder(asked.workspaceRoot),
    };

    const timeoutMs = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const processCount = this.effectiveProcesses(request.files.length);
    if (processCount <= 1) {
      const client = this.createClient();
      return this.runBatch(client, request, timeoutMs);
    }

    // Requests to one server wait for each other, so only more processes use more cores. Every
    // file belongs to exactly one, so the result is the same as with a single process.
    const shards = this.buildProjectShards(request, processCount);
    const outcomes = await Promise.all(
      shards.map((shard) => {
        const client = this.createClient();
        return this.runBatch(client, shard, timeoutMs);
      }),
    );
    return this.mergeShardOutcomes(
      outcomes.length > 1 ? outcomes.map(withoutHollow) : outcomes,
      request.files,
    );
  }
  private languageIdFor(filePath: string): string {
    return (
      this.languageConfig.languageIdByExtension[path.extname(filePath)] ??
      this.languageConfig.defaultLanguageId
    );
  }

  /** At most `processCount` groups of files. A project stays together and its folder is the root
   *  of its server, which then loads only that project; one shared by all would load everything.
   *  Projects that others depend on come first. */
  private buildProjectShards(
    request: EdgeResolutionRequest,
    processCount: number,
  ): EdgeResolutionRequest[] {
    const partition = partitionTierBBucket({
      workspaceRoot: request.workspaceRoot,
      languageId: this.languageConfig.tierBLanguageId,
      files: request.files,
    });
    const groups = partition.groups;

    const shardFor = (root: string, files: string[]): EdgeResolutionRequest => {
      const callsByFile: EdgeResolutionRequest["callsByFile"] = {};
      for (const file of files) {
        const seeds = request.callsByFile?.[file];
        if (seeds) callsByFile[file] = seeds;
      }
      // `serverRoot` = the project root (the server loads only this project); `workspaceRoot`
      // stays the batch's original root so files remain workspace-relative end to end.
      return {
        workspaceRoot: request.workspaceRoot,
        serverRoot: root,
        files,
        callsByFile,
        collectCallEvidence: request.collectCallEvidence,
      };
    };

    if (groups.length <= processCount) {
      return groups.map((group) => shardFor(group.root, group.files));
    }

    // More projects than processes: the largest get their own, the rest share one at the
    // workspace root. The choice is the same on every run.
    const bySize = [...groups].sort(
      (a, b) => a.files.length - b.files.length || a.root.localeCompare(b.root),
    );
    const largeCount = processCount - 1;
    const large = new Set(bySize.slice(-largeCount).map((g) => g.root));
    const kept: EdgeResolutionRequest[] = [];
    const miscFiles: string[] = [];
    for (const group of groups) {
      if (large.has(group.root)) kept.push(shardFor(group.root, group.files));
      else miscFiles.push(...group.files);
    }
    const shards = [...kept];
    if (miscFiles.length > 0)
      shards.push(shardFor(request.workspaceRoot, miscFiles));
    return shards;
  }

  /** Joins the results of all processes, in the order of `request.files`. `unavailableReason`
   *  stays only when none of them could run; otherwise the files of the one that failed are
   *  reported as failed. */
  private mergeShardOutcomes(
    outcomes: EdgeResolutionOutcome[],
    files: string[],
  ): EdgeResolutionOutcome {
    const edges: ResolvedCallEdge[] = [];
    const filesProcessedSet = new Set<string>();
    const filesFailedByFile = new Map<
      string,
      EdgeResolutionOutcome["filesFailed"][number]
    >();
    let unavailableReasons = 0;

    for (let i = 0; i < outcomes.length; i++) {
      const outcome = outcomes[i];
      for (const edge of outcome.edges) edges.push(edge);
      for (const file of outcome.filesProcessed) filesProcessedSet.add(file);
      for (const failure of outcome.filesFailed)
        filesFailedByFile.set(failure.file, failure);
      if (outcome.unavailableReason) unavailableReasons++;
    }

    edges.sort((a, b) =>
      (a.sourceNodeKey + "->" + a.targetNodeKey).localeCompare(
        b.sourceNodeKey + "->" + b.targetNodeKey,
      ),
    );

    const { filesProcessed, filesFailed } = this.reorderFiles(
      files,
      filesProcessedSet,
      filesFailedByFile,
    );

    const merged: EdgeResolutionOutcome = {
      edges,
      filesProcessed,
      filesFailed,
      ...(outcomes.some((outcome) => outcome.callSiteResults)
        ? {
            callSiteResults: outcomes
              .flatMap((outcome) => outcome.callSiteResults ?? [])
              .sort((left, right) =>
                left.callSiteKey.localeCompare(right.callSiteKey),
              ),
          }
        : {}),
    };
    merged.serverError = firstServerError(outcomes);
    if (unavailableReasons === outcomes.length && outcomes.length > 0)
      merged.unavailableReason = outcomes.find(
        (o) => o.unavailableReason,
      )?.unavailableReason;
    return merged;
  }

  /** The order of the request instead of the order of completion. Files that nobody reached are
   *  left out, and the caller queues them again. */
  private reorderFiles(
    files: string[],
    filesProcessedSet: Set<string>,
    filesFailedByFile: Map<
      string,
      EdgeResolutionOutcome["filesFailed"][number]
    >,
  ): {
    filesProcessed: string[];
    filesFailed: EdgeResolutionOutcome["filesFailed"];
  } {
    const filesProcessed: string[] = [];
    const filesFailed: EdgeResolutionOutcome["filesFailed"] = [];
    for (const file of files) {
      if (filesProcessedSet.has(file)) filesProcessed.push(file);
      else if (filesFailedByFile.has(file))
        filesFailed.push(filesFailedByFile.get(file)!);
    }
    return { filesProcessed, filesFailed };
  }

  private async runBatch(
    client: LspJsonRpcClient,
    request: EdgeResolutionRequest,
    timeoutMs: number,
  ): Promise<EdgeResolutionOutcome> {
    const { workspaceRoot, files, callsByFile } = request;
    // The folder that the server loads, which can be one project. Files are still read from
    // `workspaceRoot`, and the program is looked for there, because node_modules is usually
    // there.
    const serverRoot = request.serverRoot ?? workspaceRoot;
    const resolved = await this.languageConfig.resolveBinary(workspaceRoot, {
      binary: this.config.binaryOverride,
      args: this.config.argsOverride,
    });

    try {
      await client.start({
        command: resolved.command,
        args: resolved.args,
        cwd: serverRoot,
        env: resolved.env,
      });
    } catch (err) {
      return {
        edges: [],
        filesProcessed: [],
        filesFailed: [],
        unavailableReason: LSP_MESSAGES.spawnFailed(
          resolved.command,
          err instanceof Error ? err.message : String(err),
        ),
      };
    }

    try {
      await this.initializeSession(client, serverRoot);
    } catch (err) {
      // The process started but ended before `initialize`, for example `npx --no-install`
      // without the package. `resolveEdges()` must not throw for that.
      const message = err instanceof Error ? err.message : String(err);
      await this.shutdownSession(client);
      // npm's own message would confuse the user (#32); it goes to the debug log.
      const unresolvableReason =
        this.languageConfig.unavailableReasonForUnresolvableBinary;
      if (!resolved.locallyResolved && unresolvableReason) {
        this.logger.debug(LSP_MESSAGES.initializeFailed(message));
        return {
          edges: [],
          filesProcessed: [],
          filesFailed: [],
          unavailableReason: unresolvableReason,
        };
      }
      return {
        edges: [],
        filesProcessed: [],
        filesFailed: [],
        unavailableReason: LSP_MESSAGES.initializeFailed(message),
      };
    }

    // `0` waits without limit, so there is no deadline at all. A server can answer with nothing
    // until it has loaded the project: ripgrep had 0 references at once and 2 after 8 s. So
    // wait first.
    await this.waitForColdStart(client, workspaceRoot, files);

    // PRJ-005: the deadline window opens *after* the settle, so warm-up never eats a shard's
    // processing budget -- the whole-batch timeout measures file processing, not server startup.
    const deadlineAt = timeoutMs > 0 ? Date.now() + timeoutMs : undefined;

    try {
      const outcome = await this.processAllFiles(
        client,
        workspaceRoot,
        files,
        callsByFile,
        deadlineAt,
        timeoutMs,
        request.collectCallEvidence,
      );
      const serverError = client.reportedError;
      return serverError ? { ...outcome, serverError } : outcome;
    } finally {
      await this.shutdownSession(client);
    }
  }

  private async settleColdStart(): Promise<void> {
    const coldStartSettleMs =
      this.config.coldStartSettleMs ??
      this.languageConfig.coldStartSettleMs ??
      0;
    if (coldStartSettleMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, coldStartSettleMs));
    }
  }

  /** Waits the configured time, then asks until the server knows real references. Only for
   *  languages with `coldStartSettleMs`. */
  private async waitForColdStart(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    files: string[],
  ): Promise<void> {
    await this.settleColdStart();
    const effectiveSettleMs =
      this.config.coldStartSettleMs ??
      this.languageConfig.coldStartSettleMs ??
      0;
    if (effectiveSettleMs > 0) {
      await this.waitForServerReady(client, workspaceRoot, files);
    }
  }

  /** Several servers that load a large project at once need longer than the fixed time: on tauri
   *  323 Rust files came back without a single reference. Asks every 5 s, for 120 s at most. */
  private async waitForServerReady(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    files: string[],
  ): Promise<void> {
    const pollMs = this.config.coldStartPollMs ?? 5_000;
    const maxWaitMs = this.config.coldStartMaxWaitMs ?? 120_000;
    const started = Date.now();
    for (;;) {
      const ready = await this.probeServerReady(client, workspaceRoot, files);
      if (ready) return;
      const elapsed = Date.now() - started;
      if (elapsed >= maxWaitMs) return;
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }

  /** Ready when any symbol of the first files has a reference. One file is not enough, because a
   *  `main` has no callers. A cold server reports no symbols at all, so a large group without
   *  symbols is not ready, and only a group that was looked at completely is. */
  private async probeServerReady(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    files: string[],
  ): Promise<boolean> {
    const probeLimit = 12;
    const state: SharedBatchState = {
      openFileCache: new Map(),
      inFlightOpens: new Map(),
      pinnedPaths: new Set(),
      usedNodeKeysByFile: new Map(),
      callSiteResults: [],
    };
    // Close every file that was opened here: the batch opens them again, and opening twice
    // violates the protocol.
    try {
      let foundAny = false;
      for (let i = 0; i < Math.min(files.length, probeLimit); i++) {
        const handle = await this.openAndGetSymbols(
          client,
          workspaceRoot,
          files[i],
          state,
        );
        const symbols = flattenCallSiteSymbols(
          handle.symbols,
          this.containmentKinds,
        );
        if (symbols.length === 0) continue;
        foundAny = true;
        const results = await Promise.all(
          symbols.map(({ symbol }) =>
            client.request<{ uri: string }[]>(
              LspMethods.REFERENCES,
              {
                textDocument: { uri: handle.uri },
                position: symbol.selectionRange.start,
                context: { includeDeclaration: false },
              },
              this.requestTimeoutMs,
            ),
          ),
        );
        if (results.some((references) => (references?.length ?? 0) > 0))
          return true;
      }
      return foundAny ? false : files.length <= probeLimit;
    } finally {
      for (const handle of [...state.openFileCache.values()]) {
        this.closeOpenFile(client, handle, state.openFileCache);
      }
    }
  }

  private async initializeSession(
    client: LspJsonRpcClient,
    workspaceRoot: string,
  ): Promise<void> {
    const rootUri = pathToFileURL(workspaceRoot).toString();
    await client.request(
      LspMethods.INITIALIZE,
      {
        processId: process.pid,
        rootUri,
        // Without `hierarchicalDocumentSymbolSupport` gopls answers with the old format, whose
        // position is the start of the declaration and not the name; `references` then fails
        // for every function.
        capabilities: {
          textDocument: {
            documentSymbol: {
              hierarchicalDocumentSymbolSupport: true,
            },
          },
        },
        workspaceFolders: [
          { uri: rootUri, name: path.basename(workspaceRoot) },
        ],
        ...(this.languageConfig.initializationOptions
          ? { initializationOptions: this.languageConfig.initializationOptions }
          : {}),
      },
      this.requestTimeoutMs,
    );
    client.notify(LspMethods.INITIALIZED, {});
  }

  private async shutdownSession(client: LspJsonRpcClient): Promise<void> {
    try {
      await client.request(LspMethods.SHUTDOWN, null, this.requestTimeoutMs);
      client.notify(LspMethods.EXIT, {});
    } catch {
      // best-effort teardown
    } finally {
      await client.stop();
    }
  }

  /** Takes the files one by one until the deadline. What is finished stays, and the rest, with
   *  the file that was being processed, is reported as failed and queued again. A single timer
   *  around everything once threw away 999 good files of 1,000. */
  private async processAllFiles(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    files: string[],
    callsByFile: EdgeResolutionRequest["callsByFile"],
    deadlineAt: number | undefined,
    timeoutMs: number,
    collectCallEvidence?: boolean,
  ): Promise<EdgeResolutionOutcome> {
    // One for the batch: a file can be both a target and a caller, and its keys have to be
    // numbered the same way.
    const state: SharedBatchState = {
      collectCallEvidence,
      openFileCache: new Map(),
      inFlightOpens: new Map(),
      pinnedPaths: new Set(),
      usedNodeKeysByFile: new Map(),
      callSiteResults: [],
    };

    const slots: (RunOneSlotResult | undefined)[] = new Array(files.length);

    let cursor = 0;
    let deadlineExceeded = false;

    // Workers take the next file from a shared counter; no `await` between the check and the
    // claim, so none is taken twice.
    const worker = async (): Promise<void> => {
      for (;;) {
        if (deadlineExceeded) return;
        const remainingMs =
          deadlineAt !== undefined ? deadlineAt - Date.now() : undefined;
        if (remainingMs !== undefined && remainingMs <= 0) {
          deadlineExceeded = true;
          return;
        }
        // Synchronous claim -- no `await` between the checks above and this line, so no two
        // workers can ever read/claim the same `cursor` value.
        const index = cursor++;
        if (index >= files.length) return;
        const file = files[index];

        state.pinnedPaths.add(file); // D7 -- protect this worker's own file from eviction
        try {
          const slot = await this.runOneSlot(
            client,
            workspaceRoot,
            file,
            callsByFile,
            state,
            remainingMs,
            timeoutMs,
          );
          slots[index] = slot;
          if (!slot.ok && slot.deadlineExceeded) {
            deadlineExceeded = true;
          }
        } finally {
          state.pinnedPaths.delete(file); // D7
        }
      }
    };

    const k = this.effectiveConcurrency(files.length);
    // D9: wait for every worker to fully exit before reconciling -- each in-flight file races its
    // own deadline independently, so a naive "stop as soon as one flag flips" would read `slots`
    // before every worker has written its own outcome.
    await Promise.allSettled(Array.from({ length: k }, () => worker()));

    // D2: output order is always `files`-input-order -- a single synchronous post-pass flattens
    // `slots` in index order into the final accumulators, regardless of completion order.
    const edges: ResolvedCallEdge[] = [];
    const edgeKeys = new Set<string>();
    const filesProcessed: string[] = [];
    const filesFailed: EdgeResolutionOutcome["filesFailed"] = [];
    for (let i = 0; i < files.length; i++) {
      const slot = slots[i];
      if (!slot) continue; // never claimed -- folded into markUnreachedFilesFailed below
      if (slot.ok) {
        filesProcessed.push(files[i]);
        for (const edge of slot.edges) {
          const key = edgeKey(edge);
          if (edgeKeys.has(key)) continue;
          edgeKeys.add(key);
          edges.push(edge);
        }
      } else {
        filesFailed.push({
          file: files[i],
          reason: slot.reason,
          retryable: slot.deadlineExceeded,
          ...(slot.notApplicable ? { notApplicable: true } : {}),
        });
      }
    }

    if (deadlineExceeded) {
      this.markUnreachedFilesFailed(
        files,
        filesProcessed,
        filesFailed,
        timeoutMs,
      );
    }

    return {
      edges,
      filesProcessed,
      filesFailed,
      ...(state.callSiteResults.length > 0
        ? {
            callSiteResults: state.callSiteResults.sort((left, right) =>
              left.callSiteKey.localeCompare(right.callSiteKey),
            ),
          }
        : {}),
      ...(deadlineExceeded
        ? { unavailableReason: LSP_MESSAGES.batchTimedOut(timeoutMs) }
        : {}),
    };
  }

  /** Races a single file's processing against however much of the whole-batch deadline is left,
   *  rejecting with `DeadlineExceededError` (never resolving the underlying promise itself -- the
   *  file's in-flight LSP requests are abandoned, matching the pre-fix behavior of stopping the
   *  client out from under them, just now scoped to one file instead of the whole batch) so
   *  `processAllFiles` can tell "this file itself failed" apart from "the budget ran out mid-file"
   *  and stop cleanly rather than start a doomed next file. */
  private raceAgainstDeadline<T>(
    promise: Promise<T>,
    remainingMs: number,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new DeadlineExceededError()),
        remainingMs,
      );
      timer.unref?.();
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  /** One file's own turn in `processAllFiles`'s worker pool (Tier B K-way concurrency plan,
   *  renamed/reshaped from `processOneFileIntoBatch`) -- the race-against-deadline/no-race
   *  ternary, the catch's deadline-vs-ordinary-failure split, and the edge dedup loop all still
   *  behave exactly as before; the only change is that this now *returns* a `RunOneSlotResult`
   *  (D2) instead of pushing onto shared `edges`/`filesProcessed`/`filesFailed` accumulators in
   *  place, since concurrent workers can no longer safely share those arrays mid-batch -- the
   *  caller writes the result into its own index-ordered slot. */
  private async runOneSlot(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    file: string,
    callsByFile: EdgeResolutionRequest["callsByFile"],
    state: SharedBatchState,
    remainingMs: number | undefined,
    timeoutMs: number,
  ): Promise<RunOneSlotResult> {
    try {
      const fileEdges =
        remainingMs !== undefined
          ? await this.raceAgainstDeadline(
              this.processOneFile(
                client,
                workspaceRoot,
                file,
                callsByFile,
                state,
              ),
              remainingMs,
            )
          : await this.processOneFile(
              client,
              workspaceRoot,
              file,
              callsByFile,
              state,
            );
      this.closeAndEvict(client, file, state);
      return { ok: true, edges: fileEdges };
    } catch (err) {
      if (err instanceof DeadlineExceededError) {
        // The underlying `processOneFile` promise was abandoned, not settled (see
        // `raceAgainstDeadline`'s doc comment) -- it may still be reading/writing
        // `openFileCache` for this file, so touching it here would race. The whole client is
        // about to be torn down by the caller's `shutdownSession` anyway. Deliberately no
        // `closeAndEvict` call on this path, matching today's behavior.
        return {
          ok: false,
          deadlineExceeded: true,
          reason: LSP_MESSAGES.batchTimedOut(timeoutMs),
        };
      }
      const reason = err instanceof Error ? err.message : String(err);
      const notApplicable =
        this.languageConfig.isNotApplicableFileError?.(reason) === true;
      if (!notApplicable) {
        this.logger.warn(LSP_MESSAGES.resolutionFailedForFile(file), {
          error: reason,
        });
      }
      this.closeAndEvict(client, file, state);
      return {
        ok: false,
        deadlineExceeded: false,
        reason,
        ...(notApplicable ? { notApplicable: true } : {}),
      };
    }
  }

  /** Tells the LSP server we're done with `handle`'s file for now and drops its cached symbols.
   *  Shared by the post-turn `closeAndEvict` call in `runOneSlot` and the LRU eviction path in
   *  `doOpenAndGetSymbols` -- both need the same delete-from-cache + `DID_CLOSE` notify, just
   *  triggered by a different event (a file's own queue turn ending vs. the cache hitting its
   *  size cap). */
  private closeOpenFile(
    client: LspJsonRpcClient,
    handle: OpenFileHandle,
    cache: Map<string, OpenFileHandle>,
  ): void {
    cache.delete(handle.relativePath);
    client.notify(LspMethods.DID_CLOSE, {
      textDocument: { uri: handle.uri },
    });
  }

  /** Tells the LSP server we're done with `file` for now and drops its cached symbols, as a
   *  cheap proactive shrink once a file's own queue turn finishes (`openFileCache` is
   *  batch-scoped -- see `processAllFiles`'s doc comment). This is complementary to, not a
   *  substitute for, `openAndGetSymbols`'s own `maxOpenFiles` LRU cap: a file opened
   *  transitively as some other callee's caller (`resolveReferenceEdge`) may already have been
   *  evicted by that cap before its own turn ever comes up in `files` -- this call is then a
   *  no-op, which is fine, since the cap is the real bound and this just keeps the cache smaller
   *  sooner. No-op if `file` was never actually opened (e.g. it failed before
   *  `openAndGetSymbols` ran) or was already evicted. */
  private closeAndEvict(
    client: LspJsonRpcClient,
    file: string,
    state: SharedBatchState,
  ): void {
    const handle = state.openFileCache.get(file);
    if (!handle) return;
    this.closeOpenFile(client, handle, state.openFileCache);
  }

  /** Post-loop reconciliation for `processAllFiles`: once the batch deadline has tripped, every
   *  file in `files` that never got a `filesProcessed`/`filesFailed` entry (never reached, or
   *  in flight when the deadline hit -- see `processAllFiles`'s own doc comment) is reported
   *  through the same `filesFailed` channel so callers can restage exactly the unreached files. */
  private markUnreachedFilesFailed(
    files: string[],
    filesProcessed: string[],
    filesFailed: EdgeResolutionOutcome["filesFailed"],
    timeoutMs: number,
  ): void {
    const reached = new Set([
      ...filesProcessed,
      ...filesFailed.map((f) => f.file),
    ]);
    for (const file of files) {
      if (!reached.has(file)) {
        filesFailed.push({
          file,
          reason: LSP_MESSAGES.batchTimedOut(timeoutMs),
          retryable: true,
        });
      }
    }
  }

  /** CONCURRENCY INVARIANT (Tier B K-way concurrency plan, D8): this function must never contain
   *  an `await`. Its lazy first-touch initialization (the `if (!fileState) { ... }` block below)
   *  is only race-free under K-way concurrency because it runs synchronously to completion once
   *  called -- adding an `await` anywhere in this function would split that critical section
   *  across an event-loop turn and reopen exactly the "two workers both initialize the same
   *  file's state" race this class is otherwise free of. If this function ever needs to await
   *  something, revisit this plan's Finding E and add real synchronization (a per-file async
   *  mutex keyed by `state.usedNodeKeysByFile`'s own key), do not assume the existing shape is
   *  still safe.
   *
   *  Looks up `file`'s disambiguation state, pre-assigning a key for *every* call-site symbol in
   *  `fileSymbols` (line-sorted) the first time this file is touched, then returns the one for
   *  `name`/`startLine`. Matters because this class discovers a file's symbols on demand (as
   *  callee, in `processOneFile`'s own loop; as caller, wherever `resolveReferenceEdge` first
   *  happens to find a reference landing in it) -- whichever symbol happened to be asked about
   *  *first* would otherwise win the bare key regardless of where it actually sits in the file,
   *  which usually won't match Tier A's own assignment (`persist-ast-graph.ts`'s
   *  `persistFileAndSymbolNodes`, which processes a file's parsed symbols as one coherent pass,
   *  not driven by which caller happens to reference which callee first). Pre-sorting by line
   *  before assigning keys converges Tier B's ordering onto Tier A's own within-list order for
   *  the common collision shape (two same-named functions/methods in one file) -- `extractFunctions`
   *  IS itself a source-order tree walk, so Tier A's `functions[]` is naturally line-sorted too.
   *  Line order between an item that's a *class as a whole* and a function/method sharing its name
   *  still isn't guaranteed to match Tier A's own functions-array-then-classes-array grouping (a
   *  rarer collision shape -- see `node-key.ts`'s doc comment for the still-residual gap this
   *  doesn't close). `startLine`s must already be 0-based (LSP's own `Position.line` is, matching
   *  Tier A's own `startLine` -- see `node-key.ts`).
   *
   *  `containerName` (GRPH-006) is the caller's own enclosing-class read (from
   *  `flattenCallSiteSymbols`/`findDeepestContainingSymbol`); it's only ever folded into the base
   *  key here, behind `this.languageConfig.supportsQualifiedContainment`, so a non-capable
   *  language's containment data -- if it ever leaked through -- can never produce a qualified key
   *  (locked decision: the gate must live here, not upstream). */
  /** GRPH-006 (Rust): the enclosing-container name recovered from the symbol tree is itself a
   *  `documentSymbol` name (e.g. rust-analyzer's `impl HaystackBuilder`), so it passes through the
   *  same per-language rewrite as any other name before filling `buildQualifiedBaseKey`'s
   *  `containerName` slot -- the hook's contract is "rewrites `documentSymbol` names before
   *  node_key construction", and a container read is a `documentSymbol` name. Gated on
   *  `supportsQualifiedContainment`, the same locked gate as the symbol-tree containment read
   *  itself; unused for a non-capable language even though a name would exist. */
  private qualifiedContainerName(containerName?: string): string | undefined {
    if (!this.languageConfig.supportsQualifiedContainment || !containerName) {
      return undefined;
    }
    return platformNormalizedKeyName(containerName, this.languageConfig);
  }

  private resolveNodeKeyForFile(
    state: SharedBatchState,
    file: string,
    fileSymbols: LspDocumentSymbol[],
    name: string,
    startLine: number,
    containerName?: string,
  ): string {
    let fileState = state.usedNodeKeysByFile.get(file);
    if (!fileState) {
      fileState = { used: new Set<string>([file]), resolved: new Map() };
      state.usedNodeKeysByFile.set(file, fileState);

      const sorted = [
        ...flattenCallSiteSymbols(fileSymbols, this.containmentKinds),
      ].sort(
        (a, b) =>
          a.symbol.selectionRange.start.line -
          b.symbol.selectionRange.start.line,
      );
      for (const { symbol, containerName: enclosed } of sorted) {
        const identity = `${symbol.name}@${symbol.selectionRange.start.line}`;
        if (fileState.resolved.has(identity)) continue;
        const nodeKey = buildUniqueNodeKey(
          fileState.used,
          buildQualifiedBaseKey(
            file,
            platformNormalizedKeyName(symbol.name, this.languageConfig),
            this.qualifiedContainerName(enclosed),
          ),
          symbol.selectionRange.start.line,
        );
        fileState.used.add(nodeKey);
        fileState.resolved.set(identity, nodeKey);
      }
    }

    const symbolIdentity = `${name}@${startLine}`;
    const cached = fileState.resolved.get(symbolIdentity);
    if (cached) return cached;

    // Not found in the pre-pass (e.g. the CLASS_SITE_KINDS filter excluded it, or it's a
    // synthetic lookup) -- fall back to resolving it directly against whatever state exists.
    const nodeKey = buildUniqueNodeKey(
      fileState.used,
      buildQualifiedBaseKey(
        file,
        platformNormalizedKeyName(name, this.languageConfig),
        this.qualifiedContainerName(containerName),
      ),
      startLine,
    );
    fileState.used.add(nodeKey);
    fileState.resolved.set(symbolIdentity, nodeKey);
    return nodeKey;
  }

  private async processOneFile(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    relativePath: string,
    callsByFile: EdgeResolutionRequest["callsByFile"],
    state: SharedBatchState,
  ): Promise<ResolvedCallEdge[]> {
    const callSites = callsByFile?.[relativePath];
    // Forward only when this language's own config has been explicitly flipped to "forward"
    // (FWD-004/D2) AND Tier A seeded this file's call sites (FWD-01/002) -- the provider config
    // is the single authoritative safety gate, independent of whether callsByFile happens to
    // carry data (Tier A's ast_call_sites persistence is language-agnostic, so data existing
    // alone is not safe-to-use — issue #11 plan A Slice 3, Finding A). The reverse pipeline
    // stays the default/fallback until a language's calibration slice proves `definition`
    // resolves its known call chains (FWD-04).
    if (
      this.languageConfig.definitionResolution === "forward" &&
      callSites &&
      callSites.length > 0
    ) {
      return this.processOneFileForward(
        client,
        workspaceRoot,
        relativePath,
        callSites,
        state,
      );
    }
    return this.processOneFileReverse(
      client,
      workspaceRoot,
      relativePath,
      state,
    );
  }

  private async processOneFileReverse(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    relativePath: string,
    state: SharedBatchState,
  ): Promise<ResolvedCallEdge[]> {
    const callee = await this.openAndGetSymbols(
      client,
      workspaceRoot,
      relativePath,
      state,
    );
    const callSiteSymbols = flattenCallSiteSymbols(
      callee.symbols,
      this.containmentKinds,
    );

    // Issue every symbol's `textDocument/references` in one burst before awaiting any of them
    // (issue #11 throughput fix). The client correlates requests by id and resolves each
    // independently, so `Promise.all` keeps the results zipped to `callSiteSymbols`' order while
    // overlapping the per-request round-trips the previous sequential `await` of each one left
    // fully serialized -- the dominant per-file cost at repo scale (vscode's ~24 symbols/file →
    // ~24 sequential round-trips/file). A rejected request still rejects the whole `Promise.all`,
    // so a hung `references` behaves exactly as it did when awaited inline. Edge resolution below
    // stays serial (one reference at a time), so `resolveReferenceEdge`'s shared-state mutations
    // to `openFileCache`/`usedNodeKeysByFile` remain serialized exactly as before.
    const referenceResults = await Promise.all(
      callSiteSymbols.map(({ symbol }) =>
        client.request<{ uri: string; range: LspRange }[]>(
          LspMethods.REFERENCES,
          {
            textDocument: { uri: callee.uri },
            position: symbol.selectionRange.start,
            context: { includeDeclaration: false },
          },
          this.requestTimeoutMs,
        ),
      ),
    );

    const edges: ResolvedCallEdge[] = [];
    const methodCalls: MethodCall[] = [];
    for (let i = 0; i < callSiteSymbols.length; i++) {
      const { symbol, containerName } = callSiteSymbols[i];
      const isMethod =
        symbol.kind !== LspSymbolKinds.FUNCTION || containerName !== undefined;
      const references = referenceResults[i] ?? [];
      const calleeNodeKey = toNodeKey(
        this.resolveNodeKeyForFile(
          state,
          relativePath,
          callee.symbols,
          symbol.name,
          symbol.selectionRange.start.line,
          containerName,
        ),
      );
      for (const ref of references) {
        const edge = await this.resolveReferenceEdge(
          client,
          workspaceRoot,
          ref,
          calleeNodeKey,
          callee,
          state,
        );
        if (!edge) continue;
        edges.push(edge);
        if (isMethod && edge.site) methodCalls.push({ edge, ref, symbol });
      }
    }
    await this.keepProvenMethodCalls(client, callee, methodCalls);
    return edges;
  }

  /** The references of a method include the calls through an interface or a trait, which can mean
   *  another type, also one that is not in the project. The definition of the call tells them apart. */
  private async keepProvenMethodCalls(
    client: LspJsonRpcClient,
    callee: OpenFileHandle,
    calls: readonly MethodCall[],
  ): Promise<void> {
    await Promise.all(
      calls.map(async ({ edge, ref, symbol }) => {
        const answer = await client
          .request<LspLocation[] | LspLocation | null>(
            LspMethods.DEFINITION,
            { textDocument: { uri: ref.uri }, position: ref.range.start },
            this.requestTimeoutMs,
          )
          // The link stays; without an answer it is only not verified.
          .catch(() => null);
        const found = [answer ?? []].flat();
        const isProven =
          found.length === 1 &&
          isSameFile(found[0].uri, callee.uri) &&
          containsPosition(symbol.range, found[0].range.start);
        if (!isProven) delete edge.site;
      }),
    );
  }

  /**
   * Forward Tier B pass for one file (FWD-01/002): this file is a *caller*, seeded with Tier A AST
   * call-site positions (`callsByFile`). Each call site's callee is resolved directly with
   * `textDocument/definition` — module resolution + symbol locate, not a project-wide reverse scan —
   * so a hub callee's many callers never each trigger an on-the-fly caller open (issue #11's
   * amplification). The caller file is already open here; each distinct target file is opened once
   * via the shared batch `openFileCache` (it is usually itself a queue file, so it is already
   * cached). Edge shape/node_keys are identical to the reverse path (FWD-03): source = the enclosing
   * call-site symbol of the call position; target = the enclosing symbol of the definition's
   * resolved position.
   */
  private async processOneFileForward(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    relativePath: string,
    callSites: EdgeResolutionCallSite[],
    state: SharedBatchState,
  ): Promise<ResolvedCallEdge[]> {
    const caller = await this.openAndGetSymbols(
      client,
      workspaceRoot,
      relativePath,
      state,
    );
    const edges: ResolvedCallEdge[] = [];

    // Issue every call site's `definition` in one pipelined burst — the same ordering-preserving
    // `Promise.all` as the reverse pass (issue #11 fix), so per-call-site module-resolution
    // round-trips overlap instead of serializing. The client correlates by id, so each result stays
    // zipped to its call site.
    const definitions = await Promise.all(
      callSites.map(async (callSite) => {
        try {
          const result = await client.request<
            | { uri: string; range: LspRange }[]
            | { uri: string; range: LspRange }
            | null
          >(
            LspMethods.DEFINITION,
            {
              textDocument: { uri: caller.uri },
              position: {
                line: callSite.startLine,
                character: callSite.startColumn,
              },
            },
            this.requestTimeoutMs,
          );
          return { result } as const;
        } catch (error) {
          if (
            hasCallSiteVerificationIdentity(callSite) &&
            error instanceof Error &&
            error.message ===
              LSP_MESSAGES.requestTimedOut(
                LspMethods.DEFINITION,
                this.requestTimeoutMs,
              )
          ) {
            return { timedOut: true } as const;
          }
          throw error;
        }
      }),
    );

    for (let i = 0; i < callSites.length; i++) {
      const callSite = callSites[i];
      const { startLine, startColumn } = callSite;
      const response = definitions[i];

      if (hasCallSiteVerificationIdentity(callSite)) {
        await this.applySiteBoundDefinitionResult(
          client,
          workspaceRoot,
          relativePath,
          callSite,
          response,
          state,
        );
        continue;
      }
      if ("timedOut" in response) {
        continue;
      }
      const target = await this.resolveFirstDefinitionTarget(
        client,
        workspaceRoot,
        relativePath,
        response.result,
        state,
      );
      if (!target) continue;
      const { targetNodeKey } = target;

      const sourceNodeKey = this.callerNodeKey(state, caller, {
        line: startLine,
        character: startColumn,
      });

      if (sourceNodeKey !== targetNodeKey) {
        edges.push({
          sourceNodeKey,
          targetNodeKey,
          source: EdgeResolutionSources.LSP,
          ...(state.collectCallEvidence ? { requiresCallEvidence: true } : {}),
          ...(target.unique
            ? siteEvidence(caller, target.file, {
                line: startLine,
                character: startColumn,
              })
            : {}),
        });
      }
    }
    return edges;
  }

  private async applySiteBoundDefinitionResult(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    relativePath: string,
    callSite: VerifiedCallSiteRequest,
    response: ForwardDefinitionResponse,
    state: SharedBatchState,
  ): Promise<void> {
    const evidence = callSiteVerificationBase(callSite);
    if ("timedOut" in response) {
      state.callSiteResults.push({ ...evidence, outcome: "timeout" });
      return;
    }
    const locations = response.result
      ? Array.isArray(response.result)
        ? response.result
        : [response.result]
      : [];
    if (locations.length !== 1) {
      state.callSiteResults.push({
        ...evidence,
        outcome: locations.length === 0 ? "no-result" : "multi-location",
      });
      return;
    }
    const [location] = locations;
    if (this.isExternalDefinition(workspaceRoot, location.uri)) {
      state.callSiteResults.push({ ...evidence, outcome: "external" });
      return;
    }
    const target = await this.resolveTargetNodeKey(
      client,
      workspaceRoot,
      relativePath,
      location,
      state,
    );
    if (!target) {
      state.callSiteResults.push({ ...evidence, outcome: "no-result" });
      return;
    }
    state.callSiteResults.push({
      ...evidence,
      outcome: "unique-local",
      targetNodeKey: target.targetNodeKey,
    });
    // Site-bound evidence uses the transactional resolution projection. Do not also emit a
    // site-specific edge through the aggregate channel: it cannot encode signature quarantine.
  }

  private isExternalDefinition(workspaceRoot: string, uri: string): boolean {
    try {
      const relativePath = path.relative(workspaceRoot, fileURLToPath(uri));
      return path.isAbsolute(relativePath) || relativePath.startsWith("..");
    } catch {
      return false;
    }
  }

  /** Normalizes a `textDocument/definition` answer (null, a single Location, or a Location[] — e.g.
   *  overloads / multi-module results) down to the first target attributable to an in-workspace edge
   *  (slice-2 spec: "first in-workspace wins, logged"). Candidates that `resolveTargetNodeKey`
   *  declines (out-of-workspace, same-file, or unresolvable) are skipped; if the call site's first
   *  result is rejected and a later one is used, the jump is logged at debug so the pick is
   *  observable. Returns `undefined` when no candidate yields an edge (IMPT-002: never invent one). */
  private async resolveFirstDefinitionTarget(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    sourceRelative: string,
    result:
      | { uri: string; range: LspRange }[]
      | { uri: string; range: LspRange }
      | null,
    state: SharedBatchState,
  ): Promise<
    { targetNodeKey: string; file: OpenFileHandle; unique: boolean } | undefined
  > {
    if (!result) return undefined;
    const locations = Array.isArray(result) ? result : [result];
    for (let i = 0; i < locations.length; i++) {
      const target = await this.resolveTargetNodeKey(
        client,
        workspaceRoot,
        sourceRelative,
        locations[i],
        state,
      );
      if (target) {
        if (i > 0) {
          this.logger.debug(
            LSP_MESSAGES.skippedMultiLocationDefinition(sourceRelative),
          );
        }
        return { ...target, unique: locations.length === 1 };
      }
    }
    return undefined;
  }

  /** Resolves a `textDocument/definition` result location to the callee's workspace node_key, or
   *  `undefined` when the target can't be attributed an edge honestly (IMPT-002). Mirrors
   *  `resolveReferenceEdge`'s guards exactly: a definition outside the workspace (TypeScript's
   *  %LOCALAPPDATA% ATA cache, a vendored @types dir, or — on Windows — a cross-drive location where
   *  `path.relative` returns the target's own absolute path) has no graph node to key; a
   *  same-file definition is already covered by Tier A's own AST `calls` edges and is dropped. The
   *  target symbol is the enclosing call-site-kind symbol at the definition position
   *  (GRPH-006 containment via `findDeepestContainingSymbol`); a definition landing outside any
   *  call-site symbol falls back to the file-level key, exactly as the reverse pass does for a
   *  caller whose reference sits outside a call-site symbol. */
  private async resolveTargetNodeKey(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    sourceRelative: string,
    location: { uri: string; range: LspRange },
    state: SharedBatchState,
  ): Promise<{ targetNodeKey: string; file: OpenFileHandle } | undefined> {
    const targetPath = path.relative(
      workspaceRoot,
      fileURLToPath(location.uri),
    );
    if (path.isAbsolute(targetPath) || targetPath.startsWith("..")) {
      return undefined;
    }
    const targetRelative = toNodeKey(targetPath);
    if (targetRelative === sourceRelative) return undefined;

    const targetFile = await this.openAndGetSymbols(
      client,
      workspaceRoot,
      targetRelative,
      state,
    );
    const enclosing = findDeepestContainingSymbol(
      targetFile.symbols,
      location.range.start,
      this.containmentKinds,
    );
    const targetNodeKey =
      enclosing && CALL_SITE_KINDS.has(enclosing.symbol.kind)
        ? toNodeKey(
            this.resolveNodeKeyForFile(
              state,
              targetRelative,
              targetFile.symbols,
              enclosing.symbol.name,
              enclosing.symbol.selectionRange.start.line,
              enclosing.containerName,
            ),
          )
        : targetRelative;
    return { targetNodeKey, file: targetFile };
  }

  /** The function around a call, or the file for a call outside of any. */
  private callerNodeKey(
    state: SharedBatchState,
    file: OpenFileHandle,
    position: LspPosition,
  ): string {
    const caller = findDeepestContainingSymbol(
      file.symbols,
      position,
      this.containmentKinds,
      CALL_SITE_KINDS,
    );
    if (!caller) return file.relativePath;
    return toNodeKey(
      this.resolveNodeKeyForFile(
        state,
        file.relativePath,
        file.symbols,
        caller.symbol.name,
        caller.symbol.selectionRange.start.line,
        caller.containerName,
      ),
    );
  }

  private async resolveReferenceEdge(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    ref: { uri: string; range: LspRange },
    calleeNodeKey: string,
    callee: OpenFileHandle,
    state: SharedBatchState,
  ): Promise<ResolvedCallEdge | undefined> {
    const refPath = path.relative(workspaceRoot, fileURLToPath(ref.uri));
    // A reference outside the workspace (e.g. TypeScript's global Automatic Type Acquisition
    // cache under %LOCALAPPDATA%, a vendored @types package, or any file the LSP resolved from
    // outside this project) has no corresponding graph node to attribute an edge to. On Windows,
    // `path.relative()` can't express a path across drive letters (D:\...\repo vs
    // C:\Users\...\AppData\...) and returns the target's own absolute path unchanged instead of
    // a `..`-relative one — silently feeding an absolute path into `openAndGetSymbols`'s
    // `path.join(workspaceRoot, relativePath)` below (via the recursive call this method makes),
    // producing an unopenable `D:\...\repo\C:\Users\...` path and failing the whole file's batch.
    // `startsWith("..")` catches the same-drive case (a reference above workspaceRoot);
    // `isAbsolute` catches the cross-drive one.
    if (path.isAbsolute(refPath) || refPath.startsWith("..")) {
      return undefined;
    }
    const refRelative = toNodeKey(refPath);
    if (refRelative === callee.relativePath) return undefined;

    const caller = await this.openAndGetSymbols(
      client,
      workspaceRoot,
      refRelative,
      state,
    );
    const sourceNodeKey = this.callerNodeKey(state, caller, ref.range.start);

    return {
      sourceNodeKey,
      targetNodeKey: calleeNodeKey,
      source: EdgeResolutionSources.LSP,
      ...(sourceNodeKey === caller.relativePath
        ? {
            topLevelReference: {
              file: caller.relativePath,
              line: ref.range.start.line,
              column: ref.range.start.character,
            },
          }
        : {}),
      ...(state.collectCallEvidence ? { requiresCallEvidence: true } : {}),
      ...siteEvidence(caller, callee, ref.range.start),
    };
  }

  private async openAndGetSymbols(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    relativePath: string,
    state: SharedBatchState,
  ): Promise<OpenFileHandle> {
    // Synchronous critical section (D5/Finding E) -- cache check, in-flight check, and in-flight
    // registration must complete with zero `await`s between them, or two concurrent callers can
    // both decide "not cached, not in flight" for the same path and each issue their own
    // DID_OPEN/documentSymbol (a stampede -- also an LSP protocol violation: didOpen twice for one
    // URI without an intervening didClose).
    const cache = state.openFileCache;
    const cached = cache.get(relativePath);
    if (cached) {
      // Bump recency: `Map` iteration order is insertion order, so deleting then re-setting the
      // same key moves it to the end -- making the cache's first key always the
      // least-recently-used entry for the eviction loop below.
      cache.delete(relativePath);
      cache.set(relativePath, cached);
      return cached;
    }
    const inFlight = state.inFlightOpens.get(relativePath);
    if (inFlight) return inFlight;

    const openPromise = this.doOpenAndGetSymbols(
      client,
      workspaceRoot,
      relativePath,
      state,
    ).finally(() => state.inFlightOpens.delete(relativePath));
    state.inFlightOpens.set(relativePath, openPromise); // registration, still synchronous
    return openPromise;
  }

  /** Selects the least-recently-used *unpinned* entry to evict (D7) -- `Map` iteration order is
   *  insertion order, and `openAndGetSymbols`'s recency bump (delete+re-set on cache hit) keeps
   *  the least-recently-used entry first, exactly as today's single-threaded LRU relied on.
   *  Skips any path in `state.pinnedPaths` -- a file currently owned by another in-flight
   *  worker's own turn (see D7's rationale: only the *own*-file case needs protection, since every
   *  other opened file's `.symbols` are read synchronously into a local variable once and never
   *  referenced again by URI). Returns `undefined` when every cached entry is pinned -- the caller
   *  (`doOpenAndGetSymbols`'s while-loop) then breaks and accepts bounded overshoot (at most `K-1`
   *  documents over `maxOpenFiles`, since at most `K` files can ever be pinned at once) rather
   *  than spin forever waiting for a pin that won't release until some other worker's turn ends.
   *  This also closes a pre-existing latent bug at K=1: a file with more distinct call-site
   *  targets than `maxOpenFiles` could already, today, evict its own just-opened self if
   *  `relativePath` happened to be the oldest entry at the moment of its own re-lookup -- pinning
   *  closes this for good, at every K including `1`. */
  private pickEvictionVictim(
    state: SharedBatchState,
  ): OpenFileHandle | undefined {
    for (const [key, handle] of state.openFileCache) {
      if (!state.pinnedPaths.has(key)) return handle;
    }
    return undefined;
  }

  private async doOpenAndGetSymbols(
    client: LspJsonRpcClient,
    workspaceRoot: string,
    relativePath: string,
    state: SharedBatchState,
  ): Promise<OpenFileHandle> {
    // D6: count in-flight opens against the cap, not just settled cache entries -- otherwise K
    // concurrent opens can each independently see room under `maxOpenFiles` and the server
    // transiently holds more than `maxOpenFiles` documents open at once. NOTE: this call's own
    // slot is deliberately NOT yet in `state.inFlightOpens` while this loop runs --
    // `openAndGetSymbols` evaluates this whole function body synchronously up to the first
    // `await` below *before* it registers the returned promise in `inFlightOpens` -- so `>=`
    // (evict until the total, once this call's own about-to-be-registered slot is added, is at
    // most `maxOpenFiles`) is correct here, not `>`.
    while (
      state.openFileCache.size + state.inFlightOpens.size >=
      this.maxOpenFiles
    ) {
      const victim = this.pickEvictionVictim(state);
      if (!victim) break; // every open entry is pinned (Phase 4+); accept bounded overshoot
      this.closeOpenFile(client, victim, state.openFileCache);
    }

    const absolutePath = resolveLspWorkspacePath(workspaceRoot, relativePath);
    const content = await fs.readFile(absolutePath, UTF8_ENCODING);
    const uri = pathToFileURL(absolutePath).toString();

    client.notify(LspMethods.DID_OPEN, {
      textDocument: {
        uri,
        languageId: this.languageIdFor(relativePath),
        version: 1,
        text: content,
      },
    });

    const raw = await client.request<
      (LspDocumentSymbol | LspSymbolInformation)[] | null
    >(
      LspMethods.DOCUMENT_SYMBOL,
      { textDocument: { uri } },
      this.requestTimeoutMs,
    );
    const symbols = normalizeDocumentSymbols(raw);

    const handle: OpenFileHandle = {
      relativePath,
      uri,
      symbols,
      hashes: state.collectCallEvidence ? fileHashes(content) : undefined,
    };
    state.openFileCache.set(relativePath, handle);
    return handle;
  }
}

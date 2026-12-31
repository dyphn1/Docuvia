import type {
  CallSiteLspResolutionResult,
  CallSiteResolutionClass,
} from "./graph-store.interfaces.js";

/** How a link was found. A language server is the authority; an inferred link needs a
 *  `confidence` and loses against it. */
export const EdgeResolutionSources = {
  LSP: "lsp",
  LLM_INFERRED: "llm-inferred",
} as const;
export type EdgeResolutionSource =
  (typeof EdgeResolutionSources)[keyof typeof EdgeResolutionSources];

/** A call from one file to another, by node key. The caller looks the ids up when it stores the
 *  link, and drops it when one is missing. */
export interface ResolvedCallEdge {
  sourceNodeKey: string;
  targetNodeKey: string;
  source: EdgeResolutionSource;
  /** Required when `source` is `llm-inferred` (§8b); absent/ignored for `lsp` edges, which are
   *  authoritative by construction. */
  confidence?: number;
  /** The server returned a candidate that still needs a unique call-site match. */
  requiresCallEvidence?: boolean;
  /** Where the server found a reference outside any function. It can also be an import or a value
   *  read, so it needs a call that the parser saw there. */
  topLevelReference?: { file: string; line: number; column: number };
  /** A single server answer. References still need an exact AST call at this position. */
  site?: {
    file: string;
    line: number;
    column: number;
    targetFile: string;
    callerHashes: string[];
    targetHashes: string[];
  };
}

/** Result of a provider's pre-flight readiness check (phase1-decision-integration.md §8c's
 *  environment gate + §8b's honest-degradation reason). */
export interface EdgeResolutionAvailability {
  available: boolean;
  /** Human-readable reason when `available` is `false` — surfaced in JSONL logs and (Slice 5)
   *  `doctor`. Always present when `available` is `false`. */
  reason?: string;
}

export interface EdgeResolutionFileFailure {
  file: string;
  reason: string;
  /** `false` when another attempt cannot help, for example without package metadata. The file is
   *  then not queued again. */
  retryable?: boolean;
  /** The file does not belong to the project of the server, for example excluded by tsconfig.
   *  Not an error, and not queued again. */
  notApplicable?: boolean;
}

/** `unavailableReason` means that nothing ran: `edges` is empty and the graph stays as it was.
 *  Otherwise `filesFailed` are queued again. */
export interface EdgeResolutionOutcome {
  edges: ResolvedCallEdge[];
  filesProcessed: string[];
  filesFailed: EdgeResolutionFileFailure[];
  /** Optional additive evidence channel. Legacy providers continue to report aggregate edges. */
  callSiteResults?: CallSiteLspResolutionResult[];
  unavailableReason?: string;
  /** An error that the server reported while it went on answering. */
  serverError?: string;
}

/** The position of a call, from 0. The server says what it calls; `targetFunction` is for the
 *  log only. */
export interface EdgeResolutionCallSite {
  targetFunction: string;
  startLine: number;
  startColumn: number;
  /** Portable Phase 3 identity, present only when the same source snapshot was verified. */
  callSiteKey?: string;
  /** Resolution evidence paired with `callSiteKey`; never inferred from receiver/callee text. */
  ruleSignature?: string;
  resolutionClass?: CallSiteResolutionClass;
  verificationPolicyVersion?: string;
  /** The exact source bytes whose portable identity was checked by the caller. */
  sourceContentHash?: string;
  /** Current selected target at the same call-site key and source hash. */
  expectedTargetNodeKey?: string | null;
  /** Workspace-local effective class after quarantine overlay; `resolutionClass` stays source truth. */
  effectiveResolutionClass?: CallSiteResolutionClass;
  /** `canary` is a deterministic sample of an already-certified proven signature. */
  verificationMode?: "tier-b" | "canary";
}

/** Reproducible local scheduling metadata attached to each TypeScript LSP request. */
export interface CallResolutionCanaryRequestMetadata {
  policyVersion: string;
  sampleRate: number;
  stratification: "rule-signature";
  hashInputFields: ["callSiteKey", "ruleSignature"];
  selectedCallSiteKeysByRuleSignature: Record<string, string[]>;
  ruleOverriddenCallSiteKeysByRuleSignature: Record<string, string[]>;
}

export interface EdgeResolutionRequest {
  /** Preserve individual positions for local verification, including repeated calls. */
  collectCallEvidence?: boolean;
  workspaceRoot: string;
  /** Workspace-relative paths, already language-dispatched (§8e) to this provider's supported
   *  language(s) -- the provider itself never re-checks language support. */
  files: string[];
  /** Call sites by file, to go from a call to its definition. A file without an entry is
   *  searched the other way round, for references. */
  callsByFile?: Record<string, EdgeResolutionCallSite[]>;
  /** Local Phase 4 sampling ledger; not exported to knowledge snapshots. */
  callResolutionCanary?: CallResolutionCanaryRequestMetadata;
  /** The folder that the server loads, for example one project of a workspace. `files` stay
   *  relative to `workspaceRoot`. */
  serverRoot?: string;
}

/** All optional. Without `binaryOverride` the provider looks in `node_modules/.bin` and then
 *  asks `npx --no-install`. */
export interface EdgeResolutionProviderConfig {
  /** The server to start instead: a path, or a command on the PATH. */
  binaryOverride?: string;
  /** Args passed to `binaryOverride`/the resolved binary (e.g. `["--stdio"]`). */
  argsOverride?: string[];
  /** ms for the whole batch and also for one request. `0` waits without limit. */
  timeoutMs?: number;
  /** Files that are open in one server at a time; the one not used for longest is closed. */
  maxOpenFiles?: number;
  /** Files processed at once by one server, 1 by default. Changes the speed, never the result. */
  maxConcurrentFiles?: number;
  /** Server processes, each with a part of the files. Changes the speed, never the result; every
   *  one needs its own memory. */
  maxProcesses?: number;
  /** MB for all server processes together; by default a share of the memory of the machine.
   *  Limits how many are started. */
  maxProcessMemoryMb?: number;
  /** MB that one server is expected to need. */
  processMemoryEstimateMb?: number;
  /** ms to wait after the start, because a server can answer with nothing until it has loaded
   *  the project. Overrides the value of the language. */
  coldStartSettleMs?: number;
  /** ms between two checks whether the server is ready. 5000 by default. */
  coldStartPollMs?: number;
  /** ms to wait at most; the batch then goes on. 120000 by default. */
  coldStartMaxWaitMs?: number;
}

export interface IEdgeResolutionProvider {
  readonly name: string;
  /** Optional. A provider never reads `process.env` itself. */
  configure(config: EdgeResolutionProviderConfig): void;
  /** Whether the server and the project are ready. Never throws. */
  checkAvailability(workspaceRoot: string): Promise<EdgeResolutionAvailability>;
  /** Never throws for a missing server, a timeout or a failed file; the outcome says so. */
  resolveEdges(request: EdgeResolutionRequest): Promise<EdgeResolutionOutcome>;
}

/** The languages that have a server. A provider is registered under this name. */
export const TIER_B_LANGUAGE_IDS = {
  TYPESCRIPT: "typescript",
  PYTHON: "python",
  GO: "go",
  RUST: "rust",
  JAVA: "java",
  CPP: "cpp",
  CSHARP: "csharp",
  PHP: "php",
  RUBY: "ruby",
} as const;
export type TierBLanguageId =
  (typeof TIER_B_LANGUAGE_IDS)[keyof typeof TIER_B_LANGUAGE_IDS];

import type {
  L2NodeRow,
  L3NodeRow,
  NodeLinkRow,
  ProjectFileSnapshotMetadata,
  SnapshotCallResolutionRow,
  SnapshotCallSiteRow,
} from "./graph-store.interfaces.js";

export interface SnapshotVersionedPayload<T> {
  version: number;
  payload: T;
}

export interface SnapshotCapabilities {
  /** Raw persisted JSON is retained so hydration can use the strict impact evidence decoder. */
  dynamicDependencyEvidence?: SnapshotVersionedPayload<string>;
  /** Call-site rows live in their own JSONL file; this section versions that file's shape. */
  callSites?: { version: number };
  /** Per-site resolution class, verification, dependency and candidate state. */
  callResolutions?: { version: number };
  /** Caller policy applied uniformly to every persisted `calls` edge. */
  callsProjectionCallerPolicy?: { version: number; policy: string };
}

export interface SnapshotMetadata {
  project?: { name: string; repoUrl: string };
  files: ProjectFileSnapshotMetadata[];
  /** Source HEAD represented by this graph; restores status graph freshness after hydrate. */
  lastIngestedSourceSha?: string;
  /** Explicit version of the knowledge snapshot metadata and capability sections. */
  snapshotVersion?: number;
  capabilities?: SnapshotCapabilities;
}

/**
 * Renders the local knowledge graph's current state (already persisted to `IGraphStore` by
 * `init`/`sync`) into a git-diffable directory shape — `graph/nodes.jsonl`, `graph/edges.jsonl`,
 * and one markdown file per file/symbol node under `knowledge/` — that `snapshot` then packs
 * onto the hidden knowledge branch via `IKnowledgeGitService.packSnapshotToKnowledgeBranch()`.
 * Domain Core logic (`lib/core`): pure directory rendering, no git operations of its own.
 */
export interface SnapshotRenderInput {
  /** Directory to render into (typically a scratch temp dir, packed onto a branch and discarded afterwards). */
  outDir: string;
  // The rows can be getters: each is read once, when it is written.
  l2Rows: L2NodeRow[];
  linkRows: NodeLinkRow[];
  /** Project-portable Tier A call sites. When present, an empty list is a complete empty set. */
  callSites?: SnapshotCallSiteRow[];
  /** Current per-site resolution evidence, separate from raw AST call-site rows. */
  callResolutions?: SnapshotCallResolutionRow[];
  /**
   * Exportable L3 decision rows (`IGraphStore.l3.getAllExportable()`'s output). When present, the
   * renderer additionally writes one `knowledge/_l3/<content_hash>.md` card per resolvable row —
   * the Orchestration layer passes the rows straight through and never touches card rendering
   * itself (issue #206). Optional so existing callers/mocks stay valid.
   */
  l3Rows?: L3NodeRow[];
  /** Project/file metadata needed for a lossless snapshot -> hydrate round-trip. */
  metadata?: SnapshotMetadata;
}

export interface SnapshotRenderResult {
  nodesWritten: number;
  edgesWritten: number;
  markdownFilesWritten: number;
  /** Per-node markdown-write failures (e.g. an unwritable path) that were skipped rather than aborting the whole render. */
  errors: string[];
}

export interface ISnapshotRenderer {
  render(input: SnapshotRenderInput): Promise<SnapshotRenderResult>;
}

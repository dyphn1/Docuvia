import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  CallSiteVerificationStatuses,
  type ISnapshotRenderer,
  type SnapshotRenderInput,
  type SnapshotRenderResult,
  type SnapshotCallSiteRow,
  type SnapshotCallResolutionRow,
  type TopologyNodeKind,
  KNOWLEDGE_SNAPSHOT_FORMAT_VERSION,
  SNAPSHOT_CALL_SITES_JSONL_FILE_NAME,
  SNAPSHOT_CALL_RESOLUTIONS_JSONL_FILE_NAME,
  LinkTypes,
  UTF8_ENCODING,
  DocuviaError,
  ErrorCodes,
  TopologyNodeKinds,
} from "@workspace/contracts";
import { GitConstants } from "@workspace/contracts";
import { GitMessages } from "./git-constants.js";
import {
  computeL2GitPathsByNodeId,
  lastKnownPath,
  renderL3Card,
} from "./l3-card-renderer.js";
import { toL2NodeId } from "../constants/node-ids.js";

// Bounded concurrency for the per-symbol/per-file markdown write loop below, mirroring old
// Docuvia's `GitNativePersistenceService.processEvents()`: running these fully sequentially (one
// fs call at a time) dominated `snapshot`'s wall-clock time on repos with tens of thousands of
// small files.
const MARKDOWN_WRITE_CONCURRENCY = os.cpus().length * 4;

interface RenderNode {
  id: string;
  kind: TopologyNodeKind;
  name: string;
  type: string;
  filePath?: string;
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function compareNullableText(
  left: string | null,
  right: string | null,
): number {
  if (left === null) return right === null ? 0 : -1;
  if (right === null) return 1;
  return compareText(left, right);
}

function compareCallSites(
  left: SnapshotCallSiteRow,
  right: SnapshotCallSiteRow,
): number {
  return (
    compareText(left.filePath, right.filePath) ||
    compareText(left.targetFunction, right.targetFunction) ||
    left.startLine - right.startLine ||
    left.startColumn - right.startColumn ||
    compareNullableText(left.calleeName, right.calleeName) ||
    compareNullableText(left.receiverText, right.receiverText) ||
    compareNullableText(left.calleeKind, right.calleeKind)
  );
}

function compareCallResolutions(
  left: SnapshotCallResolutionRow,
  right: SnapshotCallResolutionRow,
): number {
  return left.callSiteKey < right.callSiteKey
    ? -1
    : left.callSiteKey > right.callSiteKey
      ? 1
      : 0;
}

/** Lines that are put together before they are written. */
const LINES_AT_ONCE = 1000;

/** Writes one line per row, without holding the text of all of them. */
async function writeJsonLines<T>(
  file: string,
  rows: readonly T[],
  toValue: (row: T) => unknown,
): Promise<void> {
  const handle = await fs.open(file, "w");
  try {
    for (let at = 0; at < rows.length; at += LINES_AT_ONCE) {
      let text = "";
      for (const row of rows.slice(at, at + LINES_AT_ONCE)) {
        text += `${JSON.stringify(toValue(row))}\n`;
      }
      await handle.writeFile(text, UTF8_ENCODING);
    }
  } finally {
    await handle.close();
  }
}

/** With these a snapshot would lack files at random, unlike with a name that no file can have. */
const DISK_FAILURES = new Set(["ENOSPC", "EDQUOT", "EIO", "EROFS", "EMFILE"]);

function isDiskFailure(err: unknown): boolean {
  return DISK_FAILURES.has((err as NodeJS.ErrnoException)?.code ?? "");
}

/** macOS and Windows take `Name.md` and `name.md` for one file. */
function sameFileKey(file: string): string {
  return process.platform === "linux" ? file : file.toLowerCase();
}

/**
 * Renders the current knowledge-graph state (already persisted to `IGraphStore`) into the
 * git-diffable directory shape `snapshot` packs onto the hidden knowledge branch — `graph/
 * nodes.jsonl`, `graph/edges.jsonl`, one markdown file per file/symbol node under `knowledge/`,
 * and (when the caller passes `l3Rows`) one `knowledge/_l3/<content_hash>.md` decision card per
 * exportable L3 row. Pure directory rendering (Domain Core, no git operations of its own — see
 * `KnowledgeGitService.packSnapshotToKnowledgeBranch()` for the git-write step).
 *
 * A node is classified "file" vs "symbol" by whether it's the target of a `contains` link — the
 * same convention `TopologyBuilderService` uses (see `lib/core/src/topology/
 * topology-builder.service.ts`), rather than name/path comparison, since `persist-ast-graph.ts`
 * currently persists every node (file, function, class) with `type: "module"`.
 */
export class SnapshotRendererService implements ISnapshotRenderer {
  public async render(
    input: SnapshotRenderInput,
  ): Promise<SnapshotRenderResult> {
    const {
      outDir,
      l2Rows,
      linkRows,
      l3Rows,
      metadata,
      callSites,
      callResolutions,
    } = input;

    const graphDir = path.join(outDir, GitConstants.GRAPH_DIR_NAME);
    const knowledgeDir = path.join(outDir, GitConstants.KNOWLEDGE_DIR_NAME);
    await fs.mkdir(graphDir, { recursive: true });
    await fs.mkdir(knowledgeDir, { recursive: true });

    const filePathById = new Map<number, string | undefined>();
    for (const row of l2Rows)
      filePathById.set(row.id, parsePathPattern(row.path_patterns));

    // A node is a "symbol" iff some `contains` link targets it; its containing file's id comes
    // from that same link's source.
    const containingFileIdByNodeId = new Map<number, number>();
    for (const link of linkRows) {
      if (link.link_type === LinkTypes.CONTAINS) {
        containingFileIdByNodeId.set(link.target_node_id, link.source_node_id);
      }
    }

    // node_key (STOR-005) is the deterministic, cross-machine export identity; rowid ("l2:<id>")
    // is only a fallback for rows persisted before the node_key column existed.
    const nodeKeyById = new Map<number, string>();
    for (const row of l2Rows)
      nodeKeyById.set(row.id, row.node_key ?? toL2NodeId(row.id));

    // Sorted by the exported node_key/id, not left in `l2Rows`' raw SQL row order: that order
    // tracks insertion (rowid) order, which in turn tracks AST-parse/worker-pool completion
    // timing (see `AstProcessingService.processFiles()`) rather than anything about the source
    // commit itself. Two ingestions of the identical commit that persisted nodes in a different
    // order previously produced byte-different `nodes.jsonl`/`edges.jsonl` -- and therefore a
    // different knowledge-branch tree hash -- for identical logical content. Sorting here makes
    // the rendered snapshot a pure function of graph *content*, independent of persistence order.
    const nodes: RenderNode[] = l2Rows
      .map((row) => {
        const containingFileId = containingFileIdByNodeId.get(row.id);
        return {
          id: nodeKeyById.get(row.id)!,
          kind:
            containingFileId !== undefined
              ? TopologyNodeKinds.SYMBOL
              : TopologyNodeKinds.FILE,
          name: row.name,
          type: row.type,
          filePath:
            containingFileId !== undefined
              ? filePathById.get(containingFileId)
              : filePathById.get(row.id),
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id));

    const edges = linkRows
      .map((link) => ({
        source:
          nodeKeyById.get(link.source_node_id) ??
          toL2NodeId(link.source_node_id),
        target:
          nodeKeyById.get(link.target_node_id) ??
          toL2NodeId(link.target_node_id),
        type: link.link_type,
      }))
      .sort(
        (a, b) =>
          a.source.localeCompare(b.source) ||
          a.target.localeCompare(b.target) ||
          a.type.localeCompare(b.type),
      );

    if (nodes.length > 0) {
      await writeJsonLines(
        path.join(graphDir, GitConstants.NODES_JSONL_NAME),
        nodes,
        (node) => ({
          id: node.id,
          type: node.kind,
          name: node.name,
          filePath: node.filePath,
        }),
      );
    }
    if (edges.length > 0) {
      await writeJsonLines(
        path.join(graphDir, GitConstants.EDGES_JSONL_NAME),
        edges,
        (edge) => edge,
      );
    }

    await this.writeCallSites(graphDir, callSites);
    await this.writeCallResolutions(graphDir, callResolutions);

    await this.writeSnapshotMetadata(graphDir, metadata, {
      nodes: nodes.length,
      edges: edges.length,
    });

    const { markdownFilesWritten, errors } = await this.writeMarkdownFiles(
      knowledgeDir,
      nodes,
    );

    if (l3Rows && l3Rows.length > 0) {
      await this.writeL3Cards(outDir, l3Rows, l2Rows, linkRows);
    }

    return {
      nodesWritten: nodes.length,
      edgesWritten: edges.length,
      markdownFilesWritten,
      errors,
    };
  }

  private async writeMarkdownFiles(
    knowledgeDir: string,
    nodes: readonly RenderNode[],
  ): Promise<{ markdownFilesWritten: number; errors: string[] }> {
    // Per-node failures (e.g. a malformed/AST-derived `filePath`/`name` that still resolves
    // outside `knowledgeDir` after sanitization) are collected here rather than failing the whole
    // snapshot.
    const errors: string[] = [];
    let markdownFilesWritten = 0;
    const attempt = async (node: RenderNode, work: () => unknown) => {
      try {
        await work();
      } catch (err) {
        if (isDiskFailure(err)) throw err;
        errors.push(
          GitMessages.failedToWriteMarkdown(
            node.id,
            node.name,
            err instanceof Error ? err.message : String(err),
          ),
        );
      }
    };

    // Several symbols can have one file (a name in two impl blocks). Always the last one gets it,
    // or the same graph gives another snapshot each time.
    const nodeByFile = new Map<string, RenderNode>();
    for (const node of nodes) {
      await attempt(node, () => {
        const mdPath = markdownPathFor(knowledgeDir, node);
        if (mdPath) nodeByFile.set(sameFileKey(mdPath), node);
      });
    }
    const waiting = nodeByFile.values();
    const writeWaiting = async () => {
      for (const node of waiting) {
        await attempt(node, async () => {
          await this.writeMarkdown(markdownPathFor(knowledgeDir, node)!, node);
          markdownFilesWritten++;
        });
      }
    };
    await Promise.all(
      Array.from({ length: MARKDOWN_WRITE_CONCURRENCY }, writeWaiting),
    );
    return { markdownFilesWritten, errors };
  }

  private async writeSnapshotMetadata(
    graphDir: string,
    metadata: SnapshotRenderInput["metadata"],
    counts: { nodes: number; edges: number },
  ): Promise<void> {
    const snapshotMetadata = metadata ?? { files: [] };
    const metadataData = {
      ...(snapshotMetadata.project
        ? {
            project: {
              name: snapshotMetadata.project.name,
              repoUrl: snapshotMetadata.project.repoUrl,
            },
          }
        : {}),
      files: [...snapshotMetadata.files]
        .sort((a, b) => a.filePath.localeCompare(b.filePath))
        .map((file) => ({
          filePath: file.filePath,
          contentHash: file.contentHash,
          lastTierBProcessedAt: file.lastTierBProcessedAt,
          lastTierBCommitSha: file.lastTierBCommitSha,
        })),
      ...(snapshotMetadata.lastIngestedSourceSha
        ? { lastIngestedSourceSha: snapshotMetadata.lastIngestedSourceSha }
        : {}),
      snapshotVersion: KNOWLEDGE_SNAPSHOT_FORMAT_VERSION,
      counts,
      ...(snapshotMetadata.capabilities &&
      Object.keys(snapshotMetadata.capabilities).length > 0
        ? { capabilities: snapshotMetadata.capabilities }
        : {}),
    };
    await fs.writeFile(
      path.join(graphDir, GitConstants.METADATA_JSON_NAME),
      JSON.stringify(metadataData, null, 2) + "\n",
      UTF8_ENCODING,
    );
  }

  private async writeCallSites(
    graphDir: string,
    callSites: SnapshotRenderInput["callSites"],
  ): Promise<void> {
    if (callSites === undefined) return;
    await writeJsonLines(
      path.join(graphDir, SNAPSHOT_CALL_SITES_JSONL_FILE_NAME),
      [...callSites].sort(compareCallSites),
      (row) => ({
        filePath: row.filePath,
        targetFunction: row.targetFunction,
        startLine: row.startLine,
        startColumn: row.startColumn,
        calleeName: row.calleeName,
        receiverText: row.receiverText,
        calleeKind: row.calleeKind,
      }),
    );
  }

  private async writeCallResolutions(
    graphDir: string,
    callResolutions: SnapshotRenderInput["callResolutions"],
  ): Promise<void> {
    if (callResolutions === undefined) return;
    await writeJsonLines(
      path.join(graphDir, SNAPSHOT_CALL_RESOLUTIONS_JSONL_FILE_NAME),
      [...callResolutions].sort(compareCallResolutions),
      (row) => ({
        callSiteKey: row.callSiteKey,
        identityVersion: row.identityVersion,
        filePath: row.filePath,
        sourceContentHash: row.sourceContentHash,
        startLine: row.startLine,
        startColumn: row.startColumn,
        calleeKind: row.calleeKind,
        calleeName: row.calleeName,
        callerNodeKey: row.callerNodeKey,
        projectionCallerNodeKey: row.projectionCallerNodeKey,
        resolutionClass: row.resolutionClass,
        selectedTargetNodeKey: row.selectedTargetNodeKey,
        confidence: row.confidence,
        resolver: row.resolver,
        ruleSignature: row.ruleSignature,
        dependencyFingerprint: row.dependencyFingerprint,
        dependencies: [...row.dependencies]
          .sort((left, right) =>
            left.filePath < right.filePath
              ? -1
              : left.filePath > right.filePath
                ? 1
                : 0,
          )
          .map((dependency) => ({
            filePath: dependency.filePath,
            contentHash: dependency.contentHash,
          })),
        // Docuvia 1.39.10 rejects the entire resolution set on an unknown status.
        // Version 1 readers recover corrections from the matching target keys.
        verificationStatus:
          row.verificationStatus === CallSiteVerificationStatuses.CORRECTED
            ? CallSiteVerificationStatuses.CONTRADICTED
            : row.verificationStatus,
        verifiedTargetNodeKey: row.verifiedTargetNodeKey,
        isStale: row.isStale,
        candidates: [...row.candidates]
          .sort((left, right) => left.ordinal - right.ordinal)
          .map((candidate) => ({
            targetNodeKey: candidate.targetNodeKey,
            ordinal: candidate.ordinal,
            evidenceJson: candidate.evidenceJson,
          })),
      }),
    );
  }

  /** Writes one `knowledge/_l3/<content_hash>.md` card per resolvable L3 row — moved here from
   *  the Orchestration layer's `pack-current-graph.ts` (issue #206) so card rendering stays a
   *  Domain Core implementation detail behind `ISnapshotRenderer` instead of being imported
   *  directly by `lib/ui-core`. Rows without a resolved L2 git path or content hash are skipped,
   *  exactly as the original UI-layer copy did. */
  private async writeL3Cards(
    outDir: string,
    l3Rows: NonNullable<SnapshotRenderInput["l3Rows"]>,
    l2Rows: SnapshotRenderInput["l2Rows"],
    linkRows: SnapshotRenderInput["linkRows"],
  ): Promise<void> {
    const l2GitPaths = computeL2GitPathsByNodeId(l2Rows, linkRows);
    const l3Dir = path.join(
      outDir,
      GitConstants.KNOWLEDGE_DIR_NAME,
      GitConstants.L3_DIR_NAME,
    );
    await fs.mkdir(l3Dir, { recursive: true });
    await Promise.all(
      l3Rows.map(async (row) => {
        if (!row.content_hash) return;
        const l2Path = l2GitPaths.get(row.l2_node_id) ?? lastKnownPath(row);
        if (!l2Path) return;
        await fs.writeFile(
          path.join(l3Dir, `${row.content_hash}.md`),
          renderL3Card(row, l2Path),
          UTF8_ENCODING,
        );
      }),
    );
  }

  private async writeMarkdown(mdPath: string, node: RenderNode): Promise<void> {
    await fs.mkdir(path.dirname(mdPath), { recursive: true });

    const frontmatter = GitMessages.markdownFrontmatter(
      node.id,
      node.kind,
      node.name,
      node.filePath,
    );

    const body =
      node.kind === TopologyNodeKinds.FILE
        ? GitMessages.markdownFileBody(node.name, node.filePath)
        : GitMessages.markdownSymbolBody(node.name, node.filePath);

    await fs.writeFile(mdPath, frontmatter + body, UTF8_ENCODING);
  }
}

// Characters illegal (or reserved) in filenames on common filesystems, plus ASCII control chars.
const ILLEGAL_FILENAME_CHARS = /[<>:"/\\|?*\x00-\x1f\s]/g;

/** Path segments meaning "current directory" / "parent directory" — rejected outright by
 *  `sanitizeRelativePath` rather than sanitized, since they carry traversal semantics no
 *  character-replacement can neutralize. */
const CURRENT_DIR_SEGMENT = ".";
const PARENT_DIR_SEGMENT = "..";

/** Extension applied to every rendered knowledge-branch markdown file (`{name}.md`). */
const MARKDOWN_FILE_EXTENSION = ".md";

/** Windows/DOS reserved device names, matched case-insensitively against a segment's name *before*
 *  its first `.` — git's own cross-platform path protection (`core.protectNTFS`) rejects any tree
 *  path built from one of these outright, regardless of the host OS actually running git (it's a
 *  portability guard, not a Windows-only check). Confirmed live: a Go symbol literally named `Aux`
 *  (moby's real `pkg/progress.Aux` / Docker's `JSONMessage.Aux` field) rendered to
 *  `knowledge/.../Aux.md` and `git fast-import` aborted the entire ~136K-node commit with
 *  `fatal: invalid path` (go-cli-benchmark.md §1.1) — the knowledge-branch pack-step crash
 *  ultimately traced back to this, not to the pipe write itself (see `runFastImport`'s own doc
 *  comment on the missing `child.stdin` error handler that turned this into an unhandled crash
 *  instead of a clean failure). */
const WINDOWS_RESERVED_DEVICE_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com0",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt0",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

/** Appended after a reserved-device-name segment (before any extension) so the mangled form can
 *  never collide back onto a real reserved name. */
const RESERVED_NAME_MANGLE_SUFFIX = "_" as const;

/**
 * Sanitizes a single path segment (a directory or file name, never a full path) for safe use on
 * disk: illegal/control characters are replaced with `_`, then a Windows-reserved device name
 * (`aux`, `com1`, ...) is mangled so the tree still round-trips through `git fast-import` on every
 * platform. Does not handle `..`/`.` traversal — callers filter those out at the segment-splitting
 * stage in `sanitizeRelativePath`.
 */
function sanitizeSegment(segment: string): string {
  let replaced = segment.replace(ILLEGAL_FILENAME_CHARS, "_");
  if (replaced.length > 100) replaced = replaced.slice(0, 100);
  const dotIndex = replaced.indexOf(".");
  const namePart = dotIndex === -1 ? replaced : replaced.slice(0, dotIndex);
  if (!WINDOWS_RESERVED_DEVICE_NAMES.has(namePart.toLowerCase()))
    return replaced;
  return dotIndex === -1
    ? `${namePart}${RESERVED_NAME_MANGLE_SUFFIX}`
    : `${namePart}${RESERVED_NAME_MANGLE_SUFFIX}${replaced.slice(dotIndex)}`;
}

/**
 * Sanitizes a `/`- or `\`-separated relative path (e.g. a DB-sourced `filePath`, which may be
 * malformed or AST-derived with unusual characters) for safe use under `knowledgeDir`: rejects
 * `..`/`.` traversal segments and empty segments, and replaces filesystem-illegal characters
 * within each remaining segment.
 */
function sanitizeRelativePath(relPath: string): string {
  return relPath
    .split(/[\\/]+/)
    .filter(
      (segment) =>
        segment.length > 0 &&
        segment !== CURRENT_DIR_SEGMENT &&
        segment !== PARENT_DIR_SEGMENT,
    )
    .map(sanitizeSegment)
    .join(path.sep);
}

/**
 * Joins `relPath` onto `knowledgeDir` and asserts the resolved path is still contained within
 * `knowledgeDir` — defense-in-depth against path traversal beyond `sanitizeRelativePath`'s segment
 * filtering above. Throws (caught by the per-node try/catch in `render()`) rather than returning
 * an escaping path.
 */
function resolveWithinKnowledgeDir(
  knowledgeDir: string,
  relPath: string,
): string {
  const resolvedKnowledgeDir = path.resolve(knowledgeDir);
  const resolved = path.resolve(resolvedKnowledgeDir, relPath);
  if (
    resolved !== resolvedKnowledgeDir &&
    !resolved.startsWith(resolvedKnowledgeDir + path.sep)
  ) {
    throw new DocuviaError(
      ErrorCodes.INVALID_INPUT,
      GitMessages.sanitizedPathEscapesKnowledgeDir(relPath),
    );
  }
  return resolved;
}

function markdownPathFor(
  knowledgeDir: string,
  node: RenderNode,
): string | undefined {
  if (node.kind === TopologyNodeKinds.FILE) {
    if (!node.filePath) return undefined;
    return resolveWithinKnowledgeDir(
      knowledgeDir,
      `${sanitizeRelativePath(node.filePath)}${MARKDOWN_FILE_EXTENSION}`,
    );
  }

  if (!node.filePath) return undefined;
  const parsedPath = path.parse(sanitizeRelativePath(node.filePath));
  const safeName = sanitizeSegment(node.name);
  return resolveWithinKnowledgeDir(
    knowledgeDir,
    path.join(
      parsedPath.dir,
      parsedPath.name,
      `${safeName}${MARKDOWN_FILE_EXTENSION}`,
    ),
  );
}

function parsePathPattern(raw: string | null): string | undefined {
  if (typeof raw !== "string" || raw.length === 0) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return String(parsed[0]);
  } catch (e) {
    void e;
  }
  return raw;
}

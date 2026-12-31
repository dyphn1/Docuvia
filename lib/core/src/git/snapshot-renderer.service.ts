import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  type ISnapshotRenderer,
  type SnapshotRenderInput,
  type SnapshotRenderResult,
  type SnapshotCallSiteRow,
  type SnapshotCallResolutionRow,
  KNOWLEDGE_SNAPSHOT_FORMAT_VERSION,
  SNAPSHOT_CALL_SITES_JSONL_FILE_NAME,
  SNAPSHOT_CALL_RESOLUTIONS_JSONL_FILE_NAME,
  UTF8_ENCODING,
  DocuviaError,
  ErrorCodes,
  TopologyNodeKinds,
} from "@workspace/contracts";
import { GitConstants } from "@workspace/contracts";
import { GitMessages } from "./git-constants.js";
import {
  classifyNodes,
  distinctPaths,
  lastKnownPath,
  renderL3Card,
} from "./l3-card-renderer.js";
import { toL2NodeId } from "../constants/node-ids.js";

// Bounded concurrency for the per-symbol/per-file markdown write loop below, mirroring old
// Docuvia's `GitNativePersistenceService.processEvents()`: running these fully sequentially (one
// fs call at a time) dominated `snapshot`'s wall-clock time on repos with tens of thousands of
// small files.
const MARKDOWN_WRITE_CONCURRENCY = os.cpus().length * 4;

type RenderNode = ReturnType<typeof classifyNodes>[number];

function nodeKind(node: RenderNode) {
  return node.isSymbol ? TopologyNodeKinds.SYMBOL : TopologyNodeKinds.FILE;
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
    const { outDir, l3Rows, metadata } = input;

    const graphDir = path.join(outDir, GitConstants.GRAPH_DIR_NAME);
    const knowledgeDir = path.join(outDir, GitConstants.KNOWLEDGE_DIR_NAME);
    await fs.mkdir(graphDir, { recursive: true });
    await fs.mkdir(knowledgeDir, { recursive: true });

    const { nodes, edgesWritten } = await this.writeGraph(
      graphDir,
      input.l2Rows,
      input.linkRows,
    );
    await this.writeCallSites(graphDir, input.callSites);
    await this.writeCallResolutions(graphDir, input.callResolutions);

    await this.writeSnapshotMetadata(graphDir, metadata, {
      nodes: nodes.length,
      edges: edgesWritten,
    });

    const l2GitPaths = distinctPaths(nodes);
    const { markdownFilesWritten, errors } = await this.writeMarkdownFiles(
      knowledgeDir,
      nodes,
      l2GitPaths,
    );

    if (l3Rows && l3Rows.length > 0) {
      await this.writeL3Cards(outDir, l3Rows, l2GitPaths);
    }

    return {
      nodesWritten: nodes.length,
      edgesWritten,
      markdownFilesWritten,
      errors,
    };
  }

  /** Returns only what the later steps need, so that the rows can be freed before them. */
  private async writeGraph(
    graphDir: string,
    l2Rows: SnapshotRenderInput["l2Rows"],
    linkRows: SnapshotRenderInput["linkRows"],
  ) {
    const nodes = classifyNodes(l2Rows, linkRows);
    // Sorted by the exported node_key/id, not left in `l2Rows`' raw SQL row order: that order
    // tracks insertion (rowid) order, which in turn tracks AST-parse/worker-pool completion
    // timing (see `AstProcessingService.processFiles()`) rather than anything about the source
    // commit itself. Two ingestions of the identical commit that persisted nodes in a different
    // order previously produced byte-different `nodes.jsonl`/`edges.jsonl` -- and therefore a
    // different knowledge-branch tree hash -- for identical logical content. Sorting here makes
    // the rendered snapshot a pure function of graph *content*, independent of persistence order.
    nodes.sort((a, b) => a.key.localeCompare(b.key));
    if (nodes.length > 0) {
      await writeJsonLines(
        path.join(graphDir, GitConstants.NODES_JSONL_NAME),
        nodes,
        (node) => ({
          id: node.key,
          type: nodeKind(node),
          name: node.name,
          filePath: node.filePath,
        }),
      );
    }
    if (linkRows.length > 0) await this.writeEdges(graphDir, nodes, linkRows);
    return { nodes, edgesWritten: linkRows.length };
  }

  /** Compares places in the order of the nodes: the texts of all links took more memory than the
   *  rest of the graph, and more time. */
  private async writeEdges(
    graphDir: string,
    nodes: readonly RenderNode[],
    linkRows: SnapshotRenderInput["linkRows"],
  ): Promise<void> {
    const keys = new Map(nodes.map((node) => [node.id, node.key]));
    for (const { source_node_id, target_node_id } of linkRows) {
      for (const id of [source_node_id, target_node_id]) {
        if (!keys.has(id)) keys.set(id, toL2NodeId(id));
      }
    }
    const places = new Map<number, number>();
    let place = 0;
    let previous: string | undefined;
    for (const [id, key] of [...keys].sort(([, a], [, b]) =>
      a.localeCompare(b),
    )) {
      if (previous?.localeCompare(key) !== 0) place++;
      places.set(id, place);
      previous = key;
    }
    await writeJsonLines(
      path.join(graphDir, GitConstants.EDGES_JSONL_NAME),
      [...linkRows].sort(
        (a, b) =>
          places.get(a.source_node_id)! - places.get(b.source_node_id)! ||
          places.get(a.target_node_id)! - places.get(b.target_node_id)! ||
          a.link_type.localeCompare(b.link_type),
      ),
      (link) => ({
        source: keys.get(link.source_node_id),
        target: keys.get(link.target_node_id),
        type: link.link_type,
      }),
    );
  }

  private async writeMarkdownFiles(
    knowledgeDir: string,
    nodes: readonly RenderNode[],
    paths: Map<number, string>,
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
            node.key,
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
        const gitPath = paths.get(node.id);
        if (!gitPath) return;
        const mdPath = resolveWithinKnowledgeDir(
          knowledgeDir,
          gitPath.slice(GitConstants.KNOWLEDGE_DIR_NAME.length + 1),
        );
        if (mdPath) nodeByFile.set(mdPath, node);
      });
    }
    const waiting = nodeByFile.entries();
    const writeWaiting = async () => {
      for (const [mdPath, node] of waiting) {
        await attempt(node, async () => {
          await this.writeMarkdown(mdPath, node);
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
        verificationStatus: row.verificationStatus,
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
    l2GitPaths: Map<number, string>,
  ): Promise<void> {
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
      node.key,
      nodeKind(node),
      node.name,
      node.filePath,
    );

    const body =
      nodeKind(node) === TopologyNodeKinds.FILE
        ? GitMessages.markdownFileBody(node.name, node.filePath)
        : GitMessages.markdownSymbolBody(node.name, node.filePath);

    await fs.writeFile(mdPath, frontmatter + body, UTF8_ENCODING);
  }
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

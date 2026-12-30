import type Database from "better-sqlite3";
import {
  DocuviaError,
  createPortableCallSiteKey,
  ErrorCodes,
  type ExternalIncomingLink,
  type IGraphNodesRepo,
  type L2NodeRow,
  type L2NodeWithL3Children,
  type L3NodeRow,
  type NodeLinkRow,
  L2NodeTypes,
  LinkTypes,
  splitNodeKey,
} from "@workspace/contracts";
import { SchemaTables, SchemaColumns } from "../constants.js";
import { reattachDecisions } from "./l3-nodes-repo.js";

// Local evidence follows the AUTOINCREMENT link id, never a reusable node key: without its link
// nobody can find it, and pruneOrphanedLinks() removes it.
// A popular callee can have thousands of incoming links. Always probe from the caller.
const CALLER_INDEX = "node_links_source_node_idx";
const LSP_CALL_PREFIX = "lspCall/";
/** In the record of a link that nothing but a language server found. The other keys are call sites. */
const LSP_ONLY = "lspOnly";
const LSP_ONLY_RECORD = JSON.stringify({ [LSP_ONLY]: 1 });
const GRAPH_REPO_ERROR_MESSAGES = {
  COUNT_FAILED: "Failed to count l2/l3 nodes",
  SEMANTIC_COVERAGE_FAILED: "Failed to compute L2 semantic coverage",
  FIND_NODES_FOR_CHANGED_FILES_FAILED: "Failed to find nodes for changed files",
  FIND_NODE_BY_NAME_FAILED: (target: string) =>
    `Failed to find node by name: ${target}`,
  INCOMING_EDGES_FAILED: (nodeId: number) =>
    `Failed to get incoming edges for node ${nodeId}`,
  OUTGOING_EDGES_FAILED: (nodeId: number) =>
    `Failed to get outgoing edges for node ${nodeId}`,
  ALL_NODES_FAILED: "Failed to get all l2 nodes",
  ALL_LINKS_FAILED: "Failed to get all node links",
  BULK_LOAD_FAILED: "Failed to bulk-load graph",
  PRUNE_ORPHANED_LINKS_FAILED: "Failed to prune orphaned node_links",
  EXTERNAL_INCOMING_LINKS_FAILED: "Failed to read external incoming node_links",
  FIND_NODE_BY_NODE_KEY_FAILED: (nodeKey: string) =>
    `Failed to find node by node_key: ${nodeKey}`,
  INCOMING_RELATIONS_FAILED: (nodeId: number) =>
    `Failed to get incoming relations for node ${nodeId}`,
  OUTGOING_RELATIONS_FAILED: (nodeId: number) =>
    `Failed to get outgoing relations for node ${nodeId}`,
} as const;

interface FindNodeByNameRow {
  id: number;
  name: string;
  type: string;
  path_patterns: string | null;
}

/** First `path_patterns` entry, JSON-parsed the same way `topology-builder.service.ts`'s
 *  `parseFilePath` does — used only by `findNodeByName`'s `filePath` field (`query`'s one
 *  consumer of it). */
function mapFindNodeByNameRow(row: FindNodeByNameRow): {
  id: number;
  name: string;
  type: string;
  filePath?: string;
} {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    filePath: parseFirstPathPattern(row.path_patterns),
  };
}

function parseFirstPathPattern(raw: string | null): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return String(parsed[0]);
  } catch {
    // Malformed path_patterns JSON — treated the same as "no path" rather than throwing.
  }
  return undefined;
}

/** STOR-005 symbol keys are `<path>#<symbol>`; `$` is the code point right after `#`, so the
 *  half-open range [`<path>#`, `<path>$`) is exactly the symbol keys of one file. */
const NODE_KEY_SYMBOL_SEPARATOR = "#";
const NODE_KEY_RANGE_END = "$";

/** FTS5 sync-trigger names on `l2_nodes_fts` (see `migrations/0001_init.sql`) — dropped/recreated around `bulkLoadGraph`'s bulk insert. */
const SchemaTriggers = {
  L2_NODES_FTS_AFTER_INSERT: "l2_nodes_fts_ai",
  L2_NODES_FTS_AFTER_DELETE: "l2_nodes_fts_ad",
  L2_NODES_FTS_AFTER_UPDATE: "l2_nodes_fts_au",
} as const;

/**
 * Fallback node_key (STOR-005) for callers that don't pass one explicitly: `<path>` when `name`
 * already IS the path (a file node, matching `persist-ast-graph.ts`'s convention), else
 * `<path>#<name>` (a symbol node). Falls back to bare `name` if `pathPatterns` is empty.
 */
function deriveNodeKey(pathPatterns: string[], name: string): string {
  const path = pathPatterns[0];
  if (!path) return name;
  return path === name ? path : `${path}#${name}`;
}

/**
 * `graph` repo — `l2_nodes` / `node_links` persistence. Path-pattern matching convention: a
 * node's `path_patterns` column stores a single-element JSON array `["<file path>"]`.
 */
export class GraphNodesRepo implements IGraphNodesRepo {
  constructor(private readonly db: Database.Database) {}

  /**
   * Deletes any existing l2_nodes for `filePath` (and their l2_node_l1_tags rows and every
   * node_links row touching them, outgoing and incoming -- #508 Phase 3 D9), so a re-parsed or
   * deleted file's stale nodes don't linger and no dangling link is left behind. Returns the
   * deleted node ids.
   */
  deleteNodesForPath(filePath: string): number[] {
    const pattern = JSON.stringify([filePath]);
    const rows = this.db
      .prepare(
        `SELECT id FROM ${SchemaTables.L2_NODES} WHERE ${SchemaColumns.PATH_PATTERNS} = ?`,
      )
      .all(pattern) as { id: number }[];
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) return ids;

    const placeholders = ids.map(() => "?").join(",");
    this.db
      .prepare(
        `DELETE FROM ${SchemaTables.L2_NODE_L1_TAGS} WHERE ${SchemaColumns.L2_NODE_ID} IN (${placeholders})`,
      )
      .run(...ids);
    this.db
      .prepare(
        `DELETE FROM ${SchemaTables.NODE_LINKS} WHERE ${SchemaColumns.SOURCE_NODE_ID} IN (${placeholders})`,
      )
      .run(...ids);
    // #508 D9: incoming links too (index node_links_target_node_idx). A re-parsing caller
    // re-attaches the external ones by node_key (`getExternalIncomingLinks`).
    this.db
      .prepare(
        `DELETE FROM ${SchemaTables.NODE_LINKS} WHERE ${SchemaColumns.TARGET_NODE_ID} IN (${placeholders})`,
      )
      .run(...ids);
    this.db
      .prepare(
        `DELETE FROM ${SchemaTables.L2_NODES} WHERE id IN (${placeholders})`,
      )
      .run(...ids);
    return ids;
  }

  /**
   * Inserts an l2_node (file/function/class) and returns its new id. `nodeKey` is the
   * deterministic export identity (STOR-005); `id` remains an internal SQLite rowid used only for
   * in-database joins (`node_links`, `l3_nodes.l2_node_id`, ...), never for the git-exported
   * JSONL, which must key off `node_key` instead.
   */
  insertNode(input: {
    projectId: number;
    name: string;
    type?: string;
    description?: string;
    pathPatterns: string[];
    nodeKey?: string;
    contentHash?: string;
  }): number {
    const nodeKey =
      input.nodeKey ?? deriveNodeKey(input.pathPatterns, input.name);
    const result = this.db
      .prepare(
        `INSERT INTO ${SchemaTables.L2_NODES} (${SchemaColumns.PROJECT_ID}, name, type, description, ${SchemaColumns.PATH_PATTERNS}, ${SchemaColumns.NODE_KEY}, ${SchemaColumns.CONTENT_HASH})
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.projectId,
        input.name,
        input.type ?? L2NodeTypes.MODULE,
        input.description ?? "",
        JSON.stringify(input.pathPatterns),
        nodeKey,
        input.contentHash ?? null,
      );
    return Number(result.lastInsertRowid);
  }

  /**
   * Issue #508 Phase 3 (D9): see `IGraphNodesRepo.getExternalIncomingLinks`. Targets come from the
   * `node_key` index (`<path>` or the `<path>#` .. `<path>$` range, `$` being the code point after
   * `#`), sources through `node_links_target_node_idx`; the batch-membership test on the source's
   * path is done in memory.
   */
  getExternalIncomingLinks(
    filePaths: readonly string[],
  ): ExternalIncomingLink[] {
    if (filePaths.length === 0) return [];
    try {
      const batch = new Set(filePaths);
      const targetsOf = this.db.prepare(
        `SELECT id, ${SchemaColumns.NODE_KEY} AS nodeKey FROM ${SchemaTables.L2_NODES}
         WHERE ${SchemaColumns.NODE_KEY} = ?
            OR (${SchemaColumns.NODE_KEY} >= ? AND ${SchemaColumns.NODE_KEY} < ?)`,
      );
      const incomingOf = this.db.prepare(
        `SELECT nl.${SchemaColumns.SOURCE_NODE_ID} AS sourceNodeId,
                nl.${SchemaColumns.LINK_TYPE} AS linkType,
                s.${SchemaColumns.PATH_PATTERNS} AS sourcePathPatterns
         FROM ${SchemaTables.NODE_LINKS} nl
         JOIN ${SchemaTables.L2_NODES} s ON s.id = nl.${SchemaColumns.SOURCE_NODE_ID}
         WHERE nl.${SchemaColumns.TARGET_NODE_ID} = ?
           AND nl.${SchemaColumns.LINK_TYPE} NOT IN (?, ?, ?)`,
      );
      const links: ExternalIncomingLink[] = [];
      const seen = new Set<string>();
      for (const filePath of batch) {
        const targets = targetsOf.all(
          filePath,
          `${filePath}${NODE_KEY_SYMBOL_SEPARATOR}`,
          `${filePath}${NODE_KEY_RANGE_END}`,
        ) as Array<{ id: number; nodeKey: string }>;
        for (const target of targets) {
          const rows = incomingOf.all(
            target.id,
            LinkTypes.CONTAINS,
            LinkTypes.LEXICAL_PARENT,
            LinkTypes.LEXICAL_OWNER,
          ) as Array<{
            sourceNodeId: number;
            linkType: string;
            sourcePathPatterns: string | null;
          }>;
          for (const row of rows) {
            const sourcePath = parseFirstPathPattern(row.sourcePathPatterns);
            if (sourcePath !== undefined && batch.has(sourcePath)) continue;
            const key = `${row.sourceNodeId}\u0000${target.nodeKey}\u0000${row.linkType}`;
            if (seen.has(key)) continue;
            seen.add(key);
            links.push({
              sourceNodeId: row.sourceNodeId,
              targetNodeKey: target.nodeKey,
              linkType: row.linkType,
            });
          }
        }
      }
      return links;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.EXTERNAL_INCOMING_LINKS_FAILED,
        err,
      );
    }
  }

  /** A reference can be an import or a value read. Require one AST call and the exact
   * bytes sent to the server on both sides before recording a local witness. */
  recordLspCall(
    projectId: number,
    sourceId: number,
    targetId: number,
    site: Parameters<NonNullable<IGraphNodesRepo["recordLspCall"]>>[3],
  ): void {
    const matches = this.db
      .prepare(
        `SELECT l.id, c.callee_kind, c.callee_name, r.call_site_key
      FROM ${SchemaTables.NODE_LINKS} l INDEXED BY ${CALLER_INDEX}
      JOIN ${SchemaTables.L2_NODES} src ON src.id = l.source_node_id
      JOIN ${SchemaTables.L2_NODES} dst ON dst.id = l.target_node_id
      JOIN ${SchemaTables.PROJECT_FILES} a ON a.project_id = src.project_id AND a.file_path = @file
      JOIN ${SchemaTables.PROJECT_FILES} b ON b.project_id = dst.project_id AND b.file_path = @targetFile
      JOIN ${SchemaTables.AST_CALL_SITES} c ON c.project_id = a.project_id AND c.file_path = a.file_path
      LEFT JOIN ${SchemaTables.CALL_SITE_RESOLUTIONS} r ON r.project_id = c.project_id
        AND r.file_path = c.file_path AND r.start_line = c.start_line AND r.start_column = c.start_column
      WHERE l.source_node_id = @sourceId AND l.target_node_id = @targetId AND l.link_type = @calls
        AND src.project_id = @projectId AND dst.project_id = @projectId
        AND src.path_patterns = @callerPath AND dst.path_patterns = @targetPath
        AND a.content_hash IN (SELECT value FROM json_each(@callerHashes))
        AND b.content_hash IN (SELECT value FROM json_each(@targetHashes))
        AND c.start_line = @line AND c.start_column = @column
      LIMIT 2`,
      )
      .all({
        projectId,
        sourceId,
        targetId,
        calls: LinkTypes.CALLS,
        file: site.file,
        targetFile: site.targetFile,
        line: site.line,
        column: site.column,
        callerPath: JSON.stringify([site.file]),
        targetPath: JSON.stringify([site.targetFile]),
        callerHashes: JSON.stringify(site.callerHashes),
        targetHashes: JSON.stringify(site.targetHashes),
      }) as {
      id: number;
      callee_kind: string | null;
      callee_name: string | null;
      call_site_key: string | null;
    }[];
    const match = matches[0];
    if (matches.length !== 1 || !match.callee_kind || !match.callee_name)
      return;
    // The call may be known already, by a hash of the text with other line endings.
    const key =
      match.call_site_key ??
      createPortableCallSiteKey({
        filePath: site.file,
        sourceContentHash: site.callerHashes[0],
        startLine: site.line,
        startColumn: site.column,
        calleeKind: match.callee_kind,
        calleeName: match.callee_name,
      });
    this.db
      .prepare(
        `INSERT INTO ${SchemaTables.DOCUVIA_META} (key,value)
      VALUES (?, json_object(?, 1))
      ON CONFLICT(key) DO UPDATE SET value = json_patch(value, excluded.value)`,
      )
      .run(LSP_CALL_PREFIX + match.id, key);
  }

  /** The links stay. One that only a server found keeps its mark, and is possible from now on. */
  forgetLspCalls(callerFiles: readonly string[]): void {
    const calls = `SELECT ? || l.id FROM ${SchemaTables.L2_NODES} n
        JOIN ${SchemaTables.NODE_LINKS} l INDEXED BY ${CALLER_INDEX} ON l.source_node_id = n.id
        WHERE n.path_patterns = ? AND l.link_type = ?`;
    const mark = this.db.prepare(
      `UPDATE ${SchemaTables.DOCUVIA_META} SET value = '${LSP_ONLY_RECORD}'
       WHERE json_extract(value, '$.${LSP_ONLY}') = 1 AND key IN (${calls})`,
    );
    const forget = this.db.prepare(
      `DELETE FROM ${SchemaTables.DOCUVIA_META}
       WHERE json_extract(value, '$.${LSP_ONLY}') IS NULL AND key IN (${calls})`,
    );
    for (const file of callerFiles) {
      const caller = [LSP_CALL_PREFIX, JSON.stringify([file]), LinkTypes.CALLS];
      mark.run(...caller);
      forget.run(...caller);
    }
  }

  insertCallIfMissing(
    sourceId: number,
    targetId: number,
    requireEvidence: boolean,
  ): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO ${SchemaTables.NODE_LINKS} (source_node_id,target_node_id,link_type)
      SELECT ?, ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM ${SchemaTables.NODE_LINKS} INDEXED BY ${CALLER_INDEX} WHERE source_node_id = ? AND target_node_id = ? AND link_type = ?
      )`,
      )
      .run(
        sourceId,
        targetId,
        LinkTypes.CALLS,
        sourceId,
        targetId,
        LinkTypes.CALLS,
      );
    if (result.changes && requireEvidence) {
      this.db
        .prepare(
          `INSERT INTO ${SchemaTables.DOCUVIA_META} (key,value) VALUES (?,?)`,
        )
        .run(LSP_CALL_PREFIX + result.lastInsertRowid, LSP_ONLY_RECORD);
    }
    return result.changes > 0;
  }

  getLspCallKeys(
    callerNodeKey: string,
    targetNodeKey: string,
  ): string[] | undefined {
    const keys = this.db
      .prepare(
        `SELECT site.key FROM ${SchemaTables.NODE_LINKS} l INDEXED BY ${CALLER_INDEX}
      JOIN ${SchemaTables.DOCUVIA_META} m ON m.key = ? || l.id
      LEFT JOIN json_each(m.value) site
      WHERE l.source_node_id = ? AND l.target_node_id = ? AND l.link_type = ? ORDER BY site.key`,
      )
      .pluck()
      .all(
        LSP_CALL_PREFIX,
        this.findNodeIdByNodeKey(callerNodeKey),
        this.findNodeIdByNodeKey(targetNodeKey),
        LinkTypes.CALLS,
      );
    if (keys.length === 0) return undefined;
    return keys.filter(
      (key): key is string => typeof key === "string" && key !== LSP_ONLY,
    );
  }

  /** Inserts a node_links edge between two l2_nodes. */
  insertLink(input: {
    sourceNodeId: number;
    targetNodeId: number;
    linkType: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO ${SchemaTables.NODE_LINKS} (${SchemaColumns.SOURCE_NODE_ID}, ${SchemaColumns.TARGET_NODE_ID}, ${SchemaColumns.LINK_TYPE}) VALUES (?, ?, ?)`,
      )
      .run(input.sourceNodeId, input.targetNodeId, input.linkType);
  }

  deleteLink(
    sourceNodeId: number,
    targetNodeId: number,
    linkType: string,
  ): void {
    this.db
      .prepare(
        `DELETE FROM ${SchemaTables.NODE_LINKS}
       WHERE ${SchemaColumns.SOURCE_NODE_ID} = ? AND ${SchemaColumns.TARGET_NODE_ID} = ?
       AND ${SchemaColumns.LINK_TYPE} = ?`,
      )
      .run(sourceNodeId, targetNodeId, linkType);
  }

  /** See `IGraphNodesRepo.getSymbolNodes`. */
  getSymbolNodes(filePath: string): Array<{
    id: number;
    nodeKey: string;
    contentHash: string | null;
  }> {
    return this.db
      .prepare(
        `SELECT id, ${SchemaColumns.NODE_KEY} AS nodeKey, ${SchemaColumns.CONTENT_HASH} AS contentHash FROM ${SchemaTables.L2_NODES}
         WHERE ${SchemaColumns.PATH_PATTERNS} = ? AND ${SchemaColumns.NODE_KEY} IS NOT NULL ORDER BY id`,
      )
      .all(JSON.stringify([filePath])) as Array<{
      id: number;
      nodeKey: string;
      contentHash: string | null;
    }>;
  }

  /** Resolves an l2_node's id by (file path, symbol/file name), or undefined if not found. */
  findNodeIdByName(filePath: string, name: string): number | undefined {
    const pattern = JSON.stringify([filePath]);
    const row = this.db
      .prepare(
        `SELECT id FROM ${SchemaTables.L2_NODES} WHERE ${SchemaColumns.PATH_PATTERNS} = ? AND name = ?`,
      )
      .get(pattern, name) as { id: number } | undefined;
    return row?.id;
  }

  /** Row counts of `l2_nodes`/`l3_nodes` — used by `status`. */
  count(): { l2Nodes: number; l3Nodes: number } {
    try {
      const l2Nodes = (
        this.db
          .prepare(`SELECT COUNT(*) as c FROM ${SchemaTables.L2_NODES}`)
          .get() as {
          c: number;
        }
      ).c;
      const l3Nodes = (
        this.db
          .prepare(`SELECT COUNT(*) as c FROM ${SchemaTables.L3_NODES}`)
          .get() as {
          c: number;
        }
      ).c;
      return { l2Nodes, l3Nodes };
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.COUNT_FAILED,
        err,
      );
    }
  }

  /**
   * Issue #135: L2 semantic coverage — `SUM(CASE WHEN description ...)` over `l2_nodes`, the
   * same cheap-aggregate shape as `IProjectFilesRepo.getTierBCoverage` (no row materialization).
   * `SUM` returns `NULL` (not `0`) over an empty table, so `describedNodes` falls back to `0`.
   */
  getSemanticCoverage(): { totalNodes: number; describedNodes: number } {
    try {
      const row = this.db
        .prepare(
          `SELECT COUNT(*) as total, SUM(CASE WHEN description IS NOT NULL AND description != '' THEN 1 ELSE 0 END) as described FROM ${SchemaTables.L2_NODES}`,
        )
        .get() as { total: number; described: number | null };
      return { totalNodes: row.total, describedNodes: row.described ?? 0 };
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.SEMANTIC_COVERAGE_FAILED,
        err,
      );
    }
  }

  /** Issue #221 P3: deterministic primary-key-ordered sample of non-empty names — LIMIT-bounded,
   *  so it stays cheap on a 100k+-node graph (unlike `getAllNodes()`). */
  getCanarySample(limit: number): Array<{ name: string }> {
    try {
      return this.db
        .prepare(
          `SELECT name FROM ${SchemaTables.L2_NODES} WHERE name != '' ORDER BY id LIMIT ?`,
        )
        .all(limit) as Array<{ name: string }>;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.COUNT_FAILED,
        err,
      );
    }
  }

  /**
   * l2_nodes whose `path_patterns` intersects `changedFiles`, each paired with its l3_nodes —
   * used by `sync` (mirrors old Docuvia's `SyncService.readLocalCandidates`).
   */
  findNodesForChangedFiles(changedFiles: string[]): L2NodeWithL3Children[] {
    try {
      const changedSet = new Set(changedFiles);
      const allNodes = this.db
        .prepare(`SELECT * FROM ${SchemaTables.L2_NODES}`)
        .all() as L2NodeRow[];

      const candidates = allNodes.filter((node) => {
        if (!node.path_patterns) return false;
        try {
          const patterns: string[] = JSON.parse(node.path_patterns);
          return patterns.some((p) => changedSet.has(p));
        } catch {
          return false;
        }
      });

      const l3Stmt = this.db.prepare(
        `SELECT * FROM ${SchemaTables.L3_NODES} WHERE ${SchemaColumns.L2_NODE_ID} = ?`,
      );
      return candidates.map((l2Node) => ({
        l2Node,
        l3Nodes: l3Stmt.all(l2Node.id) as L3NodeRow[],
      }));
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.FIND_NODES_FOR_CHANGED_FILES_FAILED,
        err,
      );
    }
  }

  /**
   * Resolves a node by name: exact match first, falling back to a `LIKE %target%` match
   * (mirrors old Docuvia's `QueryService.findNodeByName`).
   *
   * Tie-break order among same-named candidates: non-test/spec path, then most-connected.
   * A path-depth tiebreaker (prefer the shallower file) was tried here as a workaround for the
   * vscode benchmark's `Disposable` mis-resolution (docs/cli-test-analysis/typescript-cli-benchmark.md,
   * Open Findings §1) and then reverted: that finding's real cause was `ScopeResolver` never
   * resolving relative imports whose specifier names a compiled `.js` extension (fixed in
   * `scope-resolver.ts`), which silently misattributed most `extends`/`implements` edges via
   * persist-ast-graph.ts's name-based fallback. Once that root cause was fixed, live-verified
   * against a real vscode ingestion, connectivity alone resolved `Disposable` correctly (2,316
   * incoming edges for the canonical `src/vs/base/common/lifecycle.ts` vs. 63 for the
   * next-most-connected same-named file) — a depth tiebreaker ahead of connectivity would have
   * picked the shallower-but-far-less-connected file instead, actively wrong once edges resolve
   * correctly.
   */
  findNodeByName(
    target: string,
    path?: string,
  ): { id: number; name: string; type: string; filePath?: string } | undefined {
    try {
      const file = `CASE WHEN json_valid(${SchemaColumns.PATH_PATTERNS}) THEN json_extract(${SchemaColumns.PATH_PATTERNS}, '$[0]') END`;
      const scope =
        path === undefined
          ? ""
          : `AND (${file} = ? OR instr(${file}, ? || '/') = 1)`;
      const exact = this.db
        .prepare(
          `SELECT id, name, type, ${SchemaColumns.PATH_PATTERNS} FROM ${SchemaTables.L2_NODES} WHERE name = ? ${scope} ORDER BY (${SchemaColumns.PATH_PATTERNS} LIKE '%test%' OR ${SchemaColumns.PATH_PATTERNS} LIKE '%spec%') ASC, (SELECT COUNT(*) FROM ${SchemaTables.NODE_LINKS} WHERE ${SchemaColumns.SOURCE_NODE_ID} = ${SchemaTables.L2_NODES}.id OR ${SchemaColumns.TARGET_NODE_ID} = ${SchemaTables.L2_NODES}.id) DESC LIMIT 1`,
        )
        .get(...(path === undefined ? [target] : [target, path, path])) as
        FindNodeByNameRow | undefined;
      if (exact) return mapFindNodeByNameRow(exact);
      if (path !== undefined) return undefined;

      const escaped = target.replace(/[\\%_]/g, (m) => `\\${m}`);
      const like = this.db
        .prepare(
          `SELECT id, name, type, ${SchemaColumns.PATH_PATTERNS} FROM ${SchemaTables.L2_NODES} WHERE name LIKE ? ESCAPE '\\' ORDER BY (${SchemaColumns.PATH_PATTERNS} LIKE '%test%' OR ${SchemaColumns.PATH_PATTERNS} LIKE '%spec%') ASC, (SELECT COUNT(*) FROM ${SchemaTables.NODE_LINKS} WHERE ${SchemaColumns.SOURCE_NODE_ID} = ${SchemaTables.L2_NODES}.id OR ${SchemaColumns.TARGET_NODE_ID} = ${SchemaTables.L2_NODES}.id) DESC LIMIT 1`,
        )
        .get(`%${escaped}%`) as FindNodeByNameRow | undefined;
      return like ? mapFindNodeByNameRow(like) : undefined;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.FIND_NODE_BY_NAME_FAILED(target),
        err,
      );
    }
  }

  findTopLevelSymbolsNamed(
    name: string,
  ): Array<{ id: number; filePath: string }> {
    const rows = this.db
      .prepare(
        `SELECT id, ${SchemaColumns.NODE_KEY} AS nodeKey FROM ${SchemaTables.L2_NODES} WHERE name = ?`,
      )
      .all(name) as Array<{ id: number; nodeKey: string | null }>;
    return rows.flatMap(({ id, nodeKey }) => {
      const { file, symbol } = splitNodeKey(nodeKey ?? "");
      return symbol && !symbol.includes(".") ? [{ id, filePath: file }] : [];
    });
  }

  hasSymbolNamed(name: string): boolean {
    try {
      const escaped = name.replace(/[\\%_]/g, (m) => `\\${m}`);
      const row = this.db
        .prepare(
          `SELECT 1 FROM ${SchemaTables.L2_NODES} WHERE (name = ? OR name LIKE ? ESCAPE '\\') AND ${SchemaColumns.NODE_KEY} <> name LIMIT 1`,
        )
        .get(name, `%.${escaped}`);
      return row !== undefined;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.FIND_NODE_BY_NAME_FAILED(name),
        err,
      );
    }
  }

  /**
   * Resolves an l2_node's id by its exact STOR-005 `node_key`. Used by `analyze <targetPath>`'s
   * decision-extraction anchor resolution.
   */
  findNodeIdByNodeKey(nodeKey: string): number | undefined {
    try {
      const row = this.db
        .prepare(
          `SELECT id FROM ${SchemaTables.L2_NODES} WHERE ${SchemaColumns.NODE_KEY} = ?`,
        )
        .get(nodeKey) as { id: number } | undefined;
      return row?.id;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.FIND_NODE_BY_NODE_KEY_FAILED(nodeKey),
        err,
      );
    }
  }

  getNodeKeyById(nodeId: number): string | undefined {
    try {
      const row = this.db
        .prepare(
          `SELECT ${SchemaColumns.NODE_KEY} as node_key FROM ${SchemaTables.L2_NODES} WHERE id = ?`,
        )
        .get(nodeId) as { node_key: string | null } | undefined;
      return row?.node_key ?? undefined;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        `Failed to read node key for node ${nodeId}`,
        err,
      );
    }
  }

  /**
   * Nodes with a dependency edge INTO nodeId — the 1-hop "blast radius". Lexical context links
   * are omitted here and remain available through `getIncomingRelations()`. `DISTINCT` dedupes a
   * neighbor that's connected by more than one dependency type, so it isn't double-counted.
   */
  getIncomingEdges(
    nodeId: number,
  ): Array<{ id: number; name: string; type: string }> {
    try {
      return this.db
        .prepare(
          `SELECT DISTINCT n.id as id, n.name as name, n.type as type
           FROM ${SchemaTables.NODE_LINKS} l
           JOIN ${SchemaTables.L2_NODES} n ON n.id = l.${SchemaColumns.SOURCE_NODE_ID}
           WHERE l.${SchemaColumns.TARGET_NODE_ID} = ?
             AND l.${SchemaColumns.LINK_TYPE} NOT IN (?, ?)`,
        )
        .all(
          nodeId,
          LinkTypes.LEXICAL_PARENT,
          LinkTypes.LEXICAL_OWNER,
        ) as Array<{
        id: number;
        name: string;
        type: string;
      }>;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.INCOMING_EDGES_FAILED(nodeId),
        err,
      );
    }
  }

  /** Nodes nodeId has dependency links to. Lexical context links are omitted. */
  getOutgoingEdges(
    nodeId: number,
  ): Array<{ id: number; name: string; type: string }> {
    try {
      return this.db
        .prepare(
          `SELECT DISTINCT n.id as id, n.name as name, n.type as type
           FROM ${SchemaTables.NODE_LINKS} l
           JOIN ${SchemaTables.L2_NODES} n ON n.id = l.${SchemaColumns.TARGET_NODE_ID}
           WHERE l.${SchemaColumns.SOURCE_NODE_ID} = ?
             AND l.${SchemaColumns.LINK_TYPE} NOT IN (?, ?)`,
        )
        .all(
          nodeId,
          LinkTypes.LEXICAL_PARENT,
          LinkTypes.LEXICAL_OWNER,
        ) as Array<{
        id: number;
        name: string;
        type: string;
      }>;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.OUTGOING_EDGES_FAILED(nodeId),
        err,
      );
    }
  }

  /** `query`'s incoming-relations lookup — see `IGraphNodesRepo.getIncomingRelations()`'s doc
   *  comment on how this differs from `getIncomingEdges()`. */
  getIncomingRelations(
    nodeId: number,
  ): Array<{ id: number; name: string; type: string; linkType: string }> {
    try {
      return this.db
        .prepare(
          `SELECT DISTINCT n.id as id, n.name as name, n.type as type, l.${SchemaColumns.LINK_TYPE} as linkType
           FROM ${SchemaTables.NODE_LINKS} l
           JOIN ${SchemaTables.L2_NODES} n ON n.id = l.${SchemaColumns.SOURCE_NODE_ID}
           WHERE l.${SchemaColumns.TARGET_NODE_ID} = ?`,
        )
        .all(nodeId) as Array<{
        id: number;
        name: string;
        type: string;
        linkType: string;
      }>;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.INCOMING_RELATIONS_FAILED(nodeId),
        err,
      );
    }
  }

  /** `query`'s outgoing-relations lookup. See `getIncomingRelations()`'s doc comment. */
  getOutgoingRelations(
    nodeId: number,
  ): Array<{ id: number; name: string; type: string; linkType: string }> {
    try {
      return this.db
        .prepare(
          `SELECT DISTINCT n.id as id, n.name as name, n.type as type, l.${SchemaColumns.LINK_TYPE} as linkType
           FROM ${SchemaTables.NODE_LINKS} l
           JOIN ${SchemaTables.L2_NODES} n ON n.id = l.${SchemaColumns.TARGET_NODE_ID}
           WHERE l.${SchemaColumns.SOURCE_NODE_ID} = ?`,
        )
        .all(nodeId) as Array<{
        id: number;
        name: string;
        type: string;
        linkType: string;
      }>;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.OUTGOING_RELATIONS_FAILED(nodeId),
        err,
      );
    }
  }

  *getNamesInFiles(extensions: readonly string[]): Iterable<{
    id: number;
    name: string;
    file: string;
    nodeKey: string;
  }> {
    if (extensions.length === 0) return;
    // A node key is the path of the file, and `#` with the symbol after it.
    const file = `substr(${SchemaColumns.NODE_KEY}, 1, instr(${SchemaColumns.NODE_KEY} || '${NODE_KEY_SYMBOL_SEPARATOR}', '${NODE_KEY_SYMBOL_SEPARATOR}') - 1)`;
    const matches = extensions.map(() => `file LIKE '%' || ?`).join(" OR ");
    try {
      yield* this.db
        .prepare(
          `SELECT id, name, file, nodeKey FROM (
             SELECT id, name, ${file} AS file, ${SchemaColumns.NODE_KEY} AS nodeKey FROM ${SchemaTables.L2_NODES}
             WHERE ${SchemaColumns.NODE_KEY} IS NOT NULL
           ) WHERE ${matches} ORDER BY id`,
        )
        .iterate(...extensions) as Iterable<{
        id: number;
        name: string;
        file: string;
        nodeKey: string;
      }>;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.ALL_NODES_FAILED,
        err,
      );
    }
  }

  /** Every l2_nodes row — used by `export-topology`. */
  getAllNodes(): L2NodeRow[] {
    try {
      return this.db
        .prepare(`SELECT * FROM ${SchemaTables.L2_NODES}`)
        .all() as L2NodeRow[];
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.ALL_NODES_FAILED,
        err,
      );
    }
  }

  /** Every node_links row — used by `export-topology`. */
  getAllLinks(): NodeLinkRow[] {
    try {
      return this.db
        .prepare(`SELECT * FROM ${SchemaTables.NODE_LINKS}`)
        .all() as NodeLinkRow[];
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.ALL_LINKS_FAILED,
        err,
      );
    }
  }

  /**
   * Drops `l2_nodes_fts`'s AFTER-INSERT/DELETE/UPDATE triggers, runs `fn`, then rebuilds the
   * FTS5 index in one pass and recreates the triggers — the same technique `bulkLoadGraph`
   * already uses internally (see its own doc comment), exposed here for callers that insert/
   * delete many `l2_nodes` rows one at a time across several repo calls instead of in one bulk
   * array (`persist-ast-graph.ts`'s `persistFileAndSymbolNodes`, called once per parsed file).
   * Per-row FTS5 tokenization is the dominant cost at 100k+ nodes; at vscode-repo scale
   * (293k+ nodes) leaving it on turned a `store.withTransaction()`-wrapped persist's WAL into
   * unboundedly large and eventually failing with SQLite's own "disk I/O error" (Windows-side
   * WAL/shm growth, not the transaction wrapping itself, which was independently verified
   * atomic) — see docs/cli-test-analysis/typescript-cli-benchmark.md's Tier B re-verification
   * session. Not itself a transaction: DROP/CREATE TRIGGER are DDL, so if `fn` throws inside a
   * caller's own `withTransaction()`, the whole transaction (including these DDL statements)
   * rolls back together and the original triggers come back intact — no separate try/finally
   * needed here.
   */
  withFtsSyncSuspended<T>(fn: () => T): T {
    this.db.exec(FTS_TRIGGER_DROP_SQL);
    const result = fn();
    this.db.exec(
      `INSERT INTO ${SchemaTables.L2_NODES_FTS}(${SchemaTables.L2_NODES_FTS}) VALUES('rebuild')`,
    );
    this.db.exec(FTS_TRIGGER_RECREATE_SQL);
    return result;
  }

  /**
   * Rebuild-not-upsert bulk load (STOR-002 hydration). Single `db.transaction()` wrapping
   * prepared-statement loops — no autocommit-per-row, no ORM — per STOR-002's performance
   * guardrails. `node_key` is the stable cross-machine identity (STOR-005); edges reference it
   * instead of a rowid, so a fresh rowid space each hydration is fine — it's assigned here and
   * never leaves this process.
   */
  bulkLoadGraph(input: {
    projectId: number;
    nodes: Array<{ nodeKey: string; name: string; filePath?: string }>;
    edges: Array<{ source: string; target: string; type: string }>;
  }): { nodesLoaded: number; edgesLoaded: number; edgesDropped: number } {
    try {
      const run = this.db.transaction(() => {
        // The l2_nodes_fts AFTER-INSERT trigger fires (and tokenizes) once per row, which is the
        // dominant cost at 100k+ nodes (STOR-002's <10s bar). Dropping the triggers for the
        // duration of the bulk load and resyncing the FTS5 index with a single 'rebuild' command
        // afterward does the same tokenization work in bulk instead of once per row.
        this.db.exec(FTS_TRIGGER_DROP_SQL);

        this.db
          .prepare(`DELETE FROM ${SchemaTables.DOCUVIA_META} WHERE key GLOB ?`)
          .run(LSP_CALL_PREFIX + "*");
        this.db.exec(`DELETE FROM ${SchemaTables.NODE_LINKS}`);
        this.db.exec(`DELETE FROM ${SchemaTables.L2_NODE_L1_TAGS}`);
        this.db.exec(`DELETE FROM ${SchemaTables.L2_NODES}`);

        const insertNode = this.db.prepare(
          `INSERT INTO ${SchemaTables.L2_NODES} (${SchemaColumns.PROJECT_ID}, name, type, description, ${SchemaColumns.PATH_PATTERNS}, ${SchemaColumns.NODE_KEY})
           VALUES (?, ?, ?, '', ?, ?)`,
        );
        const keyToId = new Map<string, number>();
        for (const node of input.nodes) {
          const result = insertNode.run(
            input.projectId,
            node.name,
            L2NodeTypes.MODULE,
            JSON.stringify(node.filePath ? [node.filePath] : []),
            node.nodeKey,
          );
          keyToId.set(node.nodeKey, Number(result.lastInsertRowid));
        }

        const insertLink = this.db.prepare(
          `INSERT INTO ${SchemaTables.NODE_LINKS} (${SchemaColumns.SOURCE_NODE_ID}, ${SchemaColumns.TARGET_NODE_ID}, ${SchemaColumns.LINK_TYPE}) VALUES (?, ?, ?)`,
        );
        let edgesLoaded = 0;
        let edgesDropped = 0;
        for (const edge of input.edges) {
          const sourceId = keyToId.get(edge.source);
          const targetId = keyToId.get(edge.target);
          if (sourceId === undefined || targetId === undefined) {
            edgesDropped++;
            continue;
          }
          insertLink.run(sourceId, targetId, edge.type);
          edgesLoaded++;
        }

        this.db.exec(
          `INSERT INTO ${SchemaTables.L2_NODES_FTS}(${SchemaTables.L2_NODES_FTS}) VALUES('rebuild')`,
        );
        this.db.exec(FTS_TRIGGER_RECREATE_SQL);
        reattachDecisions(this.db);

        return { nodesLoaded: input.nodes.length, edgesLoaded, edgesDropped };
      });
      return run();
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.BULK_LOAD_FAILED,
        err,
      );
    }
  }

  /**
   * Deletes `node_links` rows whose source or target id no longer exists in `l2_nodes` — see the
   * `IGraphNodesRepo.pruneOrphanedLinks` doc comment for where these came from (databases
   * written before #508 D9; Tier B batch hygiene, PLAT-007/phase1-decision-integration.md §8d). `NOT IN` against a (typically small)
   * `l2_nodes.id` set is simplest and matches this table's expected scale; no index tuning done
   * beyond the existing primary keys.
   */
  pruneOrphanedLinks(): number {
    try {
      const result = this.db
        .prepare(
          `DELETE FROM ${SchemaTables.NODE_LINKS}
           WHERE ${SchemaColumns.SOURCE_NODE_ID} NOT IN (SELECT id FROM ${SchemaTables.L2_NODES})
              OR ${SchemaColumns.TARGET_NODE_ID} NOT IN (SELECT id FROM ${SchemaTables.L2_NODES})`,
        )
        .run();
      this.db
        .prepare(
          `DELETE FROM ${SchemaTables.DOCUVIA_META}
           WHERE key GLOB ? AND CAST(substr(key, ?) AS INTEGER) NOT IN (SELECT id FROM ${SchemaTables.NODE_LINKS})`,
        )
        .run(LSP_CALL_PREFIX + "*", LSP_CALL_PREFIX.length + 1);
      return result.changes;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        GRAPH_REPO_ERROR_MESSAGES.PRUNE_ORPHANED_LINKS_FAILED,
        err,
      );
    }
  }
}

const FTS_TRIGGER_DROP_SQL = `
  DROP TRIGGER IF EXISTS ${SchemaTriggers.L2_NODES_FTS_AFTER_INSERT};
  DROP TRIGGER IF EXISTS ${SchemaTriggers.L2_NODES_FTS_AFTER_DELETE};
  DROP TRIGGER IF EXISTS ${SchemaTriggers.L2_NODES_FTS_AFTER_UPDATE};
`;

/** Must stay textually identical to the trigger definitions in migrations/0001_init.sql — bulkLoadGraph() drops these for the duration of the load and recreates them here afterward. */
const FTS_TRIGGER_RECREATE_SQL = `
  CREATE TRIGGER IF NOT EXISTS ${SchemaTriggers.L2_NODES_FTS_AFTER_INSERT} AFTER INSERT ON ${SchemaTables.L2_NODES} BEGIN
    INSERT INTO ${SchemaTables.L2_NODES_FTS}(rowid, name, description, ${SchemaColumns.PATH_PATTERNS})
    VALUES (new.id, new.name, new.description, new.${SchemaColumns.PATH_PATTERNS});
  END;
  CREATE TRIGGER IF NOT EXISTS ${SchemaTriggers.L2_NODES_FTS_AFTER_DELETE} AFTER DELETE ON ${SchemaTables.L2_NODES} BEGIN
    INSERT INTO ${SchemaTables.L2_NODES_FTS}(${SchemaTables.L2_NODES_FTS}, rowid, name, description, ${SchemaColumns.PATH_PATTERNS})
    VALUES ('delete', old.id, old.name, old.description, old.${SchemaColumns.PATH_PATTERNS});
  END;
  CREATE TRIGGER IF NOT EXISTS ${SchemaTriggers.L2_NODES_FTS_AFTER_UPDATE} AFTER UPDATE ON ${SchemaTables.L2_NODES} BEGIN
    INSERT INTO ${SchemaTables.L2_NODES_FTS}(${SchemaTables.L2_NODES_FTS}, rowid, name, description, ${SchemaColumns.PATH_PATTERNS})
    VALUES ('delete', old.id, old.name, old.description, old.${SchemaColumns.PATH_PATTERNS});
    INSERT INTO ${SchemaTables.L2_NODES_FTS}(rowid, name, description, ${SchemaColumns.PATH_PATTERNS})
    VALUES (new.id, new.name, new.description, new.${SchemaColumns.PATH_PATTERNS});
  END;
`;

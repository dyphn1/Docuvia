import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  wholeFile,
  DocuviaError,
  ENCODING_HEX,
  ErrorCodes,
  HASH_ALGO_SHA256,
  type IL3NodesRepo,
  type L3NodeRow,
  type L3AnchorRange,
  type L3DecisionSource,
  ValidityStatuses,
  L3DecisionSources,
  L3_IMPORT_SOURCE,
  type ValidityStatus,
} from "@workspace/contracts";
import { SchemaTables, SchemaColumns } from "../constants.js";

/** No node has it, so a decision with it counts as detached. */
const NO_NODE_ID = 0;

const L3_NODES_ERROR_MESSAGES = {
  GET_BY_ID_FAILED: (id: number) => `Failed to get l3 node by id ${id}`,
  GET_ALL_EXPORTABLE_FAILED: "Failed to get all exportable l3 nodes",
  GET_ALL_ANCHORED_FAILED: "Failed to get all anchored l3 nodes",
  GET_BY_L2_NODE_ID_FAILED: (l2NodeId: number) =>
    `Failed to get l3 nodes for l2_node_id ${l2NodeId}`,
  UPSERT_DECISION_FAILED: "Failed to upsert l3 decision",
  IMPORT_CARD_FAILED: "Failed to import l3 card",
  WITHOUT_FILE_FAILED: "Failed to list the decisions without a file",
  REATTACH_FAILED: "Failed to reattach decisions to their files",
  UPDATE_VALIDITY_STATUS_FAILED: (id: number) =>
    `Failed to update validity status for l3 node ${id}`,
} as const;

/**
 * Decisions whose l2 node is gone although a file they came from is in the graph (#620). Re-parsing
 * a file replaces its nodes, so their ids change. Of the rows with the same content only one is
 * picked, a live one before a superseded one, and none when a live copy is still attached: before
 * #620 a sync could import a second copy of a detached decision.
 */
const REATTACHABLE_IDS_SQL = `
  SELECT id FROM (
    SELECT d.id, ROW_NUMBER() OVER (
      PARTITION BY COALESCE(d.${SchemaColumns.CONTENT_HASH}, d.id)
      ORDER BY d.validity_status = '${ValidityStatuses.GARBAGE}', d.id
    ) AS copy
    FROM ${SchemaTables.L3_NODES} d
    WHERE d.${SchemaColumns.L2_NODE_ID} NOT IN (SELECT id FROM ${SchemaTables.L2_NODES})
      AND EXISTS (${sourceFileNodeSql("d")})
      AND NOT EXISTS (
        SELECT 1 FROM ${SchemaTables.L3_NODES} a
        JOIN ${SchemaTables.L2_NODES} n ON n.id = a.${SchemaColumns.L2_NODE_ID}
        WHERE a.${SchemaColumns.CONTENT_HASH} = d.${SchemaColumns.CONTENT_HASH}
          AND (
            a.validity_status <> '${ValidityStatuses.GARBAGE}'
            OR d.validity_status = '${ValidityStatuses.GARBAGE}'
          )
      )
  ) WHERE copy = 1`;

/** The file node of the first source file that the graph has; decisions are anchored to files. A file
 *  node is named by its path, which keeps a symbol key such as `a.ts#x` from matching a file name. */
function sourceFileNodeSql(row: string): string {
  return `SELECT n.id FROM json_each(CASE WHEN json_valid(${row}.source_files) THEN ${row}.source_files ELSE '[]' END) f
    JOIN ${SchemaTables.L2_NODES} n ON n.${SchemaColumns.NODE_KEY} = f.value AND n.name = f.value
    ORDER BY f.key LIMIT 1`;
}

/** Points detached decisions at the current node of their file. Returns how many were repaired. */
export function reattachDecisions(db: Database.Database): number {
  return db
    .prepare(
      `UPDATE ${SchemaTables.L3_NODES}
       SET ${SchemaColumns.L2_NODE_ID} = (${sourceFileNodeSql(SchemaTables.L3_NODES)})
       WHERE id IN (${REATTACHABLE_IDS_SQL})`,
    )
    .run().changes;
}

/** `content_hash` = sha256 over `nodeType + "\n" + title + "\n" + content` (phase1-decision-integration.md §3c). */
function computeContentHash(
  nodeType: string,
  title: string,
  content: string,
): string {
  return crypto
    .createHash(HASH_ALGO_SHA256)
    .update(`${nodeType}\n${title}\n${content}`)
    .digest(ENCODING_HEX);
}

/**
 * `l3` repo — `l3_nodes` (AI-generated decisions) persistence, including the content-hash upsert
 * `analyze <targetPath>`'s LLM decision-extraction pipeline writes through
 * (phase1-decision-integration.md §3c/§3d; PLAT-007 Tier C point 1).
 */
export class L3NodesRepo implements IL3NodesRepo {
  constructor(private readonly db: Database.Database) {}

  getById(id: number): L3NodeRow | undefined {
    try {
      return this.db
        .prepare(`SELECT * FROM ${SchemaTables.L3_NODES} WHERE id = ?`)
        .get(id) as L3NodeRow | undefined;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        L3_NODES_ERROR_MESSAGES.GET_BY_ID_FAILED(id),
        err,
      );
    }
  }

  /** Excludes stale/superseded decisions (`validity_status = 'garbage'`) — used by `export-topology`. */
  getAllExportable(): L3NodeRow[] {
    try {
      return this.db
        .prepare(
          `SELECT * FROM ${SchemaTables.L3_NODES} WHERE validity_status != '${ValidityStatuses.GARBAGE}'`,
        )
        .all() as L3NodeRow[];
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        L3_NODES_ERROR_MESSAGES.GET_ALL_EXPORTABLE_FAILED,
        err,
      );
    }
  }

  getAllObsolete(): L3NodeRow[] {
    try {
      return this.db
        .prepare(
          `SELECT * FROM ${SchemaTables.L3_NODES} WHERE validity_status = '${ValidityStatuses.GARBAGE}'`,
        )
        .all() as L3NodeRow[];
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        L3_NODES_ERROR_MESSAGES.GET_ALL_EXPORTABLE_FAILED,
        err,
      );
    }
  }

  /** See `IL3NodesRepo.getAllAnchored`'s doc comment. */
  getAllAnchored(): L3NodeRow[] {
    try {
      return this.db
        .prepare(
          `SELECT * FROM ${SchemaTables.L3_NODES} WHERE anchor_ranges IS NOT NULL OR source_files IS NOT NULL`,
        )
        .all() as L3NodeRow[];
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        L3_NODES_ERROR_MESSAGES.GET_ALL_ANCHORED_FAILED,
        err,
      );
    }
  }

  /** See `IL3NodesRepo.getByL2NodeId`'s doc comment. */
  getByL2NodeId(l2NodeId: number): L3NodeRow[] {
    try {
      return this.db
        .prepare(
          `SELECT * FROM ${SchemaTables.L3_NODES} WHERE ${SchemaColumns.L2_NODE_ID} = ?`,
        )
        .all(l2NodeId) as L3NodeRow[];
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        L3_NODES_ERROR_MESSAGES.GET_BY_L2_NODE_ID_FAILED(l2NodeId),
        err,
      );
    }
  }

  reattachDetached(): number {
    try {
      return reattachDecisions(this.db);
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        L3_NODES_ERROR_MESSAGES.REATTACH_FAILED,
        err,
      );
    }
  }

  countReattachable(): number {
    try {
      return this.db.prepare(REATTACHABLE_IDS_SQL).all().length;
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        L3_NODES_ERROR_MESSAGES.REATTACH_FAILED,
        err,
      );
    }
  }

  listWithoutFile(id?: number): { id: number; title: string }[] {
    try {
      return this.db
        .prepare(
          `SELECT d.id, d.title FROM ${SchemaTables.L3_NODES} d
           WHERE d.validity_status <> '${ValidityStatuses.GARBAGE}'
             AND d.${SchemaColumns.L2_NODE_ID} NOT IN (SELECT id FROM ${SchemaTables.L2_NODES})
             AND NOT EXISTS (${sourceFileNodeSql("d")})
             AND NOT EXISTS (
               SELECT 1 FROM ${SchemaTables.L3_NODES} a
               JOIN ${SchemaTables.L2_NODES} n ON n.id = a.${SchemaColumns.L2_NODE_ID}
               WHERE a.${SchemaColumns.CONTENT_HASH} = d.${SchemaColumns.CONTENT_HASH}
             )
           ${id === undefined ? "" : "AND d.id = ?"}
           ORDER BY d.id`,
        )
        .all(...(id === undefined ? [] : [id])) as {
        id: number;
        title: string;
      }[];
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        L3_NODES_ERROR_MESSAGES.WITHOUT_FILE_FAILED,
        err,
      );
    }
  }

  /** See `IL3NodesRepo.upsertDecision`'s doc comment for the full dedup contract. `source`
   *  defaults to `L3DecisionSources.ANALYZE` when omitted, and is only ever stamped on a fresh
   *  insert — the dedup/occurrence-bump branch never touches an existing row's `source`, so the
   *  first writer's `source` always wins. */
  upsertDecision(input: {
    projectId: number;
    l2NodeId: number;
    title: string;
    content: string;
    nodeType: string;
    confidence: number;
    commitSha: string | null;
    extractionModel: string | null;
    sourceFiles: string[];
    source?: L3DecisionSource;
    /** Region anchors captured at write time (issue #68) — fresh-insert only; see the interface's doc comment. */
    anchorRanges?: L3AnchorRange[] | null;
  }): { id: number; deduped: boolean } {
    try {
      const contentHash = computeContentHash(
        input.nodeType,
        input.title,
        input.content,
      );

      const run = this.db.transaction(() => {
        const existing = this.db
          .prepare(
            `SELECT l3.* FROM ${SchemaTables.L3_NODES} l3
             JOIN ${SchemaTables.L2_NODES} l2 ON l2.id = l3.${SchemaColumns.L2_NODE_ID}
             WHERE l2.${SchemaColumns.PROJECT_ID} = ? AND l3.${SchemaColumns.CONTENT_HASH} = ?
             LIMIT 1`,
          )
          .get(input.projectId, contentHash) as L3NodeRow | undefined;

        if (existing) {
          const sourceCommits: string[] = existing.source_commits
            ? JSON.parse(existing.source_commits)
            : [];
          if (input.commitSha && !sourceCommits.includes(input.commitSha)) {
            sourceCommits.push(input.commitSha);
          }
          this.db
            .prepare(
              `UPDATE ${SchemaTables.L3_NODES}
               SET occurrence_count = occurrence_count + 1,
                   last_verified_at = CURRENT_TIMESTAMP,
                   source_commits = ?
               WHERE id = ?`,
            )
            .run(JSON.stringify(sourceCommits), existing.id);
          this.db
            .prepare(
              `INSERT INTO ${SchemaTables.DOCUVIA_META} (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
            )
            .run("tierCProcessedThisRun", "true");
          return { id: existing.id, deduped: true };
        }

        const initialSourceCommits = JSON.stringify(
          input.commitSha ? [input.commitSha] : [],
        );
        const anchorRangesJson =
          input.anchorRanges && input.anchorRanges.length > 0
            ? JSON.stringify(input.anchorRanges)
            : null;
        const result = this.db
          .prepare(
            `INSERT INTO ${SchemaTables.L3_NODES}
               (${SchemaColumns.L2_NODE_ID}, title, content, node_type, source_commits,
                initial_source_commits, commit_hash, ai_generated, confidence, source,
                ${SchemaColumns.CONTENT_HASH}, extraction_model, source_files, anchor_ranges)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            input.l2NodeId,
            input.title,
            input.content,
            input.nodeType,
            initialSourceCommits,
            initialSourceCommits,
            input.commitSha,
            input.confidence,
            input.source ?? L3DecisionSources.ANALYZE,
            contentHash,
            input.extractionModel,
            JSON.stringify(input.sourceFiles),
            anchorRangesJson,
          );
        // The anchor was resolved before this transaction; an analysis may have replaced the node
        // since then (the post-commit hook starts both at once).
        const anchor = this.db
          .prepare(`SELECT 1 FROM ${SchemaTables.L2_NODES} WHERE id = ?`)
          .get(input.l2NodeId);
        if (!anchor) reattachDecisions(this.db);
        this.db
          .prepare(
            `INSERT INTO ${SchemaTables.DOCUVIA_META} (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          )
          .run("tierCProcessedThisRun", "true");
        return { id: Number(result.lastInsertRowid), deduped: false };
      });

      // Dedup SELECT then INSERT/UPDATE: IMMEDIATE so a concurrent writer can't invalidate the
      // read snapshot before the write (SQLITE_BUSY_SNAPSHOT, issue #480).
      return run.immediate();
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        L3_NODES_ERROR_MESSAGES.UPSERT_DECISION_FAILED,
        err,
      );
    }
  }

  /** The same decision can be here without a node, and without a file that leads to one. */
  private reattachCard(input: {
    l2NodeId: number;
    contentHash: string;
    sourceFiles: string[];
  }): { id: number } | undefined {
    return this.db
      .prepare(
        `UPDATE ${SchemaTables.L3_NODES} SET ${SchemaColumns.L2_NODE_ID} = ?, source_files = ?
         WHERE id = (
           SELECT l3.id FROM ${SchemaTables.L3_NODES} l3
           LEFT JOIN ${SchemaTables.L2_NODES} l2 ON l2.id = l3.${SchemaColumns.L2_NODE_ID}
           WHERE l2.id IS NULL AND l3.${SchemaColumns.CONTENT_HASH} = ?
           LIMIT 1
         ) RETURNING id`,
      )
      .get(
        input.l2NodeId,
        JSON.stringify(input.sourceFiles),
        input.contentHash,
      ) as { id: number } | undefined;
  }

  private insertCard(
    input: Omit<Parameters<IL3NodesRepo["importCard"]>[0], "l2NodeId">,
    l2NodeId: number,
  ): { id: number; imported: boolean } {
    const sourceCommitsJson = JSON.stringify(input.sourceCommits);
    const result = this.db
      .prepare(
        `INSERT INTO ${SchemaTables.L3_NODES}
           (${SchemaColumns.L2_NODE_ID}, title, content, node_type, source_commits,
            initial_source_commits, ai_generated, source, ${SchemaColumns.CONTENT_HASH},
            extraction_model, source_files, created_at, commit_hash,
            original_source, confidence, anchor_ranges, validity_status)
         VALUES (?, ?, ?, ?, ?, ?, 1, '${L3_IMPORT_SOURCE}', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        l2NodeId,
        input.title,
        input.content,
        input.nodeType,
        sourceCommitsJson,
        sourceCommitsJson,
        input.contentHash,
        input.extractionModel,
        JSON.stringify(input.sourceFiles),
        input.createdAt,
        input.sourceCommits[0] ?? null,
        input.originalSource ?? null,
        input.confidence ?? null,
        input.anchorRanges ? JSON.stringify(input.anchorRanges) : null,
        input.isObsolete ? ValidityStatuses.GARBAGE : ValidityStatuses.PENDING,
      );
    // Mirrors `upsertDecision`'s identical write: signals `snapshot`'s `shouldSkipSnapshot`
    // (SnapshotWorkflow) that `l3_nodes` gained content this run, so a subsequent snapshot
    // isn't wrongly skipped by its headSha-already-stamped heuristic -- `hasSourceCommitInHistory`
    // scans the *whole* knowledge-branch ancestry, so it can find this developer's own older
    // stamped commit even when the current tip (e.g. after a tree-adoption merge) doesn't yet
    // reflect a just-imported teammate's card (L3DIST-005/006/007's self-healing dance).
    this.db
      .prepare(
        `INSERT INTO ${SchemaTables.DOCUVIA_META} (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run("tierCProcessedThisRun", "true");
    return { id: Number(result.lastInsertRowid), imported: true };
  }

  renameSourceFiles(newPathByOldPath: ReadonlyMap<string, string>): void {
    const rows = this.db
      .prepare(
        `SELECT id, source_files, anchor_ranges FROM ${SchemaTables.L3_NODES}
         WHERE json_valid(source_files)
           AND EXISTS (
             SELECT 1 FROM json_each(source_files)
             WHERE value IN (SELECT value FROM json_each(?))
           )`,
      )
      .all(JSON.stringify([...newPathByOldPath.keys()])) as Pick<
      L3NodeRow,
      "id" | "source_files" | "anchor_ranges"
    >[];
    const update = this.db.prepare(
      `UPDATE ${SchemaTables.L3_NODES}
       SET ${SchemaColumns.L2_NODE_ID} = ${NO_NODE_ID}, source_files = ?, anchor_ranges = ?
       WHERE id = ?`,
    );
    const renamed = (file: string) => newPathByOldPath.get(file) ?? file;
    for (const row of rows) {
      const files = JSON.parse(row.source_files!) as string[];
      // The code of the decision is read back from its commit, where the file has the old name.
      const ranges = row.anchor_ranges
        ? (JSON.parse(row.anchor_ranges) as L3AnchorRange[])
        : files.map((file) => wholeFile(file));
      update.run(
        JSON.stringify(files.map(renamed)),
        JSON.stringify(
          ranges.map((range) => ({
            ...range,
            path: renamed(range.path),
            originalPath: range.originalPath ?? range.path,
          })),
        ),
        row.id,
      );
    }
  }

  /** Completes a decision that was imported before its card said who wrote it (#780). */
  private addAuthorship(
    row: L3NodeRow,
    input: {
      sourceCommits: string[];
      originalSource?: string;
      confidence?: number;
    },
  ): void {
    const isUnknown = row.source === L3_IMPORT_SOURCE && !row.original_source;
    if (!isUnknown || !input.originalSource) return;
    this.db
      .prepare(
        `UPDATE ${SchemaTables.L3_NODES}
         SET original_source = ?, confidence = ?, commit_hash = COALESCE(commit_hash, ?)
         WHERE id = ?`,
      )
      .run(
        input.originalSource,
        input.confidence ?? null,
        input.sourceCommits[0] ?? null,
        row.id,
      );
  }

  /** See `IL3NodesRepo.importCard`'s doc comment for the full dedup contract. */
  importCard(input: {
    l2NodeId: number | null;
    contentHash: string;
    title: string;
    content: string;
    nodeType: string;
    sourceCommits: string[];
    extractionModel: string | null;
    sourceFiles: string[];
    createdAt: string;
    originalSource?: string;
    confidence?: number;
    anchorRanges?: L3AnchorRange[];
    isObsolete?: boolean;
  }): { id: number; imported: boolean } {
    try {
      const run = this.db.transaction(() => {
        if (input.l2NodeId === null) {
          const copy = this.db
            .prepare(
              `SELECT * FROM ${SchemaTables.L3_NODES} WHERE ${SchemaColumns.CONTENT_HASH} = ? LIMIT 1`,
            )
            .get(input.contentHash) as L3NodeRow | undefined;
          if (copy) {
            this.addAuthorship(copy, input);
            return { id: copy.id, imported: false };
          }
          return this.insertCard(input, NO_NODE_ID);
        }
        const { l2NodeId } = input;
        const existing = this.db
          .prepare(
            `SELECT l3.* FROM ${SchemaTables.L3_NODES} l3
             JOIN ${SchemaTables.L2_NODES} l2 ON l2.id = l3.${SchemaColumns.L2_NODE_ID}
             WHERE l2.${SchemaColumns.PROJECT_ID} = (
               SELECT ${SchemaColumns.PROJECT_ID} FROM ${SchemaTables.L2_NODES} WHERE id = ?
             ) AND l3.${SchemaColumns.CONTENT_HASH} = ?
             LIMIT 1`,
          )
          .get(l2NodeId, input.contentHash) as L3NodeRow | undefined;

        if (existing) {
          this.addAuthorship(existing, input);
          return { id: existing.id, imported: false };
        }
        const detached = this.reattachCard({ ...input, l2NodeId });
        if (detached) return { id: detached.id, imported: false };

        return this.insertCard(input, l2NodeId);
      });

      // Dedup SELECT then INSERT/UPDATE: IMMEDIATE so a concurrent writer can't invalidate the
      // read snapshot before the write (SQLITE_BUSY_SNAPSHOT, issue #480).
      return run.immediate();
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        L3_NODES_ERROR_MESSAGES.IMPORT_CARD_FAILED,
        err,
      );
    }
  }

  /** See `IL3NodesRepo.updateValidityStatus`'s doc comment. */
  updateValidityStatus(id: number, status: ValidityStatus): void {
    try {
      this.db
        .prepare(
          `UPDATE ${SchemaTables.L3_NODES} SET validity_status = ? WHERE id = ? AND validity_status != ?`,
        )
        .run(status, id, status);
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        L3_NODES_ERROR_MESSAGES.UPDATE_VALIDITY_STATUS_FAILED(id),
        err,
      );
    }
  }
}

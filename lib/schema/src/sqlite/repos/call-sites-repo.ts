import type Database from "better-sqlite3";
import { DocuviaError, ErrorCodes } from "@workspace/contracts";
import type {
  AstCallSiteRow,
  ICallSitesRepo,
  SnapshotCallSiteRow,
} from "@workspace/contracts";
import { SchemaTables, SchemaColumns } from "../constants.js";

const CALL_SITES_REPO_ERROR_MESSAGES = {
  READ_ALL_FAILED: (projectId: number) =>
    `Failed to read snapshot call sites for project ${projectId}`,
  REPLACE_PROJECT_FAILED: (projectId: number) =>
    `Failed to replace call sites for project ${projectId}`,
} as const;

/**
 * `callSites` repo — `ast_call_sites` reads/writes (issue #11 plan A, Slice 3). Tier A's
 * `collectCallEdges` (ast-worker.ts) computes each call site's source position; this table is
 * the durable read-back surface Tier B's forward resolution pass seeds itself from. See
 * `migrations/0008_ast_call_sites.sql`'s header comment for why this is one row per call site,
 * not one row per resolved edge.
 */
export class CallSitesRepo implements ICallSitesRepo {
  constructor(private readonly db: Database.Database) {}

  /** Deletes every call-site row for one (project, file) — see `ICallSitesRepo.deleteForFile`'s
   *  doc comment on the delete-then-reinsert-on-reparse pattern this mirrors. */
  deleteForFile(projectId: number, filePath: string): void {
    this.db
      .prepare(
        `DELETE FROM ${SchemaTables.AST_CALL_SITES} WHERE ${SchemaColumns.PROJECT_ID} = ? AND ${SchemaColumns.FILE_PATH} = ?`,
      )
      .run(projectId, filePath);
  }

  /** Bulk-inserts one file's call sites via one prepared statement in a loop (matches
   *  GraphPersisterService.insertFunctionNodes' existing bulk-insert idiom). No-op on an
   *  empty array. The issue #192 decomposition fields insert NULL when absent, matching
   *  pre-0012 rows so old/new rows are shape-compatible. */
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
  ): void {
    if (callSites.length === 0) return;

    const insert = this.db.prepare(
      `INSERT INTO ${SchemaTables.AST_CALL_SITES} (${SchemaColumns.PROJECT_ID}, ${SchemaColumns.FILE_PATH}, ${SchemaColumns.TARGET_FUNCTION}, ${SchemaColumns.START_LINE}, ${SchemaColumns.START_COLUMN}, ${SchemaColumns.CALLEE_NAME}, ${SchemaColumns.RECEIVER_TEXT}, ${SchemaColumns.CALLEE_KIND})
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const callSite of callSites) {
      insert.run(
        projectId,
        filePath,
        callSite.targetFunction,
        callSite.startLine,
        callSite.startColumn,
        callSite.calleeName ?? null,
        callSite.receiverText ?? null,
        callSite.calleeKind ?? null,
      );
    }
  }

  /** Tier B's read-back — see `ICallSitesRepo.getForFiles`'s doc comment (D4: keyed by the exact
   *  `filePaths` strings passed in, no path normalization; files with zero rows are absent from
   *  the returned map, not present with an empty array). Returns an empty map without touching
   *  the database when `filePaths` is empty. */
  getForFiles(
    projectId: number,
    filePaths: string[],
  ): Map<
    string,
    Array<{ targetFunction: string; startLine: number; startColumn: number }>
  > {
    const result = new Map<
      string,
      Array<{ targetFunction: string; startLine: number; startColumn: number }>
    >();
    if (filePaths.length === 0) return result;

    const placeholders = filePaths.map(() => "?").join(",");
    const rows = this.db
      .prepare(
        `SELECT ${SchemaColumns.FILE_PATH}, ${SchemaColumns.TARGET_FUNCTION}, ${SchemaColumns.START_LINE}, ${SchemaColumns.START_COLUMN}
         FROM ${SchemaTables.AST_CALL_SITES}
         WHERE ${SchemaColumns.PROJECT_ID} = ? AND ${SchemaColumns.FILE_PATH} IN (${placeholders})`,
      )
      .all(projectId, ...filePaths) as Pick<
      AstCallSiteRow,
      "file_path" | "target_function" | "start_line" | "start_column"
    >[];

    for (const row of rows) {
      const entry = {
        targetFunction: row.target_function,
        startLine: row.start_line,
        startColumn: row.start_column,
      };
      const existing = result.get(row.file_path);
      if (existing) {
        existing.push(entry);
      } else {
        result.set(row.file_path, [entry]);
      }
    }

    return result;
  }

  /** Issue #217's impact fallback read-back -- see `ICallSitesRepo.getByTargetFunctions`'s doc
   *  comment. Mirrors `getForFiles`'s prepared-statement/IN-clause idiom, keyed by the calling
   *  file instead of filtered by it. Backed by `0011_ast_call_sites_target_idx.sql`. */
  getByTargetFunctions(
    projectId: number,
    targetFunctions: string[],
  ): Map<string, Array<{ startLine: number; startColumn: number }>> {
    const result = new Map<
      string,
      Array<{ startLine: number; startColumn: number }>
    >();
    if (targetFunctions.length === 0) return result;

    // One parameter for all names: a file can have more of them than SQLite takes parameters.
    const names = JSON.stringify(targetFunctions);
    const isNamed = "IN (SELECT value FROM json_each(?))";
    // Issue #192: match the terminal callee_name too -- member calls persisted with a raw
    // `receiver.method` target_function were invisible to this lookup before 0012 even though
    // the callee identifier matched exactly.
    const rows = this.db
      .prepare(
        `SELECT ${SchemaColumns.FILE_PATH}, ${SchemaColumns.START_LINE}, ${SchemaColumns.START_COLUMN}
         FROM ${SchemaTables.AST_CALL_SITES}
         WHERE ${SchemaColumns.PROJECT_ID} = ? AND (${SchemaColumns.TARGET_FUNCTION} ${isNamed} OR ${SchemaColumns.CALLEE_NAME} ${isNamed})`,
      )
      .all(projectId, names, names) as Pick<
      AstCallSiteRow,
      "file_path" | "start_line" | "start_column"
    >[];

    for (const row of rows) {
      const entry = {
        startLine: row.start_line,
        startColumn: row.start_column,
      };
      const existing = result.get(row.file_path);
      if (existing) {
        existing.push(entry);
      } else {
        result.set(row.file_path, [entry]);
      }
    }

    return result;
  }

  /** Snapshot read without SQLite-local ids. The order covers every exported field so repeated
   *  snapshots are byte-identical even if rows were inserted in a different order. */
  getAllForProject(projectId: number): SnapshotCallSiteRow[] {
    try {
      const rows = this.db
        .prepare(
          `SELECT ${SchemaColumns.FILE_PATH}, ${SchemaColumns.TARGET_FUNCTION}, ${SchemaColumns.START_LINE}, ${SchemaColumns.START_COLUMN}, ${SchemaColumns.CALLEE_NAME}, ${SchemaColumns.RECEIVER_TEXT}, ${SchemaColumns.CALLEE_KIND}
         FROM ${SchemaTables.AST_CALL_SITES}
         WHERE ${SchemaColumns.PROJECT_ID} = ?
         ORDER BY ${SchemaColumns.FILE_PATH} COLLATE BINARY, ${SchemaColumns.TARGET_FUNCTION} COLLATE BINARY, ${SchemaColumns.START_LINE}, ${SchemaColumns.START_COLUMN}, ${SchemaColumns.CALLEE_NAME} COLLATE BINARY, ${SchemaColumns.RECEIVER_TEXT} COLLATE BINARY, ${SchemaColumns.CALLEE_KIND} COLLATE BINARY`,
        )
        .iterate(projectId) as Iterable<
        Pick<
          AstCallSiteRow,
          | "file_path"
          | "target_function"
          | "start_line"
          | "start_column"
          | "callee_name"
          | "receiver_text"
          | "callee_kind"
        >
      >;

      return Array.from(rows, (row) => ({
        filePath: row.file_path,
        targetFunction: row.target_function,
        startLine: row.start_line,
        startColumn: row.start_column,
        calleeName: row.callee_name,
        receiverText: row.receiver_text,
        calleeKind: row.callee_kind,
      }));
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        CALL_SITES_REPO_ERROR_MESSAGES.READ_ALL_FAILED(projectId),
        err,
      );
    }
  }

  /** Replaces all call sites for one project as one SQLite transaction. An empty array records a
   *  confirmed empty set, which differs from a snapshot where call-site data is unavailable. */
  replaceForProject(projectId: number, callSites: SnapshotCallSiteRow[]): void {
    try {
      const replace = this.db.transaction(() => {
        this.db
          .prepare(
            `DELETE FROM ${SchemaTables.AST_CALL_SITES} WHERE ${SchemaColumns.PROJECT_ID} = ?`,
          )
          .run(projectId);
        if (callSites.length === 0) return;

        const insert = this.db.prepare(
          `INSERT INTO ${SchemaTables.AST_CALL_SITES} (${SchemaColumns.PROJECT_ID}, ${SchemaColumns.FILE_PATH}, ${SchemaColumns.TARGET_FUNCTION}, ${SchemaColumns.START_LINE}, ${SchemaColumns.START_COLUMN}, ${SchemaColumns.CALLEE_NAME}, ${SchemaColumns.RECEIVER_TEXT}, ${SchemaColumns.CALLEE_KIND})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const callSite of callSites) {
          insert.run(
            projectId,
            callSite.filePath,
            callSite.targetFunction,
            callSite.startLine,
            callSite.startColumn,
            callSite.calleeName,
            callSite.receiverText,
            callSite.calleeKind,
          );
        }
      });
      replace();
    } catch (err) {
      throw DocuviaError.wrap(
        ErrorCodes.DB_QUERY_FAILED,
        CALL_SITES_REPO_ERROR_MESSAGES.REPLACE_PROJECT_FAILED(projectId),
        err,
      );
    }
  }
}

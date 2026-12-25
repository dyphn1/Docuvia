import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GraphStore } from "../graph-store.js";
import { CallSiteResolutionsRepo } from "./call-site-resolutions-repo.js";
import { GraphNodesRepo } from "./graph-repo.js";

// TDD-SOURCE: issue #623 a query that runs once per file must not read the whole project

describe("queries that run once per file (#623)", () => {
  let dir: string;
  let raw: Database.Database;
  let plans: string[];

  /** The real connection, recording the query plan of every statement a repo prepares. */
  function recording(): Database.Database {
    return new Proxy(raw, {
      get(target, key) {
        if (key !== "prepare") {
          const value = Reflect.get(target, key) as unknown;
          return typeof value === "function" ? value.bind(target) : value;
        }
        return (sql: string) => {
          const args = Array.from(sql.matchAll(/\?/g), () => null);
          const rows = target
            .prepare(`EXPLAIN QUERY PLAN ${sql}`)
            .all(...args) as Array<{ detail: string }>;
          plans.push(...rows.map(({ detail }) => detail));
          return target.prepare(sql);
        };
      },
    });
  }

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-plans-"));
    const dbPath = path.join(dir, "local.db");
    await (await GraphStore.open({ dbPath })).close();
    raw = new Database(dbPath);
    raw.exec("INSERT INTO projects (name, repo_url) VALUES ('p', 'u')");
    plans = [];
  });
  afterEach(() => {
    raw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("[happy] deleting a file's nodes looks them up by path", () => {
    raw.exec(
      `INSERT INTO l2_nodes (project_id, name, path_patterns, node_key) VALUES (1, 'a.ts', '["a.ts"]', 'a.ts')`,
    );
    expect(new GraphNodesRepo(recording()).deleteNodesForPath("a.ts")).toEqual([
      1,
    ]);
    expect(plans.join("\n")).toContain("l2_nodes_path_patterns_idx");
    expect(plans.filter((plan) => plan.startsWith("SCAN"))).toEqual([]);
  });

  it("[invalid-input] reading a file without call sites starts from the file index", () => {
    expect(
      new CallSiteResolutionsRepo(recording()).getForFile(1, "none.ts"),
    ).toEqual([]);
    const starts = plans.filter((plan) => /^(SCAN|SEARCH) r\b/.test(plan));
    expect(starts).toHaveLength(2);
    for (const plan of starts) {
      expect(plan).toContain("call_site_resolutions_project_file_idx");
    }
  });

  it("[error-handling] deleting a file that is not in the graph changes nothing", () => {
    expect(new GraphNodesRepo(recording()).deleteNodesForPath("x.ts")).toEqual(
      [],
    );
  });
});

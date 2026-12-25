import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GraphStore } from "../graph-store.js";

// TDD-SOURCE: issue #620 editing a file detaches the decisions recorded about it

const GONE = 9999;

describe("reattaching decisions (#620)", () => {
  let dir: string;
  let store: GraphStore;
  let raw: Database.Database;
  let projectId: number;

  const addNode = (key: string, name = key) =>
    store.graph.insertNode({
      projectId,
      name,
      type: "module",
      description: "",
      pathPatterns: [key.split("#")[0]!],
      nodeKey: key,
      contentHash: "h",
    });
  const addRow = (file: string, hash: string, status = "pending") =>
    Number(
      raw
        .prepare(
          "INSERT INTO l3_nodes (l2_node_id, title, content_hash, validity_status, source_files) VALUES (?, 't', ?, ?, ?)",
        )
        .run(GONE, hash, status, JSON.stringify([file])).lastInsertRowid,
    );
  const nodeOf = (id: number) =>
    raw.prepare("SELECT l2_node_id FROM l3_nodes WHERE id = ?").pluck().get(id);
  const upsert = (l2NodeId: number) =>
    store.l3.upsertDecision({
      projectId,
      l2NodeId,
      title: "t",
      content: "c",
      nodeType: "decision",
      confidence: 1,
      commitSha: null,
      extractionModel: null,
      sourceFiles: ["a.ts"],
    }).id;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-reattach-"));
    const dbPath = path.join(dir, "local.db");
    store = await GraphStore.open({ dbPath });
    raw = new Database(dbPath);
    projectId = Number(
      raw
        .prepare("INSERT INTO projects (name, repo_url) VALUES ('p', 'u')")
        .run().lastInsertRowid,
    );
  });
  afterEach(async () => {
    raw.close();
    await store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("[happy] links a live copy before a superseded one, and only one of them", () => {
    const file = addNode("a.ts");
    const old = addRow("a.ts", "same", "garbage");
    const live = addRow("a.ts", "same");
    const copy = addRow("a.ts", "same");
    expect(store.l3.countReattachable()).toBe(1);
    expect(store.l3.reattachDetached()).toBe(1);
    expect([old, live, copy].map(nodeOf)).toEqual([GONE, file, GONE]);
    expect(store.l3.countReattachable()).toBe(0);
  });

  it("[state-diff] a superseded copy that is attached does not block the live one", () => {
    const file = addNode("a.ts");
    addRow("a.ts", "same", "garbage");
    store.l3.reattachDetached();
    const live = addRow("a.ts", "same");
    expect(store.l3.reattachDetached()).toBe(1);
    expect(nodeOf(live)).toBe(file);
  });

  it("[invalid-input] a missing file named like a symbol key is not linked to that symbol", () => {
    addNode("a.ts");
    addNode("a.ts#x", "x");
    const row = addRow("a.ts#x", "h1");
    expect(store.l3.reattachDetached()).toBe(0);
    expect(nodeOf(row)).toBe(GONE);
  });

  it("[error-handling] a decision written with a node that was just replaced lands on the new node", () => {
    const stale = addNode("a.ts");
    store.graph.deleteNodesForPath("a.ts");
    const current = addNode("a.ts");
    expect(current).not.toBe(stale);
    expect(nodeOf(upsert(stale))).toBe(current);
  });
});

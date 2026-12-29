import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigrations } from "../migration-runner.js";
import { L3NodesRepo } from "./l3-nodes-repo.js";

// TDD-SOURCE: issue #780 an imported decision did not say who wrote it
describe("L3NodesRepo.importCard() authorship", () => {
  let dir: string;
  let db: Database.Database;
  let repo: L3NodesRepo;
  const card = {
    l2NodeId: 1,
    contentHash: "hash",
    title: "Always one",
    content: "It is one.",
    nodeType: "rule",
    sourceCommits: ["c1"],
    extractionModel: null,
    sourceFiles: ["a.ts"],
    createdAt: "2026-01-01",
  };
  const authorship = () =>
    db
      .prepare(
        "SELECT source, original_source, confidence, commit_hash FROM l3_nodes",
      )
      .all();

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-authorship-"));
    db = new Database(path.join(dir, "local.db"));
    applyMigrations(db, path.resolve(__dirname, "../migrations"));
    db.prepare(
      "INSERT INTO projects (id, name, repo_url) VALUES (1, 'p', '')",
    ).run();
    db.prepare(
      "INSERT INTO l2_nodes (id, project_id, name, node_key) VALUES (1, 1, 'a.ts', 'a.ts')",
    ).run();
    repo = new L3NodesRepo(db);
  });
  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("[happy] keeps git-import as the source and says who wrote it", () => {
    repo.importCard({ ...card, originalSource: "analyze", confidence: 0.4 });
    expect(authorship()).toEqual([
      {
        source: "git-import",
        original_source: "analyze",
        confidence: 0.4,
        commit_hash: "c1",
      },
    ]);
  });

  it("[state-diff] completes a decision that came from an older card, once", () => {
    repo.importCard(card);
    expect(authorship()).toMatchObject([{ original_source: null }]);
    repo.importCard({ ...card, originalSource: "analyze", confidence: 0.4 });
    repo.importCard({ ...card, originalSource: "other", confidence: 0.1 });
    expect(authorship()).toMatchObject([
      { original_source: "analyze", confidence: 0.4 },
    ]);
  });

  it("[boundary] finds the decisions without a file, all or one of them", () => {
    const { id } = repo.importCard(card);
    expect(repo.listWithoutFile()).toEqual([]);
    db.pragma("foreign_keys = OFF");
    db.exec("DELETE FROM l2_nodes");
    expect(repo.listWithoutFile()).toEqual([{ id, title: card.title }]);
    expect(repo.listWithoutFile(id)).toHaveLength(1);
    expect(repo.listWithoutFile(id + 1)).toEqual([]);
  });

  it("[invalid-input] a card without commits has no commit", () => {
    repo.importCard({ ...card, sourceCommits: [] });
    expect(authorship()).toMatchObject([{ commit_hash: null }]);
  });

  it("[error-handling] names the step that failed", () => {
    db.exec("DROP TABLE l3_nodes");
    expect(() => repo.importCard(card)).toThrow("Failed to import l3 card");
    expect(() => repo.listWithoutFile()).toThrow("without a file");
  });
});

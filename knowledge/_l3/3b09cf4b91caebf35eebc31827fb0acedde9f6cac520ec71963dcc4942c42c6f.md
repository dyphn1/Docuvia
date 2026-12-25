---
{
  "content_hash": "3b09cf4b91caebf35eebc31827fb0acedde9f6cac520ec71963dcc4942c42c6f",
  "node_type": "change",
  "title": "Source-change workflows invalidate dependency-bound call proofs",
  "l2_path": "knowledge/lib/ui-core/src/workflows/analyze/run-delta-ingestion.ts.md",
  "source_commits": [
    "b3fa1e3be1f5f5df2b7b9b5d36344a3a006c3dec"
  ],
  "extraction_model": null,
  "source_files": [
    "lib/ui-core/src/workflows/analyze/run-delta-ingestion.ts"
  ],
  "created_at": "2026-10-06 00:04:44"
}
---

Delta ingestion hashes changed, deleted, renamed, and configuration paths, transactionally invalidates resolution rows whose dependency fingerprints differ, and reparses the affected caller files before completing the source delta. The incomplete delta source index deliberately falls back to ScopeResolver instead of claiming a still-valid strict proof. Full ingestion and successful hydration invalidate all current proof rows before replacing graph state; complete full ingestion can prove again. Stale Tier B responses remain rejected.

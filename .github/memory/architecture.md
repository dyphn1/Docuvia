# Architecture & Design Memory

## Scope

Docuvia2 is a from-scratch rebuild of only the local-SQLite-backed CLI and its embedded MCP server. There is NO Postgres, NO `artifacts/api-server`, NO `artifacts/vscode-client`, and NO web frontend in this workspace — those remain behind in old Docuvia (`D:\GitHub\Docuvia`), untouched. Do not assume any package, service, or endpoint from old Docuvia exists here unless you've verified it in this repo.

## 🛡️ Core Architectural Invariants (Verified)

1. **`GraphStore` is the one shared memory/state layer**
   - `lib/schema/src/sqlite/graph-store.ts` opens exactly one `better-sqlite3` connection per process invocation — not one connection per service, as old Docuvia had with 9 independent connections.
   - It runs schema migrations on open (via `@workspace/schema`) and owns a `ReadWriteLock` instance (writer-exclusive / multi-reader serialization) as an instance field.
   - It exposes only narrow, typed repos under `lib/schema/src/sqlite/repos/`. There is NO generic raw-SQL escape hatch on its public interface — every query is a named repo method.

2. **Schema single source of truth: `lib/schema`**
   - `lib/schema` (`@workspace/schema`) owns hand-written, versioned SQL migration files (`lib/schema/src/sqlite/migrations/0001_init.sql`), a small hand-written migration runner (`migration-runner.ts`, no external library), and hand-written row types (`types.ts`).
   - There is NO Drizzle ORM anywhere in this workspace — deliberately dropped. Old Docuvia had two parallel schema definitions (a raw-SQL file and a separate Drizzle query-builder layer) that could drift out of sync; Docuvia2 has exactly one.

3. **`docuviaFactory` wires implementations**
   - Implementation packages self-register to `docuviaFactory` (`lib/contracts/src/factory/`) in their own `register.ts`, and the Orchestration layer (`lib/ui-core`) instantiates them. See the Lifecycle & State mandate in `AGENTS.md`.
   - Interfaces live in `lib/contracts/src/interfaces/`. Implementation packages do not import each other.

4. **CLI and MCP both call `docuviaApi`**
   - Commands in `artifacts/cli/src/commands/` and tools in `artifacts/cli/src/mcp/tools/` both go through `lib/ui-core/src/docuvia-api.ts`.

## 📦 Packages (pnpm workspace)

The package table with each layer's responsibility is in `AGENTS.md` (Project Structure). It is not repeated here, so that the two cannot drift apart.

## 🌊 Tiered Background Knowledge Evolution (Phase 1 rollout)

`analyze` incrementally evolves the knowledge graph in two tiers instead of always re-running full extraction (see the indexing-cost-benchmark reasoning: GitNexus ~5min / Graphify ~40min / LSP ~3min full-project cost):

- **Tier A** — real-time, per-file delta ingestion (`run-delta-ingestion.ts`), cheap, always runs. Guarded by two invariant checks that each fall back to `runFullIngestion()` (the "detect → log → fall back" idiom — see `conventions.md`): a stale node-key format stamp (`isNodeKeyFormatStale`), and — since a 2026-08-04 fix — `headSha` not being a descendant of `fromSha` via `IGitProvider.isAncestor()` (catches `git reset --soft`/undone-amend/aborted-rebase cases that previously corrupted the graph by silently misclassifying real files as deleted; see `common_errors.md`).
- **Tier B** — batched LSP-escalation pass with a commit-cap throttle (`run-tier-b-batch.ts`), wired into `analyze --escalate-to-lsp`.
- **Decisions** — record a decision with `analyze <file> --agent-authored`.

Key decisions (governing ADR: `docs/gitbook/adr/platform/PLAT-007-tiered-background-knowledge-evolution.md`):

- The Tier B queue lives in `docuvia_meta`. The pending batch clears after a successful snapshot.

## ✅ Verified state (accumulated across sessions)

- `docuvia init` works end-to-end — git branch creation, `.docuvia/local.db` with correct schema/rows, `.docuvia/logs/init.log` JSONL logging, agent-integration file writes for Cursor/Claude/generic-markdown platforms with `--global`-gated machine-global config write per the ported ADR-035 decision — via both the real CLI subprocess and the MCP tool.
- `analyze` now exists and runs both background-knowledge tiers described above. Snapshot as of the Phase 1 Slice 4 (Tier C) session: 115 test files / 747 tests repo-wide, all green (`lib/ui-core`: 37 files / 242 tests). Treat any specific test count as a point-in-time snapshot, not a ceiling — re-check rather than assume stale.

## 🚧 Not yet built (this section predates the tiered rollout — re-verify before trusting)

The original milestone list here (`analyze`, `status`, `clean`, `review`, `sync`, `snapshot`, `query`, `export --topology`, `impact`) predates the Phase 1 background-knowledge rollout. `analyze` and `snapshot` now exist with substantial functionality (see above). Confirm current command surface via `artifacts/cli/src/commands/` before assuming a command doesn't exist.

## 🧭 Navigation

- Docuvia2 is now self-hosted: use **Docuvia2's own CLI** (`docuvia impact <target>`, `docuvia query`, `docuvia analyze`) against its own repo to locate modules, trace execution flows, and assess blast radius before editing — not GitNexus or another sibling product. GitNexus's integration (`CLAUDE.md`/`AGENTS.md` sections, `.claude/skills/gitnexus/`) was removed 2026-07-22 once Docuvia's own analyze/impact pipeline worked end-to-end on its own codebase.
- Before trusting `impact`/`query` output, confirm the local graph is actually populated (`docuvia status` → `L2 Nodes` > 0) — an earlier benchmark run found the AST worker pipeline crash-looping and producing an empty graph; re-verify this isn't still the case rather than assuming it works.

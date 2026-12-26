# Testing Navigation & Quality Gates

## Test Boundaries

- Unit tests are colocated with source files as `*.unit.test.ts` (e.g. `lib/schema/src/sqlite/read-write-lock.unit.test.ts`).
- `artifacts/cli` splits its `test/` directory into `test/unit/` and `test/integration/`, each with its own script (`test:unit`, `test:integration`) alongside the combined `test` script.
- There is no root-level `test:smoke` or `test:coverage` script in this workspace. Run `pnpm test` (one Vitest run over every package, with coverage) or `pnpm --filter <package> run test` for a single package.

## Observed Test Patterns (Docuvia2)

- **`GraphStore` tests use a real temporary SQLite file, not a DB mock.** `lib/schema/src/sqlite/graph-store.integration.test.ts` opens a fresh `.docuvia/local.db` under `os.tmpdir()` per test via `GraphStore.open()`, and tears it down afterward. The reasoning, per the implementation plan: "the file is the interface" — mocking `better-sqlite3` would hide real migration/lock/schema bugs.
- **`TestSandbox`** (`artifacts/cli/test/support/sandbox.ts`) spawns the real CLI as a subprocess (`execa` + `tsx` against `src/cli.ts`) inside a fresh temp directory, optionally running `git init` first. This drives true end-to-end command tests, e.g. `artifacts/cli/test/integration/commands/init.test.ts` and `artifacts/cli/test/integration/init-cli-mcp-symmetry.test.ts` (which asserts the CLI and the MCP tool produce equivalent results for the same command).
- **Individual services are unit-tested with mocked interfaces**, following the constructor-injection convention in `lib/contracts/src/interfaces/` — a service under test is constructed with hand-written fakes/mocks for its required dependencies rather than a real `GraphStore` or subprocess.
- **Verifying narrow coverage fixes**: when the terminal `--coverage` reporter truncates the "Uncovered Line #s" column, don't trust the truncated summary table. Read the raw `coverage/coverage-final.json` statement/branch maps directly to confirm a specific line range is actually hit. This technique caught a real gap during Phase 1 Slice 4 (Tier C) verification: two of six required gating tests (a mid-run budget-exhaustion branch and a system-load-high skip path) were missing despite the underlying feature code working correctly — the fix was two added tests, confirmed via the raw coverage JSON, not the terminal table.

## Verification Process

- **Don't trust an implementer's self-reported full-suite pass/fail count — re-run it independently.** During the 2026-08-04 delta-ingestion-fix verification, the Backend Developer's own `pnpm run test` report undercounted failures by one (reported 6, actual 7 on `task-verifier`'s independent re-run). The extra failure (`doctor-hydrate-concurrency.test.ts`) was confirmed flaky under full-suite parallel load (passed 3/3 when run in isolation), not a real regression — but that distinction was only caught because the verifier re-ran the suite itself instead of accepting the implementer's summary. The orchestrator runs the full suite once, at the end, instead of trusting a reported count; `task-verifier` re-runs only the tests that cover the change (decided 2026-12-26). Re-run any single failure in isolation before deciding whether it's a real regression or parallel-load flake.

## Verified totals (point-in-time snapshots — re-check, don't assume current)

- Early `init`-only session: `@workspace/core` 116 tests, `@workspace/cli` 14 tests.
- Phase 1 Slice 4 (Tier C) session: 115 test files / 747 tests repo-wide, all green; `lib/ui-core` at 37 files / 242 tests.

CI runs on every PR to `main` (`.github/workflows/ci.yml`), and the Husky `pre-push` hook runs the same checks locally: format, lint, typecheck, build, tests with coverage, and the test-category ratchet. `pre-commit` only runs the typecheck, and formats the staged files and runs the tests related to staged TypeScript files. See Commands in `AGENTS.md`. Old Docuvia's CI (CodeScene/Codacy scans, `db push` to PostgreSQL, Playwright suites) does not apply here.

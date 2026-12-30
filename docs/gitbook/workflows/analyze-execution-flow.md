# `analyze` — Execution Flow vs. Architecture Decisions

> Method: ADR context from `docs/gitbook/adr/**`; call sequence traced from
> `artifacts/cli/src/commands/analyze.ts` through `lib/ui-core/src/workflows/analyze/analyze-workflow.ts`.
>
> **Updated for PLAT-007 Tier A** (see
> [PLAT-007's Tier A section](../adr/platform/PLAT-007-tiered-background-knowledge-evolution.md#tier-a--every-commit-ast-delta-only-deterministic-sub-second)):
> no-arg `analyze` is no longer a read-only config scan — it is now **auto mode**, dispatching to
> a sha fast-path no-op, full ingestion, or delta ingestion. The old config-scan-only diagram below
> is superseded by Mode A's new dispatch.

`docuvia analyze` is several different flows. The two diagrams below cover the calls with and
without a `targetPath`; the flags `--escalate-to-lsp`, `--agent-authored` and `--flush-staged-l3`
select others, described in the [command reference](../user-guide/cli/analyze.md).

## Mode A — No `targetPath`: Auto Mode (Ingestion)

```mermaid
sequenceDiagram
    actor User as User / AI Agent / post-commit hook
    participant CLI as CLI (commands/analyze.ts)
    participant API as docuviaApi.analyze()
    participant WF as AnalyzeWorkflow.executeAutoMode
    participant Store as local.db (docuvia_meta)
    participant Full as runFullIngestion
    participant Delta as runDeltaIngestion
    participant Log as analyze.log (JSONL)

    User->>CLI: docuvia analyze, no path
    CLI->>API: docuviaApi.analyze scopeId logger
    API->>WF: new AnalyzeWorkflow execute
    WF->>Store: open local.db read-write
    WF->>Store: meta.get lastIngestedSourceSha
    alt HEAD equals lastIngestedSourceSha
        WF->>Log: analyze.delta.noop
        WF-->>API: kind autoDeltaNoop
    else graph has no project row or no L2 nodes
        WF->>Full: runFullIngestion
        Note right of Full: seedProjectRow -> runDiscoveryPipeline -> runParseAndPersist -> markSynced (init's own Phase 2-4 helpers, reused verbatim)
        Full->>Store: meta.set lastIngestedSourceSha = HEAD
        Full->>Full: packCurrentGraphOntoKnowledgeBranch, non-fatal
        Note right of Full: A full re-ingestion means the knowledge branch had nothing hydratable, so its tip is as empty as init's own first commit -- pack it now instead of leaving it empty until the next push/manual snapshot (shares init's Phase 4c helper; see init-execution-flow.md).
        Full-->>WF: kind autoFullIngestion
        WF-->>API: result
    else non-empty graph, HEAD moved
        WF->>WF: resolve fromSha (meta key, else newest Docuvia-Source trailer, else fall through to full ingestion)
        WF->>Delta: runDeltaIngestion fromSha HEAD
        Note right of Delta: diff fromSha->HEAD, re-parse added/modified/renamed files, drop deleted files' L2 rows, classify modified files for the Tier B queue -- all under the knowledge-branch lock
        Delta->>Store: meta.set lastIngestedSourceSha = HEAD
        Delta-->>WF: kind autoDelta
        WF-->>API: result
    end
    API-->>CLI: result
    CLI-->>User: prints outcome-specific summary
```

## Mode B — Record a decision

`docuvia analyze <file> --agent-authored` validates decisions from standard input or `--decisions-file`. A path alone fails. The workflow records the supplied text in the graph or stages it until the file can be linked.

```mermaid
flowchart TD
    Input[Decisions and target path] --> Validate{Valid payload?}
    Validate -->|No| Fail[Report the error]
    Validate -->|Yes| Stage{Requested staging or missing graph anchor?}
    Stage -->|Yes| Pending[Save pending decisions]
    Stage -->|No| Save[Write decisions and save cards]
    Pending --> Flush[Flush after ingestion]
```

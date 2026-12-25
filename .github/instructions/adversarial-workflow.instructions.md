---
description: Use for architecture changes and major bugs (Tier 1/2 in .github/memory/workflow.md).
applyTo: "**/*"
---

# Adversarial Implementation Protocol (The Team Falsification Loop)

This pipeline applies to architecture changes and major bugs (Tier 1/2). For those, do not skip the debate phase. Minor features and small fixes (Tier 3/4) follow the lighter process in `.github/memory/workflow.md` instead.

## 1. Product Alignment Check

Before proposing any solution, silently recall Docuvia's core positioning:

- Local-first CLI and embedded MCP server, with no central server
- Git-Isomorphic Knowledge Graph
- Human-in-the-loop Review
- No heavy infrastructure (No Redis/Kafka; rely on SQLite & Node.js).

## 2. Summon the Team (The Debate)

You MUST use the `runSubagent` tool to spawn actual Subagents for the debate. Do NOT output a simulated transcript yourself. Spawn at least two subagents (e.g., 'SRE Challenger' and 'Architect') and pass the critique back and forth between them using the tool. The debate must cover:

- **PM**: Ensures the solution doesn't violate product positioning.
- **Leo (Architect/Dev)**: Proposes the files to touch and exact TypeScript/SQL logic.
- **QA**: Attacks logic edge cases.
- **Max (SRE/Security Challenger)**: Ruthlessly attacks memory limits, OOMs, split-brain concurrency, ReDoS, and distributed scaling.

_The Developer MUST revise their code until Max is satisfied._

## 3. Implementation

Write the code exactly as agreed upon in the final round of the debate.
Commit the changes using Conventional Commits.

## 4. Documentation Sync

You are not done until the knowledge artifacts are updated:

1. Update `docs/gitbook/analysis/roadmap-and-open-items.md` if the task was tracked there.
2. Update `docs/gitbook/architecture/` and `docs/gitbook/adr/` so the architectural baseline matches the new reality.

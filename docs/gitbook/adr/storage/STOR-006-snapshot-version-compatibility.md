---
id: STOR-006
title: Snapshot Version Compatibility
status: accepted
date: 2026-12-30
domains: [storage]
supersedes: []
superseded_by: []
---

# Snapshot Version Compatibility

## Context

A team can share one knowledge branch across several Docuvia releases. An older reader discards all call resolutions when one row contains a status it does not recognize. Raising the whole snapshot version would also discard the call sites.

## Decision

Daniel decided in #799 that a newer release writes its own format on the next save. An older release warns when it encounters a newer format or section.

1. Keep snapshot format 1. Call resolutions move to version 2 and store `corrected` directly. On reading version 1, translate `contradicted` to `corrected` only for a proven call with matching selected and verified targets. See [GRPH-008](../graph/GRPH-008-tiered-call-resolution.md).
2. Read the supported data. A newer call-resolution version leaves the call sites available. A newer call-site version also excludes resolutions. A newer snapshot format excludes the versioned sections. The reader still loads the graph and decisions using the existing checks.
3. Check the branch tip under the knowledge lock before replacing the tree. If the format or a section is newer, keep that tree and add missing decision cards through the decision-only commit path in [STOR-001](STOR-001-git-branch-source-of-truth.md). A decision-only save does not mark the local graph as published or finish a pending Tier B batch. When `sync-knowledge` merges two branches and one has a newer format, its graph is the one that stays.
4. Report each compatibility warning once per command. Human output goes to standard error, which Git hooks can capture. JSON results carry `versionWarnings`.

## Consequences

Every supported save writes the current format without rewriting history. The warning and write protection apply from the release that implements this decision. Keeping the newer graph is not part of what Daniel decided; without it, two versions in one team would replace each other's graph in turn. Already published versions retain their previous behavior: when one of them saves on top of a newer snapshot, its commit follows the newer one, so a sync fast-forwards to it and the graph of the older version stays until a newer version saves again. In a two-file test, 1.39.10 hydrated all four nodes, three links and one call site from a snapshot with a version 2 correction. It skipped the resolution and exited successfully.

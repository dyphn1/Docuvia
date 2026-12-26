---
id: E-0007
signature: older-state-overwrites-newer
class: stale-provenance
title: "State was written or labelled without checking which commit it belongs to"
sites:
  - "lib/core/src/git/hydration.service.ts"
  - "lib/ui-core/src/workflows/snapshot/snapshot-workflow.ts"
scope: in
status: lesson
mechanism_ref: artifacts/cli/test/integration/stale-snapshot.integration.test.ts
episodes:
  - episode: 650-old-snapshot-loaded
    closed: true
    result: "#650: a read command replaced a newer graph with an older snapshot. Fixed in #653."
  - episode: 651-checked-then-written
    closed: true
    result: "#651: the graph changed between the check and the write. Fixed in #659 and #663."
  - episode: 652-wrong-label
    closed: true
    result: "#652: a graph of commit A was packed with the label of commit B. Fixed in #663."
  - episode: 635-uncommitted-changes
    closed: false
    result: "#635: `init` puts uncommitted changes in a graph that is labelled as HEAD. Read in the code, not reproduced."
---

## Cue

You load, store, pack or label a graph.

## Lesson

- **Invariant:** the label is the commit the content was built from, and only a descendant replaces an existing graph.
- Check again inside the transaction that writes. Another worktree or the hook may have been faster.

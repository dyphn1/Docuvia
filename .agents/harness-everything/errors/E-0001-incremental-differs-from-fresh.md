---
id: E-0001
signature: incremental-differs-from-fresh
class: partial-view
title: "An update after a commit gave a different graph than a fresh init"
sites:
  - "lib/core/src/graph/persist-ast-graph.ts"
  - "lib/core/src/graph/scope-resolver.ts"
scope: in
status: open
mechanism_ref: scripts/version-baseline/compare.mjs
episodes:
  - episode: 620-decisions-detached
    closed: true
    result: "#620: parsing a file again gave its nodes new ids, and all 126 decisions of this repository pointed at nodes that were gone. Fixed in #622."
  - episode: 631-go-links-lost
    closed: true
    result: "#631: the resolver knew only the files parsed again, so calls to unchanged Go files vanished (4 to 0). Fixed in #633."
  - episode: 680-reexports-lost
    closed: false
    result: "#680: links through `index.ts`, `__init__.py` and `pub use` vanish for the same reason."
  - episode: 681-overloads
    closed: false
    result: "#681: with several declarations of one name, an update picks the first and a fresh init the last."
  - episode: 827-line-endings
    closed: true
    result: "#827: `init` hashed CRLF from the disk and an update LF from Git, so unchanged calls got new ids in the shared branch."
  - episode: 815-large-change
    closed: true
    result: "#815: above 128 files an update proves no TypeScript call. It kept guesses instead, which were wrong 6 times in 5 commits, and only the log said so. It adds no guess now, and `status` and `impact` say what may be missing."
---

## Cue

You change parsing, linking, storing or anything that runs on part of the project.

## Lesson

- **Invariant:** updating after a commit gives the same graph as a fresh init of that commit. Decided on 2026-12-31 (#815): after a very large TypeScript change calls may be missing, but none may be wrong, and `status` and `impact` say so.
- Test it that way: build once, change a file, update, and compare with a fresh build. Do it for every language, not only the one in the issue.
- The script in `mechanism_ref` compares this on six public projects, but nobody runs it automatically yet.

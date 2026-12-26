---
id: E-0006
signature: cost-not-measured-at-size
class: cost-shape
title: "Time or memory grew far beyond the size of the work, and nobody had measured it"
sites:
  - "lib/core/src/graph/"
  - "lib/core/src/ast/"
scope: in
status: lesson
mechanism_ref: scripts/version-baseline/compare.mjs
episodes:
  - episode: 623-hash-per-call
    closed: true
    result: "#623: every call hashed the whole file again, 92% of the time of `init`. Fixed in #670."
  - episode: 624-memory-of-init
    closed: false
    result: "#624: several GB for large projects. #671 and #674 cut the peak."
  - episode: 686-parsers-compiled-twice
    closed: false
    result: "#686: analyzing one TypeScript file after a commit took about 1.3 GB, because V8 compiled the parser a second time."
---

## Cue

You add work per file, per call or per commit, or something that stays in memory.

## Lesson

- Measure time **and** memory, on a large project and on the smallest everyday case (one file after a commit).
- On macOS use the peak memory footprint. The resident size is misleading once the system compresses memory.

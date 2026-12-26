---
id: E-0010
signature: test-limit-too-tight
class: test-coupling
title: "A fixed time limit in a test failed on a slower machine"
sites:
  - "artifacts/cli/test/integration/package-install.test.ts"
  - "lib/ui-core/src/workflows/doctor/document-references.unit.test.ts"
scope: in
status: open
mechanism_ref: null
episodes:
  - episode: package-install-windows
    closed: true
    result: "`npm install` took longer than 120 s on Windows in runs 51884160182, 51891511622 and 51891651049. Raised in `a5c86c37e`."
  - episode: document-references-windows
    closed: false
    result: "6.9 s against a limit of 5 s in run 51897245292. The limit is unchanged."
---

## Cue

You write a time limit or a performance assertion.

## Lesson

- Windows runners are several times slower than a Mac. Compare with a control in the same run, or leave room for the slowest runner.
- A command that really waits for a lock is a product problem, not a test limit (#634).

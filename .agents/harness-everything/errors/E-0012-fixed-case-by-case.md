---
id: E-0012
signature: fixed-case-by-case
class: fix-loop
title: "Each round fixed the reported example and the next round found another of the same kind"
sites:
  - "lib/ui-core/src/workflows/doctor/document-references.ts"
scope: in
status: lesson
mechanism_ref: null
episodes:
  - episode: 598-false-alarms
    closed: false
    result: "The document check needed #656, #662 and #666, and about 61 reports are still left on a repository with 696 documents."
---

## Cue

The second finding of the same kind in the same feature.

## Lesson

- Stop fixing examples. Name the rule that is broken, list every place that makes the same decision, and test them together.
- Same class as E-0007 of Harness-everything.

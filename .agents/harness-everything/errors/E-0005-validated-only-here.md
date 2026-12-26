---
id: E-0005
signature: validated-only-here
class: unrepresentative-sample
title: "A feature was tried only on this repository and was wrong on others"
sites:
  - "lib/ui-core/src/workflows/doctor/document-references.ts"
  - "lib/core/src/graph/language-import-paths.ts"
scope: in
status: lesson
mechanism_ref: scripts/version-baseline/compare.mjs
episodes:
  - episode: 598-document-check
    closed: true
    result: "PR #662: all 10 reports on hugo and rust-analyzer were false; GitHub CLI had 175, 6 after the fix."
  - episode: 678-python-c-imports
    closed: true
    result: "#678: only the path rules of JavaScript were known, so files that import a Python, C or C++ file were not found. Fixed in #683."
  - episode: 616-non-ascii-names
    closed: true
    result: "#616: files with Chinese names were left out without a warning. Fixed in #619."
---

## Cue

A feature reads projects: files, documents, imports, Git history.

## Lesson

- This repository is TypeScript with English file names. Try at least one project of each supported language, one with other names, and one that nobody here has seen.
- Count the false reports before the release, not after.

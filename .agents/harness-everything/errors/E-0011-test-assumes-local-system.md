---
id: E-0011
signature: test-assumes-local-system
class: portability
title: "A test expected what only the system of the author does"
sites:
  - "lib/core/src/graph/language-import-paths.integration.test.ts"
scope: in
status: lesson
mechanism_ref: null
episodes:
  - episode: 683-file-name-case
    closed: true
    result: "PR #683: the test expected `Config.h` to open as `config.h`. True on macOS, false on Ubuntu (run 51937533771). Fixed in `111b9b6fd`."
---

## Cue

A test touches file names, paths, links, shells or processes.

## Lesson

- Ask the system in the test what it does, and expect the matching answer.
- Wait for CI on all three systems before calling it done.

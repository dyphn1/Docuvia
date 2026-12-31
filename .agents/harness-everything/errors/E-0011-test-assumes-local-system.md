---
id: E-0011
signature: test-assumes-local-system
class: portability
title: "A test expected what only the system of the author does"
sites:
  - "lib/core/src/graph/language-import-paths.integration.test.ts"
  - "artifacts/cli/test/integration/git-hooks.integration.test.ts"
scope: in
status: lesson
mechanism_ref: null
episodes:
  - episode: 683-file-name-case
    closed: true
    result: "PR #683: the test expected `Config.h` to open as `config.h`. True on macOS, false on Ubuntu (run 51937533771). Fixed in `111b9b6fd`."
  - episode: 813-global-docuvia
    closed: true
    result: "PR #813: a test expected `doctor` to find `docuvia` before it had installed one. True on a machine with a global `docuvia`, false on every CI runner (run 52780245804)."
  - episode: 823-gopls-test-skipped
    closed: true
    result: "#823: the Go test skips itself without gopls, and no CI runner had one, so a feature that never worked on Windows stayed green. CI installs gopls now."
  - episode: 833-short-folder-name
    closed: true
    result: "PR #833: gopls refuses a folder that is not named as on the disk, such as `RUNNER~1`. Seen only once CI had gopls; Docuvia passes the real name now."
---

## Cue

A test touches file names, paths, links, shells or processes.

## Lesson

- Ask the system in the test what it does, and expect the matching answer.
- A tool that the author has installed is part of the local system. Run tests that start `docuvia` once with a PATH and an npm prefix without it.
- Wait for CI on all three systems before calling it done.

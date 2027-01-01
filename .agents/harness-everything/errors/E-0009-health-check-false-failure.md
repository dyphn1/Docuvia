---
id: E-0009
signature: health-check-false-failure
class: narrow-assumption
title: "The health check called a normal setup broken"
sites:
  - "lib/ui-core/src/workflows/doctor/"
scope: in
status: open
mechanism_ref: null
episodes:
  - episode: 637-windows-hook
    closed: true
    result: "#637: working hooks on Windows were reported as missing."
  - episode: 641-unused-options
    closed: true
    result: "#641: optional steps that were never used counted as 3 failures."
  - episode: 649-no-remote
    closed: true
    result: "#649: a project without a remote counted as a failure."
  - episode: 689-language-servers
    closed: false
    result: "#689: language servers that are not installed fail although that step is optional and off."
  - episode: 835-settled-log-errors
    closed: true
    result: "#835: errors in the logs counted forever, so 69 entries of October still failed the check in January."
  - episode: 834-fix-that-does-nothing
    closed: true
    result: "#834: a check suggested `doctor --fix` for an edited hook that `--fix` leaves alone on purpose."
---

## Cue

You add or change a check in `doctor`.

## Lesson

- List the normal setups first: Windows, no remote, no Node project, optional step never used, brand-new project. Each one must pass.
- `FAIL` means that something the user relies on is broken, and the message says how to repair it.
- A suggestion has to work in exactly the state that is reported. What is read from a history needs a rule for when it is over.

---
id: E-0002
signature: unknown-reported-as-safe
class: missing-unknown-state
title: 'Something unknown, unchecked or unfinished was reported as "none", "low risk" or "done"'
sites:
  - "lib/core/src/review/"
  - "lib/ui-core/src/workflows/init/init-workflow.ts"
  - ".github/workflows/"
scope: in
status: open
mechanism_ref: null
episodes:
  - episode: 609-require-not-seen
    closed: true
    result: "#609: `require()` was not parsed, and the brief said there are no dependents."
  - episode: 639-go-rust-not-checked
    closed: false
    result: "#639: `review` said it had checked Go and Rust manifests that it does not read. #643 fixed most of it."
  - episode: 638-renamed-symbol
    closed: true
    result: "PR #638: asking for a renamed function answered with another one, and unknown risk was shown as low."
  - episode: 672-interrupted-init
    closed: true
    result: "#672: `init` after an interruption reported success on an incomplete graph."
  - episode: 676-review-did-not-run
    closed: true
    result: "#676: the automatic review failed for 7 of 7 files and showed a check mark."
  - episode: 630-hooks-cannot-run
    closed: false
    result: "#630: `init` succeeds in a project without Node, and every hook then fails silently."
  - episode: 687-wrong-base
    closed: false
    result: "#687: `review` with a base that does not exist says 0 files changed and low risk, exit code 0."
  - episode: 818-hook-never-reached
    closed: true
    result: "#818: `doctor` looked for the text of the hook and said PASS, although an `exit 0` before it kept it from running."
  - episode: 823-server-answered-nothing
    closed: true
    result: "#823: gopls could not load the project and answered every question with nothing. That counted as checked: 100% coverage, 0 confirmed calls."
---

## Cue

You write an answer, a summary, a status or an exit code.

## Lesson

- **Invariant:** "I do not know" has its own value and its own words. It never becomes zero, none, low or success.
- For every answer ask what it says when the input is missing, unsupported, stale or interrupted, and test that case.
- Related: E-0027 of Harness-everything.

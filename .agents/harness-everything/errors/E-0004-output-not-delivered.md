---
id: E-0004
signature: output-not-delivered
class: wrong-channel
title: "The output was written where the model never sees it"
sites:
  - "artifacts/cli/src/constants/init-templates.ts"
scope: in
status: lesson
mechanism_ref: null
episodes:
  - episode: 644-search-hook-stdout
    closed: true
    result: "#644: `PreToolUse` ignores plain stdout. The text has to be in `hookSpecificOutput.additionalContext`. Fixed in #646. Harness-everything had the same class in its issues #758 and #760."
---

## Cue

You add a message, reminder or context for an agent.

## Lesson

- Output exists is not the same as output arrives. Check at the receiver, for each host and each event.

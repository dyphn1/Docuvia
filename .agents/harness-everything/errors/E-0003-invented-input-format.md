---
id: E-0003
signature: invented-input-format
class: test-coupling
title: "The tests used an input format that the host never sends"
sites:
  - "artifacts/cli/src/constants/init-templates.ts"
scope: in
status: lesson
mechanism_ref: null
episodes:
  - episode: 644-search-hook-fields
    closed: true
    result: "#644: the Claude Code search hook read `args`, the host sends `tool_input`. The tests used the invented format, so the hook had never worked. Fixed in #646."
---

## Cue

You test something that another program calls: a hook, an MCP client, a Git hook.

## Lesson

- Take the input from a real call or the official documentation, and name the source in the test.
- Prove it once in the real host before the feature counts as done.
- Same class as E-0008 of Harness-everything.

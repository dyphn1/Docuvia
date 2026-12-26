---
id: E-0008
signature: data-sent-without-notice
class: privacy
title: "Project data went to the remote by default, and nothing said so"
sites:
  - "lib/contracts/src/constants/"
  - "artifacts/cli/src/constants/init-templates.ts"
scope: in
status: lesson
mechanism_ref: null
episodes:
  - episode: 640-knowledge-branch-pushed
    closed: true
    result: "#640: `git push` also pushed the `docuvia-knowledge` branch with paths, structure and decisions. `init` did not mention it. Off by default since #646."
---

## Cue

Something leaves the machine: a push, a request, a report.

## Lesson

- Off until the user turns it on. Say what is sent, where to, and how to stop it.
- A setting that an older version wrote as a default is not consent.

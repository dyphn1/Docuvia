---
id: E-0013
signature: broke-the-users-own-file
class: side-effect
title: "Adding our lines to a file of the project changed what the project's own lines do"
sites:
  - "lib/core/src/git/knowledge-git.service.ts"
  - "lib/contracts/src/constants/git-conventions.ts"
scope: in
status: mechanism
mechanism_ref: artifacts/cli/test/integration/windows-findings-1231.integration.test.ts
episodes:
  - episode: 831-failed-check-let-through
    closed: true
    result: "#831: the pre-push lines of Docuvia ended with `exit 0`, so a failed check of the project no longer stopped the push."
  - episode: 832-python-hook-broken
    closed: true
    result: "#832: shell lines were added to a hook written in Python, and every push failed with a syntax error."
  - episode: 828-edits-lost
    closed: true
    result: "Review of the change for #828: refreshing the text in `AGENTS.md` dropped edits when the backup could not be written, and `uninstall` wrote over the first backup. Fixed before the merge."
---

## Cue

You write into a file that the project may already have: a hook, `AGENTS.md`, a settings file.

## Lesson

- **Invariant:** what the project had works as before, with the same result and exit code.
- Test with a file that already has content: one that succeeds, one that fails, one that ends early, and one in another language.
- An empty project shows none of this. All earlier hook tests started with one.
- A backup that failed stops the change, and a backup never replaces an older one.

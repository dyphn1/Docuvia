---
id: PLAT-012
title: A Test Locks a Feature When It Fails With the Feature Broken
status: accepted
date: 2026-12-27
domains: [platform]
supersedes: [PLAT-010]
superseded_by: []
---

# A Test Locks a Feature When It Fails With the Feature Broken

## Context

PLAT-010 scored test quality phase by phase. Ten test files and the program that scored them, 3,400 lines, listed the names of other tests and passed when that text was found in the files. They never ran the product: a feature could break while its score stayed at 100, and renaming a test made them fail although nothing was wrong.

The owner's goals (2026-12-27) are that every feature is locked by tests, and that there are fewer tests and comments, not more.

## Decision

1. **A feature is locked when a test fails after the feature is broken.** For a new or changed feature, break the product code in one place and see a test fail. Put the code back and see it pass. The tests must be green before the break, or the failure proves nothing.
2. **Names, counts and scores are not evidence.** No test checks that another test exists. There are no phases and no scores.
3. **An accepted source wins over the code.** When an ADR, a requirement or an issue says something else than the code does, the code is wrong or the source has to be changed. A test never fixes current behaviour against its source.
4. **A test that repeats another one goes.** Before removing one, show that the remaining tests still fail when that behaviour breaks.
5. **What stays as it is:** the test architecture (which layer is tested how), coverage, and `scripts/test-quality-gate.sh`, which rejects weak assertions and lets the number of tests without stated categories only go down.

## Consequences

- 3,400 lines of tests are gone and no behaviour is less protected: none of them ran product code.
- Renaming or merging tests no longer breaks unrelated files.
- Nothing computes whether a feature is locked. It is shown in the pull request, by naming what was broken and which test failed.
- Rejected: keeping the scores next to the new rule. Two measures for one question, of which one can be satisfied by text, invite work on the text.
- Rejected: running a mutation tool over the whole repository in CI. The suite takes about twenty minutes on Windows as it is.

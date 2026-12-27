# Test Quality

This guideline implements [PLAT-012 — A Test Locks a Feature When It Fails With the Feature Broken](../adr/platform/PLAT-012-a-test-locks-a-feature-when-it-fails.md). It replaces the phases and scores of PLAT-010; the file keeps its name because other documents link to it.

## For every new or changed feature

1. Find the source that says what should happen: an accepted ADR, the architecture, a requirement or an issue. The current code is not a source.
2. Write the smallest test that shows it, at the level where the user would notice: usually the real command in a real repository.
3. Run it. It has to pass.
4. Break the product code in one place, for example return early or invert the condition. A test has to fail, and for that reason.
5. Put the code back. In the pull request, say what you broke and which test failed.

## Worth a test

- the normal case, and what the user gets when it fails;
- wrong, empty and damaged input;
- the same run twice;
- a bug that was fixed, with the input that showed it.

## Not worth a test

- that another test or a text in a test file exists;
- a constant compared with itself, or a value taken from the product code it is meant to check;
- the same behaviour once more with other words.

## When a test disagrees with the code

Do not change the expected value to match. Either the code is wrong, or the source is outdated and has to be changed first.

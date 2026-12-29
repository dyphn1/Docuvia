# Version baseline

`baseline.json` names the version that every later version is compared with. It stays the baseline until a better version takes its place (owner decision, 2026-12-26).

```sh
node scripts/version-baseline/compare.mjs 1.35.0                     # a version on npm
node scripts/version-baseline/compare.mjs artifacts/cli/dist/cli.js  # a local build
node scripts/version-baseline/compare.mjs 1.35.0 --only=hugo,ripgrep # some of the projects
```

It needs Node, Git and npm, and keeps projects and versions in `~/.cache/docuvia-version-baseline` (`--work=<folder>` changes that). All projects take about ten minutes. Run nothing else meanwhile.

| Measured                     | How                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| Time and memory of `init`    | Median of three (five when short), the versions take turns; six public projects at a fixed tag |
| Time and memory of an update | Median of three commits that each change one file                                              |
| Links lost or wrong          | The updated graph against a fresh `init` of the same commit                                    |
| Links gone or new            | The candidate against the baseline, listed in `links-*.txt`; a person decides which is right   |

## Memory on Windows

```sh
pnpm install && pnpm run build
node scripts/version-baseline/memory.mjs rust-analyzer,hugo       # measure this repository alone
node scripts/version-baseline/memory.mjs D:\work\project 1 1.39.2 .  # a project of your own, two versions
```

The script counts the command, the processes that it starts, and what a Git hook leaves running in the background; other programs do not count. It compares versions only within one invocation, so the computer is the one running the script. No machine or user ID is needed. On Windows, the last version fails with WORSE if its median exceeds the first by more than 20% or 30 MB, whichever is larger. The workflow measures both versions on the same runner. The historical windows-memory.json is a reference only.

## Replacing the baseline

A new version becomes the baseline when it has been reviewed and improves more than it worsens (owner decision, 2026-12-26).

1. Someone other than the author has reviewed it.
2. Every line that says `WORSE` is measured again if in doubt, and weighed against what got better. 1.34.7 itself took 1,632 and 1,872 MB in two measurements.
3. Links that are gone were wrong, and a sample of the new ones is right.
4. Put the new version into `baseline.json` with the numbers from the report, and say in the pull request what got better and what got worse.

Numbers from different machines cannot be compared; the script always measures both versions.

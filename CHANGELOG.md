# Changelog

All notable changes to `docuvia` are documented in this file. Versions before 0.1.0 were backfilled from the roadmap's shipped items (see docs/gitbook/analysis/roadmap-and-open-items.md).

## [2.0.2](https://github.com/dyphn1/Docuvia/compare/v2.0.1...v2.0.2) (2026-12-31)

### Bug Fixes

- **cli:** missing help, menu, flags and leftovers found in the test on Windows ([#817](https://github.com/dyphn1/Docuvia/issues/817), [#819](https://github.com/dyphn1/Docuvia/issues/819), [#820](https://github.com/dyphn1/Docuvia/issues/820), [#821](https://github.com/dyphn1/Docuvia/issues/821), [#822](https://github.com/dyphn1/Docuvia/issues/822), [#828](https://github.com/dyphn1/Docuvia/issues/828), [#829](https://github.com/dyphn1/Docuvia/issues/829), [#830](https://github.com/dyphn1/Docuvia/issues/830)) ([8914733](https://github.com/dyphn1/Docuvia/commit/8914733c5137e4f486bb86f6253acdd49834c922))
- **cli:** warnings on the terminal are sentences instead of JSON ([#817](https://github.com/dyphn1/Docuvia/issues/817)) ([02cd4de](https://github.com/dyphn1/Docuvia/commit/02cd4dedf880f86649f686ef554baf8b2146f4b5))
- **graph:** an update never adds a wrong call, and says when calls may be missing ([#815](https://github.com/dyphn1/Docuvia/issues/815)) ([1f6ec86](https://github.com/dyphn1/Docuvia/commit/1f6ec86df055c38b701389d31a72c83233c5884d))
- **graph:** the first graph and an update take a file from the same bytes ([#827](https://github.com/dyphn1/Docuvia/issues/827)) ([5785631](https://github.com/dyphn1/Docuvia/commit/578563112b98c888b2eb42241475cf84268e6b3e))
- **hooks:** the hooks of the project keep working next to Docuvia ([#818](https://github.com/dyphn1/Docuvia/issues/818), [#831](https://github.com/dyphn1/Docuvia/issues/831), [#832](https://github.com/dyphn1/Docuvia/issues/832)) ([9e25744](https://github.com/dyphn1/Docuvia/commit/9e257444a2b2adc66296c2cba652db5ebd81cb22))
- **init:** edits inside the instructions are never lost, and other findings of the review ([69ae5c6](https://github.com/dyphn1/Docuvia/commit/69ae5c683a90d81bb129f1b864429698f854b081))
- **lsp:** an empty answer of a language server is not a check, and an import is not a call ([#823](https://github.com/dyphn1/Docuvia/issues/823), [#826](https://github.com/dyphn1/Docuvia/issues/826)) ([9665e76](https://github.com/dyphn1/Docuvia/commit/9665e763f0008ede2dc9cda6d5c40d4399b0e1e6))
- **lsp:** the language server gets the real name of the folder ([1c0e9d4](https://github.com/dyphn1/Docuvia/commit/1c0e9d48114514e1dada87a43563da806e4b683b))
- **query:** searches answer at once after a large change, and logging never fails a command ([#824](https://github.com/dyphn1/Docuvia/issues/824), [#825](https://github.com/dyphn1/Docuvia/issues/825)) ([8e061a6](https://github.com/dyphn1/Docuvia/commit/8e061a6a2079d688ac4764cfb21ffffe232565c3))

## [2.0.1](https://github.com/dyphn1/Docuvia/compare/v2.0.0...v2.0.1) (2026-12-31)

### Bug Fixes

- **ast:** equal values of data that is frozen already ([dc5d34e](https://github.com/dyphn1/Docuvia/commit/dc5d34e6a71f67205ce79b0a58599a9fbf89e229))
- **doctor:** no advice about language servers in a folder without a graph ([3dfb303](https://github.com/dyphn1/Docuvia/commit/3dfb30314dc1c33f0a5418a65eae9c88287717c7))
- **snapshot:** read a snapshot from one point in time, and other findings of the review ([6b1b139](https://github.com/dyphn1/Docuvia/commit/6b1b139ec900daebe81a52eed1f0b6d549c463f6))
- **snapshot:** size and content of a file come from one open handle ([3f4daf2](https://github.com/dyphn1/Docuvia/commit/3f4daf2d13ac081df8a6e863e36bf07fe224d069))

### Performance Improvements

- **init:** less memory for large TypeScript projects ([#624](https://github.com/dyphn1/Docuvia/issues/624)) ([420f5d9](https://github.com/dyphn1/Docuvia/commit/420f5d9a8d1fa3a06adb49be240ec7ca8a2c22a5))
- **snapshot:** stream large files to Git and free each part after writing it ([#624](https://github.com/dyphn1/Docuvia/issues/624)) ([2ac7fef](https://github.com/dyphn1/Docuvia/commit/2ac7fef71f1fe90eaed29bc2cdb606c2522cf168))

# [2.0.0](https://github.com/dyphn1/Docuvia/compare/v1.44.1...v2.0.0) (2026-12-30)

### Bug Fixes

- findings of the field test of 1.44.1 ([f528c00](https://github.com/dyphn1/Docuvia/commit/f528c004bfa2f38316096d9708f2bc5f2375cccc))
- findings of the second review ([f9d04a5](https://github.com/dyphn1/Docuvia/commit/f9d04a527985a18895e80b6617ccc864d700e26f))
- **graph:** an update proves affected TypeScript calls like a new init ([#702](https://github.com/dyphn1/Docuvia/issues/702), [#705](https://github.com/dyphn1/Docuvia/issues/705)) ([38151b0](https://github.com/dyphn1/Docuvia/commit/38151b0d2d53bac340854b0363502364c62287a6))
- **graph:** Go packages by their own name, all platforms, and Rust trait methods ([4048f5a](https://github.com/dyphn1/Docuvia/commit/4048f5abc48a7176ff00f9c047efa0de195dde89)), closes [#711](https://github.com/dyphn1/Docuvia/issues/711) [#720](https://github.com/dyphn1/Docuvia/issues/720)
- **graph:** Go packages of a folder and self calls in Rust, after the review ([4b0acfe](https://github.com/dyphn1/Docuvia/commit/4b0acfe6f16b87b76c6e0abc3f13be32218a7875))
- **graph:** prove calls after an update only with names of the present graph ([d84c37f](https://github.com/dyphn1/Docuvia/commit/d84c37f552e997ab3ef0cc521a3e11fc3e80f5ad))
- **graph:** Rust aliases keep the crate of their type, and other corrections after the review ([705f26d](https://github.com/dyphn1/Docuvia/commit/705f26d6d08ba8a1ad691285c95c556f8c9126f8))

### Features

- **review:** one rule for the ways a flag can be used ([0294d2f](https://github.com/dyphn1/Docuvia/commit/0294d2ff2652979ca5a655c8a0af07bfdccbc132))
- **review:** workflow permissions, flags that lost a form, and distinct snapshot names ([#610](https://github.com/dyphn1/Docuvia/issues/610), [#607](https://github.com/dyphn1/Docuvia/issues/607), [#748](https://github.com/dyphn1/Docuvia/issues/748)) ([6fc08c2](https://github.com/dyphn1/Docuvia/commit/6fc08c270d57852e6e54b1de43e5a3c98fc89e23))

### BREAKING CHANGES

- **review:** `docuvia publish`, `docuvia call-resolution` and every step that asked an LLM are
  gone. Share decisions with `docuvia sync-knowledge` and record them with
  `docuvia analyze <file> --agent-authored`. Run `docuvia init` again, and once
  `docuvia analyze --force` for an existing graph.

Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01RPz4xRP2NPkXK5CMJphe4J

## [1.44.1](https://github.com/dyphn1/Docuvia/compare/v1.44.0...v1.44.1) (2026-12-30)

### Bug Fixes

- **hook:** corrections after the review ([4e996b5](https://github.com/dyphn1/Docuvia/commit/4e996b552d9660a6a64c35eca4ac267e716140a7))
- **hooks:** corrections after the second review ([55cd10a](https://github.com/dyphn1/Docuvia/commit/55cd10a4482c9a471bd41e466740068458e945c8))
- **hook:** search hook ignores filters and answers for the searched folder ([2dc6766](https://github.com/dyphn1/Docuvia/commit/2dc676699222e2e429e61df2229fc59b8658c6e0))
- **hooks:** update the graph after a pull, and say when a worktree has no hooks ([57f907b](https://github.com/dyphn1/Docuvia/commit/57f907beb9c71d1d067dc74f701dfcee2558ec84))
- **init:** say how to keep committed hooks working on Windows ([13342ce](https://github.com/dyphn1/Docuvia/commit/13342ce239d27c5b6597dc28c7ceba0a1abd2895))

# [1.44.0](https://github.com/dyphn1/Docuvia/compare/v1.43.0...v1.44.0) (2026-12-30)

### Bug Fixes

- **snapshot:** keep a newer graph of the remote, and warn in every query ([bce6bba](https://github.com/dyphn1/Docuvia/commit/bce6bba498741d94d7b6678c9fa79be94757fea6))

### Features

- **snapshot:** warn about a snapshot of a newer version, and never replace it ([07b20c3](https://github.com/dyphn1/Docuvia/commit/07b20c3467b024e44bfada328279a68bf38c84f1)), closes [#799](https://github.com/dyphn1/Docuvia/issues/799)

# [1.43.0](https://github.com/dyphn1/Docuvia/compare/v1.42.1...v1.43.0) (2026-12-29)

### Bug Fixes

- **analyze:** ask for the definition of a method call before it counts as verified ([9119c9a](https://github.com/dyphn1/Docuvia/commit/9119c9a565722357cd324c02c79361ac29348a84))
- **analyze:** see declarations after a one-line Go function, and an interrupted update ([b95b443](https://github.com/dyphn1/Docuvia/commit/b95b443110a5a6344cdcd06f8aad3d03e47a0de4))
- **analyze:** what a language server said ends with what it depends on ([03911b9](https://github.com/dyphn1/Docuvia/commit/03911b9ba4ee738b5e736713a33297f0ce436206))

### Features

- **analyze:** show the calls that a language server confirmed as verified ([0336c1f](https://github.com/dyphn1/Docuvia/commit/0336c1f6be62b59176f8bfd9d689e90470041353)), closes [#763](https://github.com/dyphn1/Docuvia/issues/763) [#731](https://github.com/dyphn1/Docuvia/issues/731)

## [1.42.1](https://github.com/dyphn1/Docuvia/compare/v1.42.0...v1.42.1) (2026-12-29)

### Bug Fixes

- a total is never lower than its largest process ([63118e3](https://github.com/dyphn1/Docuvia/commit/63118e31ed65504285a711f6ea019956134ca93a))
- MCP tools say what they do, exports accept d: and D:, memory is compared on one computer ([d71a75d](https://github.com/dyphn1/Docuvia/commit/d71a75d8e00084f91b85fdf164db7df4b470c75f)), closes [#777](https://github.com/dyphn1/Docuvia/issues/777) [#775](https://github.com/dyphn1/Docuvia/issues/775) [#782](https://github.com/dyphn1/Docuvia/issues/782)
- stop what a failed measurement started ([efcf61b](https://github.com/dyphn1/Docuvia/commit/efcf61b05406c3d60234c3aa27676f74b3212950))

# [1.42.0](https://github.com/dyphn1/Docuvia/compare/v1.41.0...v1.42.0) (2026-12-29)

### Bug Fixes

- **graph:** follow headers that come and go, and keep C++ scopes apart ([1b7ef5e](https://github.com/dyphn1/Docuvia/commit/1b7ef5ed9b93c0ce71f03281f774d312f2d18cc8))

### Features

- **graph:** link C and C++ calls through headers ([d86f13f](https://github.com/dyphn1/Docuvia/commit/d86f13f08e77f5e4d942fe7290d2926c06ec729a)), closes [#614](https://github.com/dyphn1/Docuvia/issues/614) [#766](https://github.com/dyphn1/Docuvia/issues/766)
- **graph:** link C functions with their body in a header ([e145558](https://github.com/dyphn1/Docuvia/commit/e145558972a025b51047b1e2fb4604ff4a48def3))

# [1.41.0](https://github.com/dyphn1/Docuvia/compare/v1.40.4...v1.41.0) (2026-12-29)

### Bug Fixes

- **graph:** only a proven call can be corrected ([5194dce](https://github.com/dyphn1/Docuvia/commit/5194dce86e91d0503ae5bc34aee8f2ea81dbf6ea))

### Features

- **graph:** a status of its own for a call that the language server corrected ([827a49b](https://github.com/dyphn1/Docuvia/commit/827a49b047ce25c3cc4382f6ce93bee4c3455fc6)), closes [#799](https://github.com/dyphn1/Docuvia/issues/799)

## [1.40.4](https://github.com/dyphn1/Docuvia/compare/v1.40.3...v1.40.4) (2026-12-29)

### Bug Fixes

- **review:** keep the summary of a risky change on stdout ([f5a7480](https://github.com/dyphn1/Docuvia/commit/f5a7480de75800232ebbb7b7a37afd047d757f0d))
- **review:** one summary with its reason, and one comment per pull request ([3149181](https://github.com/dyphn1/Docuvia/commit/314918120710823988582f7a1ebde6232a9c7f4b)), closes [#776](https://github.com/dyphn1/Docuvia/issues/776) [#779](https://github.com/dyphn1/Docuvia/issues/779)

## [1.40.3](https://github.com/dyphn1/Docuvia/compare/v1.40.2...v1.40.3) (2026-12-29)

### Bug Fixes

- do not call a decision outdated after a rename or a reformat ([227b211](https://github.com/dyphn1/Docuvia/commit/227b211fccf7f4b50c0ce2d678eeab0314559989))
- judge every decision, keep outdated ones marked, and follow moved files ([fe7b5de](https://github.com/dyphn1/Docuvia/commit/fe7b5deb95376c93ad03e82d550a43dae9e3e257)), closes [#747](https://github.com/dyphn1/Docuvia/issues/747)

## [1.40.2](https://github.com/dyphn1/Docuvia/compare/v1.40.1...v1.40.2) (2026-12-29)

### Bug Fixes

- close the gaps in which recorded decisions got lost or stayed hidden ([8704389](https://github.com/dyphn1/Docuvia/commit/87043892d705884657e5b02f5e5138e6a6652d44)), closes [#788](https://github.com/dyphn1/Docuvia/issues/788) [#789](https://github.com/dyphn1/Docuvia/issues/789) [#792](https://github.com/dyphn1/Docuvia/issues/792) [#793](https://github.com/dyphn1/Docuvia/issues/793) [#794](https://github.com/dyphn1/Docuvia/issues/794)
- show a decision when its branch is gone, and four smaller gaps ([a923a3f](https://github.com/dyphn1/Docuvia/commit/a923a3f661a95a886ed241a14c9e23d5bb16aba9)), closes [#781](https://github.com/dyphn1/Docuvia/issues/781) [#781](https://github.com/dyphn1/Docuvia/issues/781)

## [1.40.1](https://github.com/dyphn1/Docuvia/compare/v1.40.0...v1.40.1) (2026-12-29)

### Bug Fixes

- keep decisions that are recorded in a worktree ([816e18f](https://github.com/dyphn1/Docuvia/commit/816e18fc7c3c00f40d33624d1d144397a8742033)), closes [#790](https://github.com/dyphn1/Docuvia/issues/790) [#773](https://github.com/dyphn1/Docuvia/issues/773)
- load decisions of other worktrees without waiting or leaking ([ed32faf](https://github.com/dyphn1/Docuvia/commit/ed32faf346a425c899a3ef2d1742a41797e48c52))

# [1.40.0](https://github.com/dyphn1/Docuvia/compare/v1.39.11...v1.40.0) (2026-12-29)

### Bug Fixes

- ask for one decision at a time, and say that a file may be renamed ([85e2a0e](https://github.com/dyphn1/Docuvia/commit/85e2a0e29088994db1708c98451c80fa9cc419be))

### Features

- say who wrote an imported decision, and which lost their file ([05055df](https://github.com/dyphn1/Docuvia/commit/05055dffaca3f17432e4bd6f2e6e9001d18b4474)), closes [#780](https://github.com/dyphn1/Docuvia/issues/780) [#767](https://github.com/dyphn1/Docuvia/issues/767) [#771](https://github.com/dyphn1/Docuvia/issues/771)

## [1.39.11](https://github.com/dyphn1/Docuvia/compare/v1.39.10...v1.39.11) (2026-12-29)

### Bug Fixes

- **cli:** say when a push, a removal or an installation failed ([f3b3199](https://github.com/dyphn1/Docuvia/commit/f3b3199c2a0c512d3e5be894732c9e191c14228f)), closes [#762](https://github.com/dyphn1/Docuvia/issues/762) [#768](https://github.com/dyphn1/Docuvia/issues/768) [#769](https://github.com/dyphn1/Docuvia/issues/769) [#772](https://github.com/dyphn1/Docuvia/issues/772) [#774](https://github.com/dyphn1/Docuvia/issues/774) [#765](https://github.com/dyphn1/Docuvia/issues/765) [#785](https://github.com/dyphn1/Docuvia/issues/785)
- **hooks:** find docuvia the same way everywhere, and repair CRLF hooks ([a502053](https://github.com/dyphn1/Docuvia/commit/a5020532eaecba820bc7725201b3ad1ce8dce4a9)), closes [#758](https://github.com/dyphn1/Docuvia/issues/758) [#778](https://github.com/dyphn1/Docuvia/issues/778) [#764](https://github.com/dyphn1/Docuvia/issues/764) [#773](https://github.com/dyphn1/Docuvia/issues/773) [#770](https://github.com/dyphn1/Docuvia/issues/770)
- keep the file hash of init on an update, and name uncommitted files ([07afbba](https://github.com/dyphn1/Docuvia/commit/07afbba43bfca94697b79331afaa7c77726ae52e)), closes [#783](https://github.com/dyphn1/Docuvia/issues/783) [#784](https://github.com/dyphn1/Docuvia/issues/784)
- never hide a deletion below a quote, and keep edited hooks ([93ecd5e](https://github.com/dyphn1/Docuvia/commit/93ecd5ed24db6cfa3ddc37b3330d6bbea8cb6024)), closes [#765](https://github.com/dyphn1/Docuvia/issues/765) [#773](https://github.com/dyphn1/Docuvia/issues/773) [#764](https://github.com/dyphn1/Docuvia/issues/764) [#783](https://github.com/dyphn1/Docuvia/issues/783)
- read hook headers line by line, and test with docuvia on the PATH ([5b70e3c](https://github.com/dyphn1/Docuvia/commit/5b70e3c7fbb48ea7cf144ea72e94852a6b472ccc))
- read SQL text piece by piece, and keep the user's hooks ([1315225](https://github.com/dyphn1/Docuvia/commit/13152256339d0824b7e2581d5e24ae23dc9e0137)), closes [#765](https://github.com/dyphn1/Docuvia/issues/765) [#769](https://github.com/dyphn1/Docuvia/issues/769) [#762](https://github.com/dyphn1/Docuvia/issues/762)

## [1.39.10](https://github.com/dyphn1/Docuvia/compare/v1.39.9...v1.39.10) (2026-12-27)

### Bug Fixes

- choose decisions by their source commit, not by the order of the log ([f3ad2b7](https://github.com/dyphn1/Docuvia/commit/f3ad2b704965b2fd3b8b852e35182a8367658550))
- find saved decisions by the snapshot they were made on ([c711b45](https://github.com/dyphn1/Docuvia/commit/c711b45e28ef256507d7e7a978f7ee18907baf85))
- keep a shallow clone and an older version apart from what is newer ([bd9dfd9](https://github.com/dyphn1/Docuvia/commit/bd9dfd9d9a47c11d7595fa1310237676378d7d45))
- read from the parents which snapshot decisions belong to ([8dd7ca0](https://github.com/dyphn1/Docuvia/commit/8dd7ca0bacce98cce8b898638f90b8d71555f723))
- six small problems with hooks, shared graphs and waiting decisions ([b621012](https://github.com/dyphn1/Docuvia/commit/b6210129ec3036b1cd1c81dac8869a7ff573812c)), closes [#756](https://github.com/dyphn1/Docuvia/issues/756) [#757](https://github.com/dyphn1/Docuvia/issues/757) [#759](https://github.com/dyphn1/Docuvia/issues/759) [#752](https://github.com/dyphn1/Docuvia/issues/752) [#621](https://github.com/dyphn1/Docuvia/issues/621) [#628](https://github.com/dyphn1/Docuvia/issues/628) [#621](https://github.com/dyphn1/Docuvia/issues/621) [#628](https://github.com/dyphn1/Docuvia/issues/628) [#752](https://github.com/dyphn1/Docuvia/issues/752) [#756](https://github.com/dyphn1/Docuvia/issues/756) [#757](https://github.com/dyphn1/Docuvia/issues/757) [#759](https://github.com/dyphn1/Docuvia/issues/759)

## [1.39.9](https://github.com/dyphn1/Docuvia/compare/v1.39.8...v1.39.9) (2026-12-27)

### Performance Improvements

- **git:** a commit needs the memory of one process instead of four ([cd32ec5](https://github.com/dyphn1/Docuvia/commit/cd32ec5fd0657fbcbd0770daa86697d2cfb783d1))
- **graph:** read one edge instead of the project, and index parsed files without a copy ([080a37b](https://github.com/dyphn1/Docuvia/commit/080a37bd24017a797bf3540d71083518d7adece0))
- snapshot and hydrate need about 40% less memory ([66d1db7](https://github.com/dyphn1/Docuvia/commit/66d1db7e0f95efeddbfbeac4acdb52709935b038))

## [1.39.8](https://github.com/dyphn1/Docuvia/compare/v1.39.7...v1.39.8) (2026-12-27)

### Bug Fixes

- **doctor:** do not take another name of this folder for a second worktree ([77bae8d](https://github.com/dyphn1/Docuvia/commit/77bae8dd45c7f773c4fbbe0b4f89518b5c2184b6))

## [1.39.7](https://github.com/dyphn1/Docuvia/compare/v1.39.6...v1.39.7) (2026-12-27)

### Bug Fixes

- **cli:** keep files of the user on uninstall, and repair what the static analysis found ([40add2b](https://github.com/dyphn1/Docuvia/commit/40add2b61d4d4979e5de75793fdc3255641b9e27)), closes [#647](https://github.com/dyphn1/Docuvia/issues/647) [#640](https://github.com/dyphn1/Docuvia/issues/640)

## [1.39.6](https://github.com/dyphn1/Docuvia/compare/v1.39.5...v1.39.6) (2026-12-27)

### Bug Fixes

- **git:** report an aborted import only when Git has ended ([460d2e6](https://github.com/dyphn1/Docuvia/commit/460d2e6c34ae95d7b2b7911b04940e52f65f345d))
- **sync:** keep every decision when clones meet or a disk fails ([6f8926a](https://github.com/dyphn1/Docuvia/commit/6f8926a664277cf56d37440379bb416e0d838c54))

## [1.39.5](https://github.com/dyphn1/Docuvia/compare/v1.39.4...v1.39.5) (2026-12-27)

### Performance Improvements

- **mcp:** stop the server from growing with every query ([63808dd](https://github.com/dyphn1/Docuvia/commit/63808dd9fb781aed34ca6b3d357ddaa887c6ce45))
- **snapshot:** pack the snapshot without holding all of it in memory ([bd3c099](https://github.com/dyphn1/Docuvia/commit/bd3c09927a7056f91121abdc70c2f7eafbe2b6ef))

## [1.39.4](https://github.com/dyphn1/Docuvia/compare/v1.39.3...v1.39.4) (2026-12-27)

### Performance Improvements

- **cli:** load the MCP, prompt and spinner libraries only when needed ([66580a3](https://github.com/dyphn1/Docuvia/commit/66580a30086f747efe7e85225eeb64b2791ebf13))

## [1.39.3](https://github.com/dyphn1/Docuvia/compare/v1.39.2...v1.39.3) (2026-12-27)

### Bug Fixes

- **analyze:** save decisions to the knowledge branch when they are written ([834d7a1](https://github.com/dyphn1/Docuvia/commit/834d7a10af8a4e69dbe44f457ad075a44ec67169)), closes [#730](https://github.com/dyphn1/Docuvia/issues/730)
- **schema:** reattach a damaged decision instead of adding it twice ([5271d57](https://github.com/dyphn1/Docuvia/commit/5271d5727431780a7efb5837875b697ac914b669))

## [1.39.2](https://github.com/dyphn1/Docuvia/compare/v1.39.1...v1.39.2) (2026-12-27)

### Bug Fixes

- **graph:** do not guess a base class that the code says is another one ([5caf68c](https://github.com/dyphn1/Docuvia/commit/5caf68c00fefe9bd5a6fcaeac7b2cbf160282aa5))

## [1.39.1](https://github.com/dyphn1/Docuvia/compare/v1.39.0...v1.39.1) (2026-12-27)

### Bug Fixes

- **graph:** do not take a method or a partial class for a base class ([f8dbd52](https://github.com/dyphn1/Docuvia/commit/f8dbd527ecbd7960592ffe2c78fde92956e5073d))

# [1.39.0](https://github.com/dyphn1/Docuvia/compare/v1.38.5...v1.39.0) (2026-12-27)

### Features

- **impact:** say how sure a call is in the same three words everywhere ([27a1963](https://github.com/dyphn1/Docuvia/commit/27a19633a438767d6890db24ce9d72e65448d9e6))

## [1.38.5](https://github.com/dyphn1/Docuvia/compare/v1.38.4...v1.38.5) (2026-12-27)

### Bug Fixes

- **analyze:** repair what a second check of 1.38.4 found ([6b000df](https://github.com/dyphn1/Docuvia/commit/6b000dff32a3e6dab5e70aa603bb55e25aac1bba))

## [1.38.4](https://github.com/dyphn1/Docuvia/compare/v1.38.3...v1.38.4) (2026-12-27)

### Bug Fixes

- **cli:** leave interactive deletion as IFCE-004 records it ([0f1810d](https://github.com/dyphn1/Docuvia/commit/0f1810dc40b345687155e6f54feebac705a5d0a8))
- **cli:** repair what a check of the feature list found ([f1afd3f](https://github.com/dyphn1/Docuvia/commit/f1afd3f6f75eb5e40c3224d26c68b42fd5afcf17)), closes [#729](https://github.com/dyphn1/Docuvia/issues/729)

## [1.38.3](https://github.com/dyphn1/Docuvia/compare/v1.38.2...v1.38.3) (2026-12-26)

### Bug Fixes

- **init:** keep uncommitted changes out of the shared graph ([37b054f](https://github.com/dyphn1/Docuvia/commit/37b054f8951bff9903e57d335b6710fc50f62868)), closes [#635](https://github.com/dyphn1/Docuvia/issues/635)

## [1.38.2](https://github.com/dyphn1/Docuvia/compare/v1.38.1...v1.38.2) (2026-12-26)

### Bug Fixes

- **graph:** find callers by the names that a change affects ([2b17679](https://github.com/dyphn1/Docuvia/commit/2b176798a4177cc4b41c94e419a98bc9072e15be)), closes [#710](https://github.com/dyphn1/Docuvia/issues/710) [#715](https://github.com/dyphn1/Docuvia/issues/715) [#724](https://github.com/dyphn1/Docuvia/issues/724)
- **graph:** repair what a review of the last changes found ([607dc67](https://github.com/dyphn1/Docuvia/commit/607dc673146fdff0f58d808057583f87f94c50d1)), closes [#705](https://github.com/dyphn1/Docuvia/issues/705)

## [1.38.1](https://github.com/dyphn1/Docuvia/compare/v1.38.0...v1.38.1) (2026-12-26)

### Bug Fixes

- **graph:** keep all calls of a long file ([923bde7](https://github.com/dyphn1/Docuvia/commit/923bde7322a1a8c32a0ee0191ee296a280eadf3c)), closes [#722](https://github.com/dyphn1/Docuvia/issues/722)

# [1.38.0](https://github.com/dyphn1/Docuvia/compare/v1.37.0...v1.38.0) (2026-12-26)

### Features

- **graph:** find Go and Rust methods by the type of the variable ([949486f](https://github.com/dyphn1/Docuvia/commit/949486fa586e15a083cd240f5b6f15f4ec3e1897)), closes [#713](https://github.com/dyphn1/Docuvia/issues/713) [#718](https://github.com/dyphn1/Docuvia/issues/718)

# [1.37.0](https://github.com/dyphn1/Docuvia/compare/v1.36.3...v1.37.0) (2026-12-26)

### Bug Fixes

- **graph:** refuse Go variables and shared Rust roots ([5e9620e](https://github.com/dyphn1/Docuvia/commit/5e9620e815c5062acd2f4b3400fdf3c779660d73))

### Features

- **graph:** find calls in Rust tests, examples and crates with own paths ([7f84248](https://github.com/dyphn1/Docuvia/commit/7f8424864dbbf92d673cefeed71c4c8ba6c54a6b)), closes [#712](https://github.com/dyphn1/Docuvia/issues/712) [#711](https://github.com/dyphn1/Docuvia/issues/711)

## [1.36.3](https://github.com/dyphn1/Docuvia/compare/v1.36.2...v1.36.3) (2026-12-26)

### Bug Fixes

- **graph:** do not guess where an unknown Rust path leads ([f9d9c20](https://github.com/dyphn1/Docuvia/commit/f9d9c2038c7ea88958cd06291b9d4c407f819348))
- **graph:** do not take `<T as Trait>::f()` for a plain function ([83ea8c7](https://github.com/dyphn1/Docuvia/commit/83ea8c7758c4772d04507e9370b0824fd06e8c5d))
- **graph:** do not take an imported Go package for a local symbol ([8509bee](https://github.com/dyphn1/Docuvia/commit/8509beeb12ec2f255da552b70144312eb2100a12)), closes [#708](https://github.com/dyphn1/Docuvia/issues/708)
- **graph:** find callers again after a move or a rename ([32745ea](https://github.com/dyphn1/Docuvia/commit/32745eac2a86c68ac57f2804357639abbcd300e2)), closes [#710](https://github.com/dyphn1/Docuvia/issues/710)
- **graph:** follow pub use to the file that declares a Rust item ([c96739d](https://github.com/dyphn1/Docuvia/commit/c96739d2f2f14b7677161b849545e01e08cbc223)), closes [#703](https://github.com/dyphn1/Docuvia/issues/703)
- **graph:** tell members with the same name apart ([81d616d](https://github.com/dyphn1/Docuvia/commit/81d616d72107fbf44d1c6089c592cd28e5224e65))

## [1.36.2](https://github.com/dyphn1/Docuvia/compare/v1.36.1...v1.36.2) (2026-12-26)

### Bug Fixes

- **snapshot:** do not take over decisions that were judged obsolete ([2a89cd0](https://github.com/dyphn1/Docuvia/commit/2a89cd02245d1546ac9f384aa6ca537c51c2c444))
- **snapshot:** write the carried decisions as new, private files ([f2b8fc9](https://github.com/dyphn1/Docuvia/commit/f2b8fc936501d01d101b10e6b95ede3eeab4bed5))
- **uninstall:** never lose a decision with --keep-decisions ([4de4c85](https://github.com/dyphn1/Docuvia/commit/4de4c859635aaf2202ee852708399741fb1f33c8))

## [1.36.1](https://github.com/dyphn1/Docuvia/compare/v1.36.0...v1.36.1) (2026-12-26)

### Bug Fixes

- **graph:** keep links through index.ts and Rust modules after a commit ([3f11bfc](https://github.com/dyphn1/Docuvia/commit/3f11bfc8f3c92498c633e5bd3d5b6eeddcc0a2b1)), closes [#680](https://github.com/dyphn1/Docuvia/issues/680)

# [1.36.0](https://github.com/dyphn1/Docuvia/compare/v1.35.1...v1.36.0) (2026-12-26)

### Bug Fixes

- **doctor:** report only real faults, with advice that works ([628fa3e](https://github.com/dyphn1/Docuvia/commit/628fa3ef5b33e53d32d84ba21b96f9398a905631)), closes [#689](https://github.com/dyphn1/Docuvia/issues/689)

### Features

- **cli:** explain every command, and stop on wrong arguments ([ef06e7e](https://github.com/dyphn1/Docuvia/commit/ef06e7e118a926598d024c38211e5699ca148356))

## [1.35.1](https://github.com/dyphn1/Docuvia/compare/v1.35.0...v1.35.1) (2026-12-26)

### Bug Fixes

- **mcp:** answer for the project named in DOCUVIA_WORKSPACE_ROOT ([c7ca6f5](https://github.com/dyphn1/Docuvia/commit/c7ca6f51370813c5cd05d769b03b5b63e854a822)), closes [#695](https://github.com/dyphn1/Docuvia/issues/695) [#696](https://github.com/dyphn1/Docuvia/issues/696)

# [1.35.0](https://github.com/dyphn1/Docuvia/compare/v1.34.10...v1.35.0) (2026-12-26)

### Bug Fixes

- **init:** keep the recorded decisions when the graph is built again ([5cabfa0](https://github.com/dyphn1/Docuvia/commit/5cabfa09126fdc2ff7103dc25b9623146ce2c9ee)), closes [#694](https://github.com/dyphn1/Docuvia/issues/694)

### Features

- **uninstall:** remove only the named platforms, and offer to keep the decisions ([c4d937e](https://github.com/dyphn1/Docuvia/commit/c4d937e5347c4d144303d6fc1f8f4d07d9eb0c5e)), closes [#688](https://github.com/dyphn1/Docuvia/issues/688)

## [1.34.10](https://github.com/dyphn1/Docuvia/compare/v1.34.9...v1.34.10) (2026-12-26)

### Bug Fixes

- **cli:** say what init and uninstall really did ([0a6d8dd](https://github.com/dyphn1/Docuvia/commit/0a6d8dd781ff1e2e60295a6fbd55e137b62e840d)), closes [#630](https://github.com/dyphn1/Docuvia/issues/630) [#688](https://github.com/dyphn1/Docuvia/issues/688)
- **review:** fail for a base that git does not know ([e0b3b16](https://github.com/dyphn1/Docuvia/commit/e0b3b16294cdf70344e64703f70fdda8777baf6d)), closes [#687](https://github.com/dyphn1/Docuvia/issues/687)

## [1.34.9](https://github.com/dyphn1/Docuvia/compare/v1.34.8...v1.34.9) (2026-12-26)

### Performance Improvements

- **cli:** keep V8 from optimizing the language parsers ([0ef701b](https://github.com/dyphn1/Docuvia/commit/0ef701bd1f34a70b4bd486220d9c49e6cf025110)), closes [#686](https://github.com/dyphn1/Docuvia/issues/686) [#624](https://github.com/dyphn1/Docuvia/issues/624) [#685](https://github.com/dyphn1/Docuvia/issues/685)

## [1.34.8](https://github.com/dyphn1/Docuvia/compare/v1.34.7...v1.34.8) (2026-12-26)

### Bug Fixes

- **graph:** find the files that Python, C and C++ import ([df46493](https://github.com/dyphn1/Docuvia/commit/df46493e9dd871483a003f53a731c5195d965326)), closes [#678](https://github.com/dyphn1/Docuvia/issues/678)
- **graph:** follow the spelling the file system uses for includes ([fac3c7e](https://github.com/dyphn1/Docuvia/commit/fac3c7e8bc69bf380c296ca555d246fbad0536cc)), closes [#678](https://github.com/dyphn1/Docuvia/issues/678)
- **graph:** read only the names an update needs, and follow review ([21788b6](https://github.com/dyphn1/Docuvia/commit/21788b69f0b34f6f226b0a4d335e575090cb2dab)), closes [#678](https://github.com/dyphn1/Docuvia/issues/678) [#624](https://github.com/dyphn1/Docuvia/issues/624)

## [1.34.7](https://github.com/dyphn1/Docuvia/compare/v1.34.6...v1.34.7) (2026-12-26)

### Bug Fixes

- **init:** notice an interrupted init in a repository without commits ([9c2bb62](https://github.com/dyphn1/Docuvia/commit/9c2bb62f72515c250dbc5c950be233755f064032)), closes [#672](https://github.com/dyphn1/Docuvia/issues/672)
- **init:** stop cleanly and ask once when init runs with memory limits ([2d3ff75](https://github.com/dyphn1/Docuvia/commit/2d3ff756292fb9ace886f65383f98ee4a03a4c0f)), closes [#624](https://github.com/dyphn1/Docuvia/issues/624)

### Performance Improvements

- **init:** run in a process with memory limits ([877e11a](https://github.com/dyphn1/Docuvia/commit/877e11ae008291454b8a4ce12fcb9718482b7b78)), closes [#624](https://github.com/dyphn1/Docuvia/issues/624)

## [1.34.6](https://github.com/dyphn1/Docuvia/compare/v1.34.5...v1.34.6) (2026-12-26)

### Bug Fixes

- **init:** rebuild the graph after an interrupted init ([c5e910e](https://github.com/dyphn1/Docuvia/commit/c5e910e8c5d8dbeb34dde8c2c8209aafa5155bab)), closes [#672](https://github.com/dyphn1/Docuvia/issues/672)

## [1.34.5](https://github.com/dyphn1/Docuvia/compare/v1.34.4...v1.34.5) (2026-12-26)

### Performance Improvements

- **analyze:** use fewer workers and release what is no longer needed ([f694292](https://github.com/dyphn1/Docuvia/commit/f69429232e5a77fd32fb728f2e5f4f0e8bad6001)), closes [#624](https://github.com/dyphn1/Docuvia/issues/624)

## [1.34.4](https://github.com/dyphn1/Docuvia/compare/v1.34.3...v1.34.4) (2026-12-26)

### Performance Improvements

- **graph:** accept output-equivalent changes to certified rule sources ([9abaef1](https://github.com/dyphn1/Docuvia/commit/9abaef17b123474143cf3ecaf2f96c1c13c1241c)), closes [#623](https://github.com/dyphn1/Docuvia/issues/623)
- **graph:** stop hashing whole files again for every call site ([332594e](https://github.com/dyphn1/Docuvia/commit/332594eed9128e714c3318ce0092700f765e1490)), closes [#623](https://github.com/dyphn1/Docuvia/issues/623)
- **graph:** stop scanning the whole project for every file and import ([b04049b](https://github.com/dyphn1/Docuvia/commit/b04049bd589126104b2a87a2d0010f1e399afaf4)), closes [#623](https://github.com/dyphn1/Docuvia/issues/623)

## [1.34.3](https://github.com/dyphn1/Docuvia/compare/v1.34.2...v1.34.3) (2026-12-26)

### Bug Fixes

- **hook:** cover the PowerShell tool, and add the same content once ([3052849](https://github.com/dyphn1/Docuvia/commit/3052849aa1f1f58ab400eb04015f07a8cf60ca89)), closes [#647](https://github.com/dyphn1/Docuvia/issues/647)

## [1.34.2](https://github.com/dyphn1/Docuvia/compare/v1.34.1...v1.34.2) (2026-12-26)

### Bug Fixes

- **doctor:** leave out records and write the whole list of references ([90967cd](https://github.com/dyphn1/Docuvia/commit/90967cd9c2c0b22b75ef11c421adb58f0c704ed9)), closes [#598](https://github.com/dyphn1/Docuvia/issues/598)

## [1.34.1](https://github.com/dyphn1/Docuvia/compare/v1.34.0...v1.34.1) (2026-12-26)

### Bug Fixes

- **analyze:** rebuild when the ingested commit no longer exists ([534509e](https://github.com/dyphn1/Docuvia/commit/534509e0d9ddb5b61ded0e5ad020a7746cd8712e))
- **snapshot:** name the commit a graph was really built from ([f0490c9](https://github.com/dyphn1/Docuvia/commit/f0490c9318d4193eb5b160f738af96cda98da5b7)), closes [#651](https://github.com/dyphn1/Docuvia/issues/651) [#652](https://github.com/dyphn1/Docuvia/issues/652)

# [1.34.0](https://github.com/dyphn1/Docuvia/compare/v1.33.1...v1.34.0) (2026-12-26)

### Bug Fixes

- **doctor:** keep the exported answers safe and in step with the page ([a2dabc7](https://github.com/dyphn1/Docuvia/commit/a2dabc770124a8682ad263df746123998284424c))

### Features

- **doctor:** settle contradictions between documents on one page ([2dd9a8e](https://github.com/dyphn1/Docuvia/commit/2dd9a8ee66858e5ed4197a0b23c20bf2ac2c65f6)), closes [#599](https://github.com/dyphn1/Docuvia/issues/599)

## [1.33.1](https://github.com/dyphn1/Docuvia/compare/v1.33.0...v1.33.1) (2026-12-26)

### Bug Fixes

- **doctor:** accept sentences that say a file was removed ([9187baf](https://github.com/dyphn1/Docuvia/commit/9187baf730ce1080de7e3c6050ed3db25166272e))
- **doctor:** stop false alarms about document references ([d760939](https://github.com/dyphn1/Docuvia/commit/d7609391124000aaf61d5a7f7d8620459ca8903f)), closes [#598](https://github.com/dyphn1/Docuvia/issues/598)

# [1.33.0](https://github.com/dyphn1/Docuvia/compare/v1.32.1...v1.33.0) (2026-12-26)

### Bug Fixes

- **review:** check and read the request through one file handle ([bb230e0](https://github.com/dyphn1/Docuvia/commit/bb230e0c8e7f93fbfb7099120d7c2555d5891c02))
- **review:** read the request safely, and compare whole names ([ae6c58f](https://github.com/dyphn1/Docuvia/commit/ae6c58f3bb414f33fe1600e3d9129c64e0540242))

### Features

- **review:** compare a change with the request it answers ([2677937](https://github.com/dyphn1/Docuvia/commit/26779371310ed7485a91dd165f9aec3536fde76b)), closes [#655](https://github.com/dyphn1/Docuvia/issues/655)
- **review:** show the request comparison on the page too ([e230611](https://github.com/dyphn1/Docuvia/commit/e230611dd586c2d4f19752dc97873867fe38d46a))

## [1.32.1](https://github.com/dyphn1/Docuvia/compare/v1.32.0...v1.32.1) (2026-12-26)

### Bug Fixes

- **hydrate:** do not overwrite a graph that changes during the check ([1d718e7](https://github.com/dyphn1/Docuvia/commit/1d718e79e6b5bbbca1c1b3c6de8d726d6384a6cf)), closes [#651](https://github.com/dyphn1/Docuvia/issues/651)
- **schema:** open the database without waiting for a running analysis ([21616dc](https://github.com/dyphn1/Docuvia/commit/21616dc5fbdff6a660fe4d1f8a83f2330e18a4e3)), closes [#634](https://github.com/dyphn1/Docuvia/issues/634)

# [1.32.0](https://github.com/dyphn1/Docuvia/compare/v1.31.0...v1.32.0) (2026-12-26)

### Bug Fixes

- **doctor:** do not call a missing remote a failure ([9a946e0](https://github.com/dyphn1/Docuvia/commit/9a946e04fac164fdd20e6709c114053666a6eab9)), closes [#649](https://github.com/dyphn1/Docuvia/issues/649)
- **doctor:** report a document reference only when it is certain ([f5d3ac3](https://github.com/dyphn1/Docuvia/commit/f5d3ac36df77c7b1478fed6356caf66c66d5273a))

### Features

- **doctor:** list what documents name but the repository lacks ([8cef495](https://github.com/dyphn1/Docuvia/commit/8cef495388b07798e6fbd2ea8964cd8c4f3e4128)), closes [#590](https://github.com/dyphn1/Docuvia/issues/590) [#598](https://github.com/dyphn1/Docuvia/issues/598)

# [1.31.0](https://github.com/dyphn1/Docuvia/compare/v1.30.2...v1.31.0) (2026-12-26)

### Bug Fixes

- **review:** keep the decisions when the map cannot be drawn ([4c74616](https://github.com/dyphn1/Docuvia/commit/4c74616fe9ea1f3d79196394a9888e1112d7703a))

### Features

- **review:** print the brief as a page with an impact map ([c950af0](https://github.com/dyphn1/Docuvia/commit/c950af0530dbe708031cb789c09310a5af71cf3c)), closes [#597](https://github.com/dyphn1/Docuvia/issues/597) [#264](https://github.com/dyphn1/Docuvia/issues/264)

## [1.30.2](https://github.com/dyphn1/Docuvia/compare/v1.30.1...v1.30.2) (2026-12-26)

### Bug Fixes

- **hydrate:** keep a local graph that is newer than the snapshot ([6a9a4fc](https://github.com/dyphn1/Docuvia/commit/6a9a4fcefe52ef1cd64ca713c15ed77413b080cd)), closes [#650](https://github.com/dyphn1/Docuvia/issues/650)
- **hydrate:** offer a skipped snapshot again after a branch switch ([c54b0cd](https://github.com/dyphn1/Docuvia/commit/c54b0cd90fb0f0d0a1cbd917085c6238fd9d879d))
- **hydrate:** recognise an older snapshot in the old format ([311ef31](https://github.com/dyphn1/Docuvia/commit/311ef311e330fff8f8c74bc22a2d2b18237a0ad3))

## [1.30.1](https://github.com/dyphn1/Docuvia/compare/v1.30.0...v1.30.1) (2026-12-25)

### Bug Fixes

- **doctor:** do not call unused optional steps a failure, and leave no empty hooks behind ([a2b9dd7](https://github.com/dyphn1/Docuvia/commit/a2b9dd7a826b72ca941898227e265b1a607deda6)), closes [#641](https://github.com/dyphn1/Docuvia/issues/641) [#642](https://github.com/dyphn1/Docuvia/issues/642) [#641](https://github.com/dyphn1/Docuvia/issues/641) [#642](https://github.com/dyphn1/Docuvia/issues/642)
- **doctor:** treat an unreadable log as unknown, and report hook blocks that stay ([5b65038](https://github.com/dyphn1/Docuvia/commit/5b6503824a6d7d060c845916b68c873017206a20)), closes [#641](https://github.com/dyphn1/Docuvia/issues/641) [#642](https://github.com/dyphn1/Docuvia/issues/642)
- **git:** do not write a hook file on the strength of an earlier check ([7d74478](https://github.com/dyphn1/Docuvia/commit/7d74478cc74f5ec2f5baae898952a6749acaa1ea)), closes [#642](https://github.com/dyphn1/Docuvia/issues/642)
- **hooks:** ignore an empty tool call in the search hook ([12668a7](https://github.com/dyphn1/Docuvia/commit/12668a7399367f74691fedeca2f20f881b492857)), closes [#644](https://github.com/dyphn1/Docuvia/issues/644)
- **hooks:** send graph context to claude code, and share the graph only when asked ([b870f36](https://github.com/dyphn1/Docuvia/commit/b870f362bd1fa06cffa32827fb04ead8b518866c)), closes [#644](https://github.com/dyphn1/Docuvia/issues/644) [#644](https://github.com/dyphn1/Docuvia/issues/644) [#640](https://github.com/dyphn1/Docuvia/issues/640) [#640](https://github.com/dyphn1/Docuvia/issues/640) [#644](https://github.com/dyphn1/Docuvia/issues/644)

# [1.30.0](https://github.com/dyphn1/Docuvia/compare/v1.29.1...v1.30.0) (2026-12-25)

### Bug Fixes

- **review:** keep a package apart from its workspace, and name local crate changes ([c6119c5](https://github.com/dyphn1/Docuvia/commit/c6119c52d3ed6f5b4597fe1559fbaa20ac6742bd)), closes [#639](https://github.com/dyphn1/Docuvia/issues/639)
- **review:** name every manifest change that no rule judges ([1f8ad1b](https://github.com/dyphn1/Docuvia/commit/1f8ad1b7583481837a11f1df688f9392508b3851)), closes [#639](https://github.com/dyphn1/Docuvia/issues/639)
- **review:** say what a new or removed manifest brings, and name downgrades ([32fad00](https://github.com/dyphn1/Docuvia/commit/32fad008b043f29e156b39d80ca22a230ab7cbbe)), closes [#639](https://github.com/dyphn1/Docuvia/issues/639)
- **review:** say where a cargo dependency applies ([4e2e6e2](https://github.com/dyphn1/Docuvia/commit/4e2e6e216376c4e1773f12cc92716a99f0a0f437)), closes [#639](https://github.com/dyphn1/Docuvia/issues/639)

### Features

- **review:** list go and rust version and dependency decisions, and say what was not checked ([3b91cb1](https://github.com/dyphn1/Docuvia/commit/3b91cb1901b06448537b4df7b70c77cb4f496114)), closes [#639](https://github.com/dyphn1/Docuvia/issues/639)

## [1.29.1](https://github.com/dyphn1/Docuvia/compare/v1.29.0...v1.29.1) (2026-12-25)

### Bug Fixes

- **impact:** judge staleness from the graph that gave the answer ([20fd663](https://github.com/dyphn1/Docuvia/commit/20fd663e843d4663bb8feed4d903276966a2ecc0))
- **impact:** stop giving misleading answers after a rename, on a stale graph and in review ([a557266](https://github.com/dyphn1/Docuvia/commit/a557266f0f1715c6d6527176a436148bcdea878f)), closes [#637](https://github.com/dyphn1/Docuvia/issues/637)
- **impact:** tell an undefined name from a member, and follow renames in review ([118f63f](https://github.com/dyphn1/Docuvia/commit/118f63f6f7f34f5c1f2faa7acb4a7aad13be45b0))

# [1.29.0](https://github.com/dyphn1/Docuvia/compare/v1.28.0...v1.29.0) (2026-12-25)

### Bug Fixes

- **impact:** never use an incomplete copy of the graph, nor publish one ([07115e6](https://github.com/dyphn1/Docuvia/commit/07115e6b3d9a82f2c9b658cba830db3a6ce2b439))

### Features

- **impact:** answer from the files on disk, submodule commits included ([bb149b9](https://github.com/dyphn1/Docuvia/commit/bb149b9b7964e3d2114fb68847ee63696f61fb61))

# [1.28.0](https://github.com/dyphn1/Docuvia/compare/v1.27.0...v1.28.0) (2026-12-25)

### Bug Fixes

- **graph:** confirm a go or rust caller only when one file fits ([178d942](https://github.com/dyphn1/Docuvia/commit/178d9428cd3aa27e5bab8c987e267ffd0d72e613)), closes [#631](https://github.com/dyphn1/Docuvia/issues/631)

### Features

- **graph:** confirm go and rust callers through packages and modules ([58bcf54](https://github.com/dyphn1/Docuvia/commit/58bcf54983327a7e9a4c37a49b33eba9cd83b813)), closes [#631](https://github.com/dyphn1/Docuvia/issues/631)

# [1.27.0](https://github.com/dyphn1/Docuvia/compare/v1.26.2...v1.27.0) (2026-12-25)

### Bug Fixes

- **ast:** record rust calls made through a path ([b87c2cd](https://github.com/dyphn1/Docuvia/commit/b87c2cdfc3d1a5ebb5dc7479e863134665b3a31b)), closes [#625](https://github.com/dyphn1/Docuvia/issues/625)
- **git:** follow submodules by commit and never pass off unread changes as safe ([78d0e15](https://github.com/dyphn1/Docuvia/commit/78d0e15bbc762eab53ee404983c299d7b7764095))

### Features

- **git:** read a superproject and its submodules as one tree ([a7ea93a](https://github.com/dyphn1/Docuvia/commit/a7ea93ad501921dbfc3736d0b73ce4db521ecf45)), closes [#626](https://github.com/dyphn1/Docuvia/issues/626)

### Performance Improvements

- **schema:** look up a file's nodes and call resolutions by index ([2280ee0](https://github.com/dyphn1/Docuvia/commit/2280ee0ca58835f0fc72b639405cdb9268531838)), closes [#623](https://github.com/dyphn1/Docuvia/issues/623)

## [1.26.2](https://github.com/dyphn1/Docuvia/compare/v1.26.1...v1.26.2) (2026-12-25)

### Bug Fixes

- **analyze:** do not report docuvia's own files as uncommitted changes ([85e3175](https://github.com/dyphn1/Docuvia/commit/85e3175325aa3cd92f23a3fa1d4cf9312fe601e1)), closes [#618](https://github.com/dyphn1/Docuvia/issues/618)
- **graph:** keep decisions linked when their file is parsed again ([0b8ecee](https://github.com/dyphn1/Docuvia/commit/0b8ecee19141b85cf7ef30c4980362aa185f753b)), closes [#620](https://github.com/dyphn1/Docuvia/issues/620) [#618](https://github.com/dyphn1/Docuvia/issues/618)
- **graph:** link the live copy of a decision and cover late writes ([a4f28f4](https://github.com/dyphn1/Docuvia/commit/a4f28f4075b6ba4f3baf53a65ef249fbaf13a559))

## [1.26.1](https://github.com/dyphn1/Docuvia/compare/v1.26.0...v1.26.1) (2026-12-25)

### Bug Fixes

- **git:** ingest files whose names are not ASCII ([39565a0](https://github.com/dyphn1/Docuvia/commit/39565a04e77083db831f1063c7cb1756df13108d)), closes [#616](https://github.com/dyphn1/Docuvia/issues/616)

# [1.26.0](https://github.com/dyphn1/Docuvia/compare/v1.25.0...v1.26.0) (2026-12-25)

### Features

- **impact:** report uncommitted changes that the graph does not include ([7fd0478](https://github.com/dyphn1/Docuvia/commit/7fd0478500230ee62d963a1c402e142a21ad9090)), closes [#523](https://github.com/dyphn1/Docuvia/issues/523)

# [1.25.0](https://github.com/dyphn1/Docuvia/compare/v1.24.1...v1.25.0) (2026-12-25)

### Bug Fixes

- **review:** trim a wide impact map instead of collapsing it ([591c412](https://github.com/dyphn1/Docuvia/commit/591c41217b03a7cac729d6c70e439d4609e84a4f))

### Features

- **l3:** a function that keeps its name and parameters keeps its decision ([058e493](https://github.com/dyphn1/Docuvia/commit/058e493962604897935a5acafba33d4f6a79925c))

## [1.24.1](https://github.com/dyphn1/Docuvia/compare/v1.24.0...v1.24.1) (2026-12-25)

### Bug Fixes

- **graph:** do not guess which module a require() name means ([ba64840](https://github.com/dyphn1/Docuvia/commit/ba64840141f8a591caf7e109cc8a7409b8ce1e24))
- **graph:** see modules loaded with require() ([e42653a](https://github.com/dyphn1/Docuvia/commit/e42653ae7c2ee502fd7e2ba50e11e5563b959102))
- **l3:** judge decisions by content instead of git blame ([d97930e](https://github.com/dyphn1/Docuvia/commit/d97930e9c7aa32b2962c1d5ce2405e17c761e715))
- **review:** say what the brief does not look for ([4ac83cc](https://github.com/dyphn1/Docuvia/commit/4ac83cc134693fae8d192ebbeb6642e3486a780c))

# [1.24.0](https://github.com/dyphn1/Docuvia/compare/v1.23.0...v1.24.0) (2026-12-25)

### Bug Fixes

- **review:** close the gaps an independent review found ([ff08b32](https://github.com/dyphn1/Docuvia/commit/ff08b3237b727f9890e054379257db80e63a30b1))

### Features

- **impact:** name every reason a result is a lower bound ([ee52a2c](https://github.com/dyphn1/Docuvia/commit/ee52a2c639c9d63e526e4fb38054a732c8db5f04))
- **review:** group a large impact map by folder ([8bcf288](https://github.com/dyphn1/Docuvia/commit/8bcf2886315cc4bb782da64e0048c56d26dc2e3d))
- **review:** lead with what the reviewer has to decide ([29d143f](https://github.com/dyphn1/Docuvia/commit/29d143f5675385449310ec95152c05c645834fb7)), closes [#593](https://github.com/dyphn1/Docuvia/issues/593)

# [1.23.0](https://github.com/dyphn1/Docuvia/compare/v1.22.3...v1.23.0) (2026-12-25)

### Features

- **impact:** keep guessed dependents out of the risk level ([bb774cd](https://github.com/dyphn1/Docuvia/commit/bb774cdae4296d5238e7a726dfa2812b9ac003b6))

## [1.22.3](https://github.com/dyphn1/Docuvia/compare/v1.22.2...v1.22.3) (2026-12-25)

### Bug Fixes

- **cli:** resolve contradictory agent guidance and stale docs ([aa7f188](https://github.com/dyphn1/Docuvia/commit/aa7f1886fe93f471e69719dc70b683e7e699ae4f))

## [1.22.2](https://github.com/dyphn1/Docuvia/compare/v1.22.1...v1.22.2) (2026-12-25)

### Bug Fixes

- **cli:** make the direct decision write the default in all agent guidance ([3ac9e57](https://github.com/dyphn1/Docuvia/commit/3ac9e5735a6ed0270aab5441da982ebd199cba41)), closes [#273](https://github.com/dyphn1/Docuvia/issues/273)

## [1.22.1](https://github.com/dyphn1/Docuvia/compare/v1.22.0...v1.22.1) (2026-10-07)

### Bug Fixes

- **system1-eval:** require a contained entry point for interpreter scorers ([#563](https://github.com/dyphn1/Docuvia/issues/563)) ([d187399](https://github.com/dyphn1/Docuvia/commit/d1873997d11cd93ec16819825959a05950a16d22))
- **system1-eval:** validate external scorer command and fully tear down the child ([#563](https://github.com/dyphn1/Docuvia/issues/563), [#564](https://github.com/dyphn1/Docuvia/issues/564)) ([37dcfab](https://github.com/dyphn1/Docuvia/commit/37dcfab74eb11aff8cbd86cb1c512deebac10586))

# [1.22.0](https://github.com/dyphn1/Docuvia/compare/v1.21.0...v1.22.0) (2026-10-07)

### Bug Fixes

- **call-resolution:** separate v2 lexical links from file ownership ([#580](https://github.com/dyphn1/Docuvia/issues/580) review) ([9b15cb5](https://github.com/dyphn1/Docuvia/commit/9b15cb5b1e9bfd757ca3ae942939392a34801066))

### Features

- **call-resolution:** selectable exact-caller calls projection policy ([#559](https://github.com/dyphn1/Docuvia/issues/559)) ([8598250](https://github.com/dyphn1/Docuvia/commit/8598250f940e4920a771d05b572b156db4481021))
- **call-resolution:** wire the active caller policy through the product path ([#580](https://github.com/dyphn1/Docuvia/issues/580) review) ([f448666](https://github.com/dyphn1/Docuvia/commit/f4486667417aaa9539ed86ac0cd2fccdb1c570d9))

# [1.21.0](https://github.com/dyphn1/Docuvia/compare/v1.20.1...v1.21.0) (2026-10-07)

### Bug Fixes

- **call-resolution:** report why the packaged Q1 certification could not be read ([71a5983](https://github.com/dyphn1/Docuvia/commit/71a5983eb7d552dd50fb0c7594f67d0020c9f1c1))

### Features

- **call-resolution:** activate Q1 certification on the current implementation ([#559](https://github.com/dyphn1/Docuvia/issues/559)) ([17cba0c](https://github.com/dyphn1/Docuvia/commit/17cba0c1fce7d43c8b823234c682a37230b26e02)), closes [#578](https://github.com/dyphn1/Docuvia/issues/578)
- **call-resolution:** wire pinned Q1 certification into Tier B scheduling ([#559](https://github.com/dyphn1/Docuvia/issues/559)) ([d69108b](https://github.com/dyphn1/Docuvia/commit/d69108bc87310ecd456cd227fce93f1f97b8abfa))

## [1.20.1](https://github.com/dyphn1/Docuvia/compare/v1.20.0...v1.20.1) (2026-10-07)

### Bug Fixes

- **call-resolution:** keep candidate-only exports out of strict proof inventory ([#578](https://github.com/dyphn1/Docuvia/issues/578)) ([fc1ed2f](https://github.com/dyphn1/Docuvia/commit/fc1ed2f8ed45e38d3e7e860c9acbd2a76994f442)), closes [#570](https://github.com/dyphn1/Docuvia/issues/570) [pre-#570](https://github.com/pre-/issues/570)

# [1.20.0](https://github.com/dyphn1/Docuvia/compare/v1.19.2...v1.20.0) (2026-10-07)

### Bug Fixes

- **cli:** read quarantine evidence through one file handle ([086a3de](https://github.com/dyphn1/Docuvia/commit/086a3de0c4d397f82fb7639991d051bc5def1fc9))

### Features

- **call-resolution:** fail-closed quarantine clear and recertification path ([#559](https://github.com/dyphn1/Docuvia/issues/559)) ([6612fe1](https://github.com/dyphn1/Docuvia/commit/6612fe1927938f105cc89fefef8e9ff6277724f9))

## [1.19.2](https://github.com/dyphn1/Docuvia/compare/v1.19.1...v1.19.2) (2026-10-07)

### Bug Fixes

- **call-resolution:** bring in [#573](https://github.com/dyphn1/Docuvia/issues/573) projection fixes for recertification ([ffbd597](https://github.com/dyphn1/Docuvia/commit/ffbd59732bf423c292ac5ea91e55df059f2af7b6))

## [1.19.1](https://github.com/dyphn1/Docuvia/compare/v1.19.0...v1.19.1) (2026-10-07)

### Bug Fixes

- **call-resolution:** bind persisted proofs to their exact declaration node ([#571](https://github.com/dyphn1/Docuvia/issues/571), [#574](https://github.com/dyphn1/Docuvia/issues/574)) ([0faf355](https://github.com/dyphn1/Docuvia/commit/0faf355a89f0751e4eb909330130ad513b3dd956))
- **call-resolution:** persist proven proposals with ambiguous graph node mapping ([#571](https://github.com/dyphn1/Docuvia/issues/571)) ([23e5c75](https://github.com/dyphn1/Docuvia/commit/23e5c75b3943cbe8d10eb6dad78ddff0bb9690d2))

# [1.19.0](https://github.com/dyphn1/Docuvia/compare/v1.18.0...v1.19.0) (2026-10-07)

### Bug Fixes

- **call-resolution:** bind proofs to parser source hashes ([cb867ca](https://github.com/dyphn1/Docuvia/commit/cb867ca7a8667e72b17e2f89e1d901107f8544f4)), closes [#568](https://github.com/dyphn1/Docuvia/issues/568)

### Features

- **call-resolution:** raise Tier A candidate-list recall and add corpus license guard ([#567](https://github.com/dyphn1/Docuvia/issues/567)) ([8c330ee](https://github.com/dyphn1/Docuvia/commit/8c330ee851e352de154f91838a738353bdc589fd))

# [1.18.0](https://github.com/dyphn1/Docuvia/compare/v1.17.2...v1.18.0) (2026-10-06)

### Bug Fixes

- allow calibrated likely with incomplete inventory ([3db88ae](https://github.com/dyphn1/Docuvia/commit/3db88ae9c3415150646b246ac365c578ef408c8f))
- **ast:** expose declared facts on worker response ([cb40ddf](https://github.com/dyphn1/Docuvia/commit/cb40ddf6332bcb9cd7e47f563007ae58287b61e7))
- **ast:** fingerprint development worker inputs ([64cd974](https://github.com/dyphn1/Docuvia/commit/64cd9748045f9744774fac27382e2bcc06ea66ad))
- **ast:** index call shape bindings safely ([0743f33](https://github.com/dyphn1/Docuvia/commit/0743f3387511efd40b2251c165f9a741202c3274))
- **ast:** keep returned factory arrows anonymous ([beed802](https://github.com/dyphn1/Docuvia/commit/beed80203be6671a4fe58b1d8242499d1311ee5f))
- **ci:** exclude node_modules from test quality scan ([117ca50](https://github.com/dyphn1/Docuvia/commit/117ca50667329f27cd80a561f39e704f11759a9b))
- **discovery:** preflight regular file sizes ([6dac6a1](https://github.com/dyphn1/Docuvia/commit/6dac6a1f82f1f54e55d4f2c5c85e8f531284ba33))
- **graph:** retire call resolutions with source files ([91f3a20](https://github.com/dyphn1/Docuvia/commit/91f3a204498c5a25efadb0187beeddc7815f1c4a))
- **semantic-corpus:** scope evaluation aliases by snapshot ([926cf54](https://github.com/dyphn1/Docuvia/commit/926cf54671e6252626ca050f02a4e587a72d0bbb))
- **semantic-corpus:** skip non-hash oversized sources ([fde5717](https://github.com/dyphn1/Docuvia/commit/fde5717c29f99418e77d58492b46163dced35d9e))
- **semantic-corpus:** use UTF-16 call-site positions ([e2a9032](https://github.com/dyphn1/Docuvia/commit/e2a9032648f225749154dd5c973e3ef1996376e8))
- **semantic:** abstain on unbound call targets ([c499e6c](https://github.com/dyphn1/Docuvia/commit/c499e6c5e6002c29cd4af21a9a573f1d29b7ef96))
- **semantic:** clarify calibration reliability bin boundaries ([c729b93](https://github.com/dyphn1/Docuvia/commit/c729b9394a56e45937ac74455d1d0ea5cea2ea95))
- **semantic:** compare PartialSemantic root files by canonical identity ([d05386d](https://github.com/dyphn1/Docuvia/commit/d05386d1347c90f856a31d8ce58e5216aa343cfa))

### Features

- add deterministic Tier B callsite canary scheduling ([70df115](https://github.com/dyphn1/Docuvia/commit/70df11514a879d3301778eab874d68533233c760))
- **analyze:** invalidate dependent proofs before serving changed sources ([aae08e2](https://github.com/dyphn1/Docuvia/commit/aae08e2bddeda38f5c1734e9bb7ece522c0a1538))
- **ast:** add binding-scoped call shape facts ([00145e1](https://github.com/dyphn1/Docuvia/commit/00145e1eeb4a677443db28fd0a800226ce0357c2))
- **ast:** add deterministic declared type facts ([1e1da7b](https://github.com/dyphn1/Docuvia/commit/1e1da7b32619aaa1e24ec75b81029b117436653f))
- **ast:** parse TSX with its own grammar ([97807ab](https://github.com/dyphn1/Docuvia/commit/97807ab115e16ee2a6aa7580b1b29334ad739a13))
- **core:** add call hypothesis service ([3d0a59b](https://github.com/dyphn1/Docuvia/commit/3d0a59b4b6a4dc303097c29115959ccce1ddd7db))
- **eval:** add ScopeResolver replay helpers ([98f08a5](https://github.com/dyphn1/Docuvia/commit/98f08a57002b5f98550ea80a2825e9e870bc4b56))
- **eval:** map deterministic queries to exact call sites ([1c24d4d](https://github.com/dyphn1/Docuvia/commit/1c24d4df075008dbc1f575493d772ff1d972d764)), closes [#559](https://github.com/dyphn1/Docuvia/issues/559)
- **eval:** measure TypeScript PartialSemantic calls ([ec26887](https://github.com/dyphn1/Docuvia/commit/ec26887653387dd3b44f7b72cb92978b2461e483))
- **graph:** add portable call-site identities ([bc6dafd](https://github.com/dyphn1/Docuvia/commit/bc6dafd402cec0da5d7f06975d93000c57dee9b7))
- **graph:** invalidate resolutions by dependency hash ([d2df5df](https://github.com/dyphn1/Docuvia/commit/d2df5df3595fc4795b1a7985407991c59861c585))
- **graph:** persist per-call-site resolutions ([aaa3abd](https://github.com/dyphn1/Docuvia/commit/aaa3abdd9941bfafeb93159c0967cb6548329197))
- **graph:** schedule Tier B by resolution class and apply verified targets ([cdd8356](https://github.com/dyphn1/Docuvia/commit/cdd835604a5e9e955f5196fcbedf599253a7803f))
- persist strict per-site this-member proofs ([8fb523e](https://github.com/dyphn1/Docuvia/commit/8fb523ec9f25b96b7b5dbfedf3cc9d017c227870))
- prioritize Tier B by call resolution ([dff2f2e](https://github.com/dyphn1/Docuvia/commit/dff2f2ede005de612ac17d901315a67e71273237))
- project call-site resolutions into graph links ([c5b03a6](https://github.com/dyphn1/Docuvia/commit/c5b03a69922d8fb1488cae3c4bd2048774c09c2d))
- quarantine contradicted call resolution rules ([283f4b3](https://github.com/dyphn1/Docuvia/commit/283f4b3245fe635128a605bd0b11ecb0bf65b51f))
- **query:** label call certainty in query, impact and MCP output ([ae26b88](https://github.com/dyphn1/Docuvia/commit/ae26b88efa9ccc46a6812b69961da567cb4fd2dc))
- require pinned call resolution certification ([f2ff4ea](https://github.com/dyphn1/Docuvia/commit/f2ff4eadaa4988a36504541568051ca5ddba7ef5))
- **schema:** invalidate call-site proofs by dependency fingerprint ([7badd44](https://github.com/dyphn1/Docuvia/commit/7badd44297a83c1cd296c51446750a624dda9452))
- **semantic-corpus:** add pre-label collection and certification evaluator ([a22b399](https://github.com/dyphn1/Docuvia/commit/a22b399a2c15f763dc770a4c2f0a11844cc0fd9c))
- **semantic-corpus:** replay PartialSemantic results ([c9e59a6](https://github.com/dyphn1/Docuvia/commit/c9e59a641f1745fff8a335a0eac6812c8aa65c48))
- **semantic-corpus:** run Phase 0 resolution evaluation ([9637aef](https://github.com/dyphn1/Docuvia/commit/9637aef16bea398bbf0e1cede96b0b3d55bc72de))
- **semantic:** add combined default import candidates ([f57fa76](https://github.com/dyphn1/Docuvia/commit/f57fa762f5686b45056845091ecfee5324125889))
- **semantic:** add group-cross-fitted rank calibration evidence ([4e629db](https://github.com/dyphn1/Docuvia/commit/4e629db93525a0232bd1374a4b2111f02ef46022))
- **semantic:** add phase 2 calibration harness ([be1213c](https://github.com/dyphn1/Docuvia/commit/be1213c01661011e8684ca4cb8f3e133dae67706))
- **semantic:** add snapshot-bound strict this proof ([ee74703](https://github.com/dyphn1/Docuvia/commit/ee7470379e1ce4f239e16293534b0d15096ef558))
- **semantic:** capture candidate stage evidence in train replay ([f7eb343](https://github.com/dyphn1/Docuvia/commit/f7eb3434923bc7cdefd1788db9f284991320d01f))
- **semantic:** enrich candidates for direct import aliases ([3fdaf44](https://github.com/dyphn1/Docuvia/commit/3fdaf44aefa4bf6c5b9065369d5049d23f2e0148))
- **semantic:** measure P2-A candidate recall ([7e3646e](https://github.com/dyphn1/Docuvia/commit/7e3646eb5ac897630eadf03d29f3f42ef0166336))
- **semantic:** prove calls through re-export chains (Q2) ([3640cfe](https://github.com/dyphn1/Docuvia/commit/3640cfe36f5fae3152274675d73fec883472789d)), closes [namespace/type-only/default-throu#star](https://github.com/namespace/type-only/default-throu/issues/star)
- **semantic:** prove direct named-import calls (Q1) ([fa2f5bf](https://github.com/dyphn1/Docuvia/commit/fa2f5bfcdb35310954b4882c68b6cf7bf43c8817))
- **semantic:** prove explicit receiver-type member calls (Q3) ([f391a0f](https://github.com/dyphn1/Docuvia/commit/f391a0fd46f92fd0dd1c16f38c2d8ed40ef83224))
- **semantic:** resolve configured named import aliases ([ce54a1f](https://github.com/dyphn1/Docuvia/commit/ce54a1fa18852a9293e0edf0d30b6e5bfd1d0772))
- **snapshot:** export and hydrate per-call-site resolution certainty ([619be11](https://github.com/dyphn1/Docuvia/commit/619be11ad6a428c12122b07c11f7ff4be2a7a7ff))

## [1.17.2](https://github.com/dyphn1/Docuvia/compare/v1.17.1...v1.17.2) (2026-10-06)

### Bug Fixes

- **impact:** canonicalize Phase 4 report case-id collections ([#550](https://github.com/dyphn1/Docuvia/issues/550)) ([ff6c40b](https://github.com/dyphn1/Docuvia/commit/ff6c40baf1d186c5feb2a88cda2feb498dac377b))
- **impact:** count dropped errors independently of missing cases ([#551](https://github.com/dyphn1/Docuvia/issues/551)) ([39174f0](https://github.com/dyphn1/Docuvia/commit/39174f06096f53bafaf651c71208f5bd6096b27e))

## [1.17.1](https://github.com/dyphn1/Docuvia/compare/v1.17.0...v1.17.1) (2026-10-06)

### Bug Fixes

- **impact:** ignore diagnostic data in markdown label scan ([83e075c](https://github.com/dyphn1/Docuvia/commit/83e075c7a9ed4429f16bbe6e3925e0ee30376251))
- **impact:** normalize compact forbidden metric keys ([25b36e6](https://github.com/dyphn1/Docuvia/commit/25b36e6571ae51f323b635cda9a458dde72d5452))
- **impact:** normalize forbidden Markdown metric labels ([975f4ab](https://github.com/dyphn1/Docuvia/commit/975f4ab40feb8dc7531c4283d875013dd113641e))
- **impact:** parse normalized Markdown labels without diagnostic data ([6f9b2ab](https://github.com/dyphn1/Docuvia/commit/6f9b2ab4a76bdb69fc40aa9f226187b9c4e43dcb))
- **impact:** scope markdown forbidden terms to metric labels ([#549](https://github.com/dyphn1/Docuvia/issues/549)) ([f55e31d](https://github.com/dyphn1/Docuvia/commit/f55e31d3d82782089c08872813a1537b87337fb9))
- **impact:** scope report-format term checks to metric keys ([#549](https://github.com/dyphn1/Docuvia/issues/549)) ([86dc629](https://github.com/dyphn1/Docuvia/commit/86dc6291bbf735547620999b125b4059ac807d17))

# [1.17.0](https://github.com/dyphn1/Docuvia/compare/v1.16.0...v1.17.0) (2026-10-02)

### Bug Fixes

- **analyze:** carry staged decisions for not-yet-ingested files to the next flush ([3f6c665](https://github.com/dyphn1/Docuvia/commit/3f6c665cf1926862f7bef6f885fc6b161756b6c6)), closes [#557](https://github.com/dyphn1/Docuvia/issues/557)
- **analyze:** stage agent-authored decisions that cannot attach instead of dropping them ([6381b10](https://github.com/dyphn1/Docuvia/commit/6381b109ff0b2a55cf43eb6c4cdb964b37e3bdb9)), closes [#557](https://github.com/dyphn1/Docuvia/issues/557)
- **ci:** ratchet pre-push test categories against the replaced remote tip ([f15ba16](https://github.com/dyphn1/Docuvia/commit/f15ba168a7574d35d9468f2c196222b4acb58cb8)), closes [#558](https://github.com/dyphn1/Docuvia/issues/558)
- **semantic:** resolve System-1 candidate evidence by exact Tier A node_key ([#554](https://github.com/dyphn1/Docuvia/issues/554)) ([853a846](https://github.com/dyphn1/Docuvia/commit/853a846747ae0429612de1559a8f8fc0b32d6737))

### Features

- **eval:** add B-5 commit-is-exact router feasibility gate ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([e868771](https://github.com/dyphn1/Docuvia/commit/e868771fe0c2c3995fb0f85684a54df71189b32e))
- **eval:** add CUA-S1 System-1 scorer adapter with nested LOFO training ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([6de0df4](https://github.com/dyphn1/Docuvia/commit/6de0df42723eaf0f86581033e3160f68c8c952d5))
- **eval:** add deterministic System-1 query routing analysis ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([b2ceeec](https://github.com/dyphn1/Docuvia/commit/b2ceeecc664dfc795ed359907abda003f8b2d995))
- **eval:** add eval:semantic:system1-eval runner ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([d754591](https://github.com/dyphn1/Docuvia/commit/d754591d60d345cf7ca3b582306ea067b7ea7690))
- **eval:** add eval:semantic:system1-export for corpus v1 ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([4487a83](https://github.com/dyphn1/Docuvia/commit/4487a83b8ddfd187b306fe3fc15d4c20fe24eadb))
- **eval:** add Laya frozen-encoder System-1 scorer with nested LOFO ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([d13f94e](https://github.com/dyphn1/Docuvia/commit/d13f94e5f930e5bdb273e4d87d7ab010a4d7c1ff))
- **eval:** add P5 System-1 resource-envelope harness ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([a571669](https://github.com/dyphn1/Docuvia/commit/a5716699c67bdd490aced4cff3ebc51742023ad0))
- **eval:** count System-1 eval by duplicate group and pin corpus manifest ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([e171a24](https://github.com/dyphn1/Docuvia/commit/e171a24edf50e649c98bdc232b59af4cc6b09019))
- **eval:** run System-1 eval and CUA-S1 on dataset v2 ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([02db845](https://github.com/dyphn1/Docuvia/commit/02db84530e532ed1aacad0fdc645cf769981d23c))
- **eval:** train CUA-S1 v2 with independent-event targets and a routing head ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([16c2825](https://github.com/dyphn1/Docuvia/commit/16c28256ce6b48b1c16b6cf0d73b48304c024261))
- **semantic:** add label-free System-1 option-selection encoding ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([964779e](https://github.com/dyphn1/Docuvia/commit/964779ed8a55094111fb543f161bfbab4b231cbe))
- **semantic:** add offline System-1 evaluation core ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([b72d661](https://github.com/dyphn1/Docuvia/commit/b72d6616e4d3fbb9a7efb629630dc0aa70a8dced))
- **semantic:** certify System-1 thresholds with leave-one-family-out ([#553](https://github.com/dyphn1/Docuvia/issues/553)) ([058ef55](https://github.com/dyphn1/Docuvia/commit/058ef55d8d4b2ae351940c2ed2b7a731f6a68164))

# [1.16.0](https://github.com/dyphn1/Docuvia/compare/v1.15.7...v1.16.0) (2026-09-30)

### Bug Fixes

- **snapshot:** never re-export unavailable call sites as a complete set ([#516](https://github.com/dyphn1/Docuvia/issues/516)) ([9f6efd1](https://github.com/dyphn1/Docuvia/commit/9f6efd104aa51538c845e3638f6d8fb2d212ec74))

### Features

- **snapshot:** carry dynamic-dependency evidence and call sites through hydrate ([#516](https://github.com/dyphn1/Docuvia/issues/516)) ([a1934d0](https://github.com/dyphn1/Docuvia/commit/a1934d02a5d5f7938962c9eae50a0b061e82189a)), closes [#393](https://github.com/dyphn1/Docuvia/issues/393) [#217](https://github.com/dyphn1/Docuvia/issues/217) [#508](https://github.com/dyphn1/Docuvia/issues/508)

## [1.15.7](https://github.com/dyphn1/Docuvia/compare/v1.15.6...v1.15.7) (2026-09-30)

### Bug Fixes

- **discovery:** never ingest Docuvia-generated hook scripts ([#524](https://github.com/dyphn1/Docuvia/issues/524)) ([b25944d](https://github.com/dyphn1/Docuvia/commit/b25944da52eef57142bd1bc7d3404cb1e9414c39)), closes [#508](https://github.com/dyphn1/Docuvia/issues/508)

## [1.15.6](https://github.com/dyphn1/Docuvia/compare/v1.15.5...v1.15.6) (2026-09-30)

### Bug Fixes

- **analyze:** make the full-ingestion fallback converge to the current tree ([#521](https://github.com/dyphn1/Docuvia/issues/521)) ([e15212e](https://github.com/dyphn1/Docuvia/commit/e15212e4df60962bc4e7786637a0e713a60cf13f)), closes [#508](https://github.com/dyphn1/Docuvia/issues/508)
- **analyze:** retire current paths that fail parsing during ingestion ([#521](https://github.com/dyphn1/Docuvia/issues/521)) ([52daaec](https://github.com/dyphn1/Docuvia/commit/52daaecbeaf2e5b87d84929ee2127ae80d0465ba))

## [1.15.5](https://github.com/dyphn1/Docuvia/compare/v1.15.4...v1.15.5) (2026-09-30)

### Bug Fixes

- **analyze:** apply only current-batch Tier B edges after a re-queue ([#522](https://github.com/dyphn1/Docuvia/issues/522)) ([2a4a320](https://github.com/dyphn1/Docuvia/commit/2a4a3202e1af086da90cab8a1d0c4f1b915826a8))
- **analyze:** retire a delta path that grows past the size limit ([#522](https://github.com/dyphn1/Docuvia/issues/522)) ([85cebba](https://github.com/dyphn1/Docuvia/commit/85cebba95ef0de8e1c5b4c307278aa51af423137)), closes [#508](https://github.com/dyphn1/Docuvia/issues/508) [#393](https://github.com/dyphn1/Docuvia/issues/393)

## [1.15.4](https://github.com/dyphn1/Docuvia/compare/v1.15.3...v1.15.4) (2026-09-30)

### Bug Fixes

- **analyze:** validate Tier C contract-symbol queue entries before use ([#529](https://github.com/dyphn1/Docuvia/issues/529)) ([dc065fd](https://github.com/dyphn1/Docuvia/commit/dc065fd638fd126d7aa4ddb63bccb222943395d4))
- **analyze:** validate Tier C file paths with Git tree semantics ([#529](https://github.com/dyphn1/Docuvia/issues/529)) ([9bec03b](https://github.com/dyphn1/Docuvia/commit/9bec03bd285fa82ea8c5ee27fde717214950fb46))

## [1.15.3](https://github.com/dyphn1/Docuvia/compare/v1.15.2...v1.15.3) (2026-09-30)

### Bug Fixes

- **analyze:** bound and delimit Tier C contract-symbol source ([#538](https://github.com/dyphn1/Docuvia/issues/538)) ([4209498](https://github.com/dyphn1/Docuvia/commit/4209498a6e77ae3a433cb2ddf282df630e13b4e1)), closes [#111](https://github.com/dyphn1/Docuvia/issues/111)

## [1.15.2](https://github.com/dyphn1/Docuvia/compare/v1.15.1...v1.15.2) (2026-09-29)

### Bug Fixes

- **review:** require --head to be the checked-out HEAD and reject empty --head ([#536](https://github.com/dyphn1/Docuvia/issues/536)) ([79d2e6d](https://github.com/dyphn1/Docuvia/commit/79d2e6d092370eaec55922af80fe9330fc1009be))
- **review:** use merge-base..HEAD range for CI knowledge graph reviews ([#536](https://github.com/dyphn1/Docuvia/issues/536)) ([b454e3f](https://github.com/dyphn1/Docuvia/commit/b454e3f56163d5b028bef8a115907268d4ba13ea))

## [1.15.1](https://github.com/dyphn1/Docuvia/compare/v1.15.0...v1.15.1) (2026-09-29)

### Bug Fixes

- **core:** deterministic Tier B readiness for TypeScript ([#534](https://github.com/dyphn1/Docuvia/issues/534)) ([86719ca](https://github.com/dyphn1/Docuvia/commit/86719caa076d9a064229f58d878bbf74edf73024))
- **core:** keep PRJ-007 readiness unchanged; syntax server off is sufficient ([#534](https://github.com/dyphn1/Docuvia/issues/534)) ([f9f2ee0](https://github.com/dyphn1/Docuvia/commit/f9f2ee061473b1f313636cb5bd71f94fee9deb9e))

# [1.15.0](https://github.com/dyphn1/Docuvia/compare/v1.14.5...v1.15.0) (2026-09-29)

### Bug Fixes

- **eval:** portable LSP spawn, category coverage and pre-push baseline ([#506](https://github.com/dyphn1/Docuvia/issues/506), [#533](https://github.com/dyphn1/Docuvia/issues/533)) ([cf0f4a2](https://github.com/dyphn1/Docuvia/commit/cf0f4a26f7aea1c39dd6a7bac0a6ab8ffef4a23f))

### Features

- **eval:** real corpus collector, replay and paired baseline ([#506](https://github.com/dyphn1/Docuvia/issues/506)) ([25aebab](https://github.com/dyphn1/Docuvia/commit/25aebab9176e2100e653d10c2da78b22946602f7))
- **semantic:** pure policy for [#506](https://github.com/dyphn1/Docuvia/issues/506) corpus collection ([d2540d1](https://github.com/dyphn1/Docuvia/commit/d2540d1f8db9f65dcd2fdfaf888332f68f2e6920))

## [1.14.5](https://github.com/dyphn1/Docuvia/compare/v1.14.4...v1.14.5) (2026-09-29)

### Bug Fixes

- **ui-core:** retire call-resolution stats for deleted and re-parsed files ([#508](https://github.com/dyphn1/Docuvia/issues/508)) ([370e3a5](https://github.com/dyphn1/Docuvia/commit/370e3a591e0414f3fae310dffa1b97795bd98a38))

## [1.14.4](https://github.com/dyphn1/Docuvia/compare/v1.14.3...v1.14.4) (2026-09-29)

### Bug Fixes

- **core,schema:** re-attach external incoming edges by node_key on re-parse ([#508](https://github.com/dyphn1/Docuvia/issues/508) D9) ([7f27061](https://github.com/dyphn1/Docuvia/commit/7f27061732cda68ddb8a670a5929ffc7478c0724))
- **ui-core,schema,core:** retire per-path state for deleted and renamed files ([#508](https://github.com/dyphn1/Docuvia/issues/508) D6, D11) ([f853477](https://github.com/dyphn1/Docuvia/commit/f853477aff0b27886c7a8da558d7c08a219e8e8c)), closes [#393](https://github.com/dyphn1/Docuvia/issues/393) [#522](https://github.com/dyphn1/Docuvia/issues/522) [#521](https://github.com/dyphn1/Docuvia/issues/521)
- **ui-core:** report graph freshness in impact and treat a stale graph as lower-bound ([#508](https://github.com/dyphn1/Docuvia/issues/508) D8) ([8242cf9](https://github.com/dyphn1/Docuvia/commit/8242cf9b6ec892ff7b65719c6a9c9bea3266090e))

## [1.14.3](https://github.com/dyphn1/Docuvia/compare/v1.14.2...v1.14.3) (2026-09-28)

### Bug Fixes

- **core:** keep dynamic evidence unavailable after an incomplete scan ([#508](https://github.com/dyphn1/Docuvia/issues/508)) ([3fca348](https://github.com/dyphn1/Docuvia/commit/3fca348fe032d1a4b48751d475ae02155642bafb)), closes [#520](https://github.com/dyphn1/Docuvia/issues/520)
- **core:** match NodeNext runtime extensions in dynamic import patterns ([#508](https://github.com/dyphn1/Docuvia/issues/508) D3) ([ff36843](https://github.com/dyphn1/Docuvia/commit/ff368438eee412498d9611e47dfbd03290a02ae4))
- **core:** re-resolve retained dynamic evidence against the current file universe ([#508](https://github.com/dyphn1/Docuvia/issues/508) D2) ([e9578a0](https://github.com/dyphn1/Docuvia/commit/e9578a0ef9f3df82de56dacc972eef9bfa5be932))
- **core:** report unreadable dynamic evidence as unavailable, never as none ([#508](https://github.com/dyphn1/Docuvia/issues/508) D1, D5) ([0c8f500](https://github.com/dyphn1/Docuvia/commit/0c8f50070f95dad0b32caf3c7dfc92abb764c531)), closes [#393](https://github.com/dyphn1/Docuvia/issues/393)
- **ui-core:** do not count a symbol's own file as a dependent in the epistemic verdict ([#508](https://github.com/dyphn1/Docuvia/issues/508) D7) ([53beaa4](https://github.com/dyphn1/Docuvia/commit/53beaa4def6a50a37d23a6d296326259eeb2af7a))

## [1.14.2](https://github.com/dyphn1/Docuvia/compare/v1.14.1...v1.14.2) (2026-09-28)

### Bug Fixes

- **ci:** configure OpenCodeReview's preset openrouter provider ([4feabd9](https://github.com/dyphn1/Docuvia/commit/4feabd9e1c3f070da7cfdaba4057c993edc92d68))

## [1.14.1](https://github.com/dyphn1/Docuvia/compare/v1.14.0...v1.14.1) (2026-09-28)

### Bug Fixes

- **core:** retry transient LSP ContentModified/ServerCancelled responses ([#518](https://github.com/dyphn1/Docuvia/issues/518)) ([b904993](https://github.com/dyphn1/Docuvia/commit/b904993a3013254d09dc5ea0ef22dc7f53050d0e))

# [1.14.0](https://github.com/dyphn1/Docuvia/compare/v1.13.2...v1.14.0) (2026-09-27)

### Bug Fixes

- **git-local:** inject host environment snapshot ([986a7d2](https://github.com/dyphn1/Docuvia/commit/986a7d256b7236962eeec3bd51b1b64dbf44cf26))
- **git-local:** pass injected env to fast-import and validate snapshot ([c44cd61](https://github.com/dyphn1/Docuvia/commit/c44cd61a740fa4b7edd5d06729c5b7122867c110)), closes [#458](https://github.com/dyphn1/Docuvia/issues/458)
- **git-local:** resolve host environment through composition ([7f01430](https://github.com/dyphn1/Docuvia/commit/7f0143085b08453e01d9465e7879335ce042e2ff))

### Features

- **cli:** compose host environment provider ([7733ab6](https://github.com/dyphn1/Docuvia/commit/7733ab6485d72fcc0b26389f175b2440763cc258))
- **contracts:** define host environment snapshot ([548d8a2](https://github.com/dyphn1/Docuvia/commit/548d8a2c737a39d3510181492ebaaba2c22b990d))
- **contracts:** export host environment snapshot ([bf8cdb4](https://github.com/dyphn1/Docuvia/commit/bf8cdb4d30252e9f9790d3cdf2968f034c6f8a62))
- **contracts:** register host environment token ([1bdec80](https://github.com/dyphn1/Docuvia/commit/1bdec8026a70a4d82d68d8048b17549b5138394a))

## [1.13.2](https://github.com/dyphn1/Docuvia/compare/v1.13.1...v1.13.2) (2026-09-26)

### Bug Fixes

- **schema:** take SQLite write lock at BEGIN for write transactions ([c225d2d](https://github.com/dyphn1/Docuvia/commit/c225d2dfa143eff688d994267d4205e0a10685e9)), closes [#480](https://github.com/dyphn1/Docuvia/issues/480)

## [1.13.1](https://github.com/dyphn1/Docuvia/compare/v1.13.0...v1.13.1) (2026-09-26)

### Bug Fixes

- **contracts:** export snapshot metadata types ([363b3da](https://github.com/dyphn1/Docuvia/commit/363b3da382d4555d9502064d59f657cafd9d92ef))
- **core:** load hydrated graph under restored project ([d3bf89b](https://github.com/dyphn1/Docuvia/commit/d3bf89b02acd968884b976feb41c26a191cf7b5d))
- **core:** render graph freshness metadata ([cd2a454](https://github.com/dyphn1/Docuvia/commit/cd2a454c8e6e3cccd5d2d0bda200b226dad15e78))
- **core:** render snapshot restore metadata ([189423d](https://github.com/dyphn1/Docuvia/commit/189423d4fa6f0af8e333d1ca635fbf7873b8e0b8))
- **core:** restore exact Tier-B processed timestamp ([b71ebb1](https://github.com/dyphn1/Docuvia/commit/b71ebb12951f207a08639b14b9d36ce4b11faa08))
- **core:** restore graph freshness meta on hydrate ([2d87a2b](https://github.com/dyphn1/Docuvia/commit/2d87a2bfda3ce05c988206c7cd42e2f654df9cf7))
- **core:** restore project and Tier-B metadata on hydrate ([a31e590](https://github.com/dyphn1/Docuvia/commit/a31e590277489863e1f8bde3407b5ccba07c79b1))
- **core:** retain ingested sha when parsing snapshot metadata ([47fa808](https://github.com/dyphn1/Docuvia/commit/47fa80859e331d8fce33924fb7f6f02524f0f9f8))
- **core:** validate hydrated snapshot metadata ([cad1e2e](https://github.com/dyphn1/Docuvia/commit/cad1e2e2b376405f8a8807ff8ff30fe7e15152c0))
- **hydrate:** harden restore metadata contract ([39b4eb7](https://github.com/dyphn1/Docuvia/commit/39b4eb7de909468caa46be4e7deed66d60f7aa24))
- **schema:** export hydrate restore metadata ([c49572b](https://github.com/dyphn1/Docuvia/commit/c49572b23bdf39db7e2454c90677bd142b802633))
- **schema:** preserve Tier-B processed timestamp on restore ([c76b1c4](https://github.com/dyphn1/Docuvia/commit/c76b1c403dd88ade98eaef2a2a2de6322fec3a0b))
- **snapshot:** verify metadata on matching knowledge commit ([76f997c](https://github.com/dyphn1/Docuvia/commit/76f997c46aa9cc54fc5569a265efa6c8ac7982cc))
- **ui-core:** include project metadata in snapshots ([cddc84e](https://github.com/dyphn1/Docuvia/commit/cddc84e73f62666e4646d7ee904a98e7a244745d))
- **ui-core:** migrate legacy snapshots before skip ([323a291](https://github.com/dyphn1/Docuvia/commit/323a29134f72f109ccf7238b9da4b58460caabf8))
- **ui-core:** snapshot graph freshness meta ([df113ea](https://github.com/dyphn1/Docuvia/commit/df113ea7c03847651884c6798523548ff930f0d4))

# [1.13.0](https://github.com/dyphn1/Docuvia/compare/v1.12.3...v1.13.0) (2026-09-23)

### Bug Fixes

- **eval:** bound corpus reads on one file descriptor ([a478024](https://github.com/dyphn1/Docuvia/commit/a4780245a6d1cce52ea49ada2d45a1a103947e2e))
- **semantic:** adapt foundation provider to phase 0 contract ([e60909f](https://github.com/dyphn1/Docuvia/commit/e60909f343cdd72e74707e20b23a75c067e76d15))
- **semantic:** gate recall on sealed test split ([7418ea2](https://github.com/dyphn1/Docuvia/commit/7418ea2bd82b3e2c22d7de1d3f48a7c8443eae8c))
- **semantic:** reject unstable data shapes before validation ([3c68af4](https://github.com/dyphn1/Docuvia/commit/3c68af4a010d6f0261be4e0e275f329656776de7))

### Features

- **eval:** add offline semantic corpus audit command ([f22d4d4](https://github.com/dyphn1/Docuvia/commit/f22d4d4aa467304c96f00da8d4dbb624f8eda878))
- **semantic:** add trusted corpus observation labels ([07bff04](https://github.com/dyphn1/Docuvia/commit/07bff04e8db7495db12772e9f20b7544847d7487))
- **semantic:** audit corpus isolation and candidate recall ([c442077](https://github.com/dyphn1/Docuvia/commit/c442077d95778293742ce2a89a41660f3b397d31))
- **semantic:** enforce call controls and verify provider conformance ([ec627f2](https://github.com/dyphn1/Docuvia/commit/ec627f29d98654b0df717770edca10181465fcc2))
- **semantic:** validate bounded requests and complete scoring outcomes ([383eca2](https://github.com/dyphn1/Docuvia/commit/383eca2e31242515f7d98d0522a11e3b07f421f2))

## [1.12.3](https://github.com/dyphn1/Docuvia/compare/v1.12.2...v1.12.3) (2026-09-23)

### Bug Fixes

- **test:** keep isolated CLI build inside package tree ([2404071](https://github.com/dyphn1/Docuvia/commit/240407133ac7f2c8e445330be78a778dbadd9a5e))

## [1.12.2](https://github.com/dyphn1/Docuvia/compare/v1.12.1...v1.12.2) (2026-09-23)

### Bug Fixes

- **release:** format generated artifacts before release commit ([d8c75fc](https://github.com/dyphn1/Docuvia/commit/d8c75fc26fee68bfba440c5a9ca7219f8aab982f))
- **release:** format generated artifacts before release commit ([185232b](https://github.com/dyphn1/Docuvia/commit/185232bc24602d5887aa350d8f57bc23e3cf8ea1))

## [1.12.1](https://github.com/dyphn1/Docuvia/compare/v1.12.0...v1.12.1) (2026-09-23)

### Bug Fixes

- **core:** release LSP startup listeners and failed child state ([d53517e](https://github.com/dyphn1/Docuvia/commit/d53517eef8ac33c45e47663405667f76f6bd03e9))
- **ui-core:** contain staged targets at API boundary ([1bdbe14](https://github.com/dyphn1/Docuvia/commit/1bdbe14629546ef02baf3ac395421561f33488e2))
- **ui-core:** enforce staging-store path containment ([1d1e949](https://github.com/dyphn1/Docuvia/commit/1d1e9491f3fd068f5427f17b54d97b767fbd7ca5))
- **ui-core:** resolve staged targets from workspace root ([351763b](https://github.com/dyphn1/Docuvia/commit/351763b41415d6208da3cce3caf578bbc095c646))
- **ui-core:** validate canonical workspace paths ([21de536](https://github.com/dyphn1/Docuvia/commit/21de5365fbcad3ed14616d64277f17181dad4d10))

# [1.12.0](https://github.com/dyphn1/Docuvia/compare/v1.11.5...v1.12.0) (2026-09-23)

### Bug Fixes

- **tier-b:** classify only exact tsserver project exclusions ([502a31c](https://github.com/dyphn1/Docuvia/commit/502a31c409c1be5b466d2889db1027d3355240b2))
- **tier-b:** count terminal not-applicable skips as progress ([83c1688](https://github.com/dyphn1/Docuvia/commit/83c1688602c9f9c445c7293511ad1c8f54433202))

### Features

- **cli:** describe Tier B not-applicable skips ([0efca2f](https://github.com/dyphn1/Docuvia/commit/0efca2f0855ce29fe1cb31001e7a18ccd41c3634))
- **cli:** print Tier B not-applicable count ([9ad8486](https://github.com/dyphn1/Docuvia/commit/9ad8486a0234c7b248fcd700f8b159b66ff91b82))
- **tier-b:** expose not-applicable skip count ([1289b59](https://github.com/dyphn1/Docuvia/commit/1289b59176a9d9224edda29118e70a417f3846c6))
- **tier-b:** model not-applicable file outcomes ([1537369](https://github.com/dyphn1/Docuvia/commit/15373694e1b6f486fa6c0b98a580f0d10ae991a3))
- **tier-b:** propagate not-applicable LSP outcomes ([9901265](https://github.com/dyphn1/Docuvia/commit/9901265e64834004ac4c2ab44b152f4d8028eaf5))
- **tier-b:** report not-applicable file outcomes ([c4d3188](https://github.com/dyphn1/Docuvia/commit/c4d3188feaf6f7e7e838c1352be91c07a29acc8b))
- **tier-b:** terminally skip not-applicable project files ([beb5d43](https://github.com/dyphn1/Docuvia/commit/beb5d43b75aaf64b3bb9c630f738a9e85b8d9d37))

## [1.11.5](https://github.com/dyphn1/Docuvia/compare/v1.11.4...v1.11.5) (2026-09-22)

### Bug Fixes

- **release:** use publish-safe CLI bin path ([c60210f](https://github.com/dyphn1/Docuvia/commit/c60210f9c945d0126ef8632227cdcb0bfcba82b4))

## [1.11.4](https://github.com/dyphn1/Docuvia/compare/v1.11.3...v1.11.4) (2026-09-22)

### Bug Fixes

- **cli:** fix portable tarball builds ([657a308](https://github.com/dyphn1/Docuvia/commit/657a308a322cb3084abcb04cd333a61287961d90))
- **release:** fix npm tarball installation ([c8e0848](https://github.com/dyphn1/Docuvia/commit/c8e084817e88acd483af8bb295cf441b7caab5bf)), closes [#488](https://github.com/dyphn1/Docuvia/issues/488)
- **release:** keep bundled workspace packages out of tarball dependencies ([777664f](https://github.com/dyphn1/Docuvia/commit/777664f979797209bae06e99da16ebcaeb3fdb4a))

## [1.11.3](https://github.com/dyphn1/Docuvia/compare/v1.11.2...v1.11.3) (2026-09-22)

### Bug Fixes

- **ui-core:** repair formatted source newlines ([451150f](https://github.com/dyphn1/Docuvia/commit/451150fd745d2a32ae72a757bad4f10e27f4980e))
- **ui-core:** stop init temp cleanup lifecycle ([4f8665e](https://github.com/dyphn1/Docuvia/commit/4f8665e6bcb98980b87103203091e1f3a24aa50c))
- **ui-core:** stop init temp cleanup lifecycle ([7378773](https://github.com/dyphn1/Docuvia/commit/737877355293d261fe9e6418fafafb4ef7a00976))

## [1.11.2](https://github.com/dyphn1/Docuvia/compare/v1.11.1...v1.11.2) (2026-09-22)

### Bug Fixes

- **ci:** avoid unresolved HEAD parent refspec ([e58ce8b](https://github.com/dyphn1/Docuvia/commit/e58ce8b5df07d771044410504991dbc11e45d0e9))
- **ci:** fail clearly when ref resolver is missing ([4d3440c](https://github.com/dyphn1/Docuvia/commit/4d3440c66a526ae07f9738ea214abfd2ca0d2a71))
- **ci:** harden zero baseline resolution ([1798df2](https://github.com/dyphn1/Docuvia/commit/1798df283cd6073fa7c12149c2fe44b3a356ba19))
- **ci:** make category event refs explicit ([482e855](https://github.com/dyphn1/Docuvia/commit/482e85510de11fd617267f76259c589727c8d2b5))
- **ci:** pass event SHAs to category ratchet ([961c19c](https://github.com/dyphn1/Docuvia/commit/961c19c494a6dbffcdc293279686d0b33f68ef5c))
- **ci:** resolve category ratchet refs safely ([5d7fc43](https://github.com/dyphn1/Docuvia/commit/5d7fc437d495b0e5b5d5542407935b8887bdeebb))

## [1.11.1](https://github.com/dyphn1/Docuvia/compare/v1.11.0...v1.11.1) (2026-09-22)

### Bug Fixes

- **ast-core:** avoid config file TOCTOU race ([ef0da97](https://github.com/dyphn1/Docuvia/commit/ef0da970aa2fc0b22e56b8fa29c337a52836b880))
- **ast-core:** harden languages config loading ([#441](https://github.com/dyphn1/Docuvia/issues/441)) ([1f3456b](https://github.com/dyphn1/Docuvia/commit/1f3456beb702aae78d835e4864b4e4202ab6c672))
- **ast-core:** preserve lazy Node imports for browser compatibility ([6ea45ce](https://github.com/dyphn1/Docuvia/commit/6ea45ce4d8f890e0a345bbf8b43a92ccfcad728d))
- **core:** contain Tier B project paths to workspace ([#387](https://github.com/dyphn1/Docuvia/issues/387) [#426](https://github.com/dyphn1/Docuvia/issues/426)) ([611fe2a](https://github.com/dyphn1/Docuvia/commit/611fe2abae2c31a435c651f047ebefe995a43070))
- **core:** reject symlink dependency escapes ([b9384d0](https://github.com/dyphn1/Docuvia/commit/b9384d06109a4cf3bd0b67a3c9c1ab415b8977f0))

# [1.11.0](https://github.com/dyphn1/Docuvia/compare/v1.10.0...v1.11.0) (2026-09-21)

### Bug Fixes

- **ci:** enforce hooks and harden analyze integration tests ([f30e637](https://github.com/dyphn1/Docuvia/commit/f30e6374dfe0692df51a6e178ab8eec0df76b3b1))
- **core:** identify rejected Windows shell character ([c909142](https://github.com/dyphn1/Docuvia/commit/c9091420025b72b6f14cb6d2d950919e2801a403))
- **core:** reject unsafe Windows shell tokens ([feaf101](https://github.com/dyphn1/Docuvia/commit/feaf101f85f7396ed743b3c3c27adde261fb5c9c))
- **core:** return process environment snapshot ([2e9029c](https://github.com/dyphn1/Docuvia/commit/2e9029ce94eb1af2ec3faee03990d411b0731cf2))
- **core:** use shared Windows platform constant ([8d47f8a](https://github.com/dyphn1/Docuvia/commit/8d47f8a6830d7235689428523ee9473aab676920))
- **release:** bypass Husky hooks in CI ([ae9fa38](https://github.com/dyphn1/Docuvia/commit/ae9fa382687b0b6148f44e1a63064cfc6c14b917)), closes [#486](https://github.com/dyphn1/Docuvia/issues/486)
- **ui-core:** keep resolveDbPath internal ([d233834](https://github.com/dyphn1/Docuvia/commit/d233834ac667400bc8959ebf32ceb8699cc86ead))

### Features

- **cli:** bootstrap semantic decision provider ([5d56842](https://github.com/dyphn1/Docuvia/commit/5d568420d2f1707e6938909ffef87c67be3628dd))
- **contracts:** add semantic decision provider contract ([2ff9c02](https://github.com/dyphn1/Docuvia/commit/2ff9c02ee3fccd2c628a01b896674c6182a89cc4))
- **contracts:** export semantic decision contract ([aebdc44](https://github.com/dyphn1/Docuvia/commit/aebdc44a086eb6451b6c9fc93609a32020510c32))
- **contracts:** register semantic decision factory token ([da7406b](https://github.com/dyphn1/Docuvia/commit/da7406bfc7cb44accd9d55c4d6443c84a9713d40))
- **semantic-decision:** add honest-degradation provider shell ([5c5da5c](https://github.com/dyphn1/Docuvia/commit/5c5da5c87308cfc44f0c7e70e4e9a397afb15542))
- **semantic-decision:** add isolated feature provider package ([1c85e21](https://github.com/dyphn1/Docuvia/commit/1c85e210be27dcaebeecc00aa9a49cd6f4e03733))
- **semantic-decision:** configure feature provider build ([7dc4807](https://github.com/dyphn1/Docuvia/commit/7dc4807f89ecc1afab90086fff72850c7f9cae6f))
- **semantic-decision:** expose registration entrypoint only ([81f8982](https://github.com/dyphn1/Docuvia/commit/81f8982205ddbeb852f9ddc287acc7b99af06b91))
- **semantic-decision:** register provider behind virtual contract ([298e23a](https://github.com/dyphn1/Docuvia/commit/298e23a3595e0938d6196b823dc07de59691c0f6))

# [1.11.0](https://github.com/dyphn1/Docuvia/compare/v1.10.0...v1.11.0) (2026-09-21)

### Bug Fixes

- **ci:** enforce hooks and harden analyze integration tests ([f30e637](https://github.com/dyphn1/Docuvia/commit/f30e6374dfe0692df51a6e178ab8eec0df76b3b1))
- **core:** identify rejected Windows shell character ([c909142](https://github.com/dyphn1/Docuvia/commit/c9091420025b72b6f14cb6d2d950919e2801a403))
- **core:** reject unsafe Windows shell tokens ([feaf101](https://github.com/dyphn1/Docuvia/commit/feaf101f85f7396ed743b3c3c27adde261fb5c9c))
- **core:** return process environment snapshot ([2e9029c](https://github.com/dyphn1/Docuvia/commit/2e9029ce94eb1af2ec3faee03990d411b0731cf2))
- **core:** use shared Windows platform constant ([8d47f8a](https://github.com/dyphn1/Docuvia/commit/8d47f8a6830d7235689428523ee9473aab676920))
- **ui-core:** keep resolveDbPath internal ([d233834](https://github.com/dyphn1/Docuvia/commit/d233834ac667400bc8959ebf32ceb8699cc86ead))

### Features

- **cli:** bootstrap semantic decision provider ([5d56842](https://github.com/dyphn1/Docuvia/commit/5d568420d2f1707e6938909ffef87c67be3628dd))
- **contracts:** add semantic decision provider contract ([2ff9c02](https://github.com/dyphn1/Docuvia/commit/2ff9c02ee3fccd2c628a01b896674c6182a89cc4))
- **contracts:** export semantic decision contract ([aebdc44](https://github.com/dyphn1/Docuvia/commit/aebdc44a086eb6451b6c9fc93609a32020510c32))
- **contracts:** register semantic decision factory token ([da7406b](https://github.com/dyphn1/Docuvia/commit/da7406bfc7cb44accd9d55c4d6443c84a9713d40))
- **semantic-decision:** add honest-degradation provider shell ([5c5da5c](https://github.com/dyphn1/Docuvia/commit/5c5da5c87308cfc44f0c7e70e4e9a397afb15542))
- **semantic-decision:** add isolated feature provider package ([1c85e21](https://github.com/dyphn1/Docuvia/commit/1c85e210be27dcaebeecc00aa9a49cd6f4e03733))
- **semantic-decision:** configure feature provider build ([7dc4807](https://github.com/dyphn1/Docuvia/commit/7dc4807f89ecc1afab90086fff72850c7f9cae6f))
- **semantic-decision:** expose registration entrypoint only ([81f8982](https://github.com/dyphn1/Docuvia/commit/81f8982205ddbeb852f9ddc287acc7b99af06b91))
- **semantic-decision:** register provider behind virtual contract ([298e23a](https://github.com/dyphn1/Docuvia/commit/298e23a3595e0938d6196b823dc07de59691c0f6))

# [1.11.0](https://github.com/dyphn1/Docuvia/compare/v1.10.0...v1.11.0) (2026-09-21)

### Bug Fixes

- **ci:** enforce hooks and harden analyze integration tests ([f30e637](https://github.com/dyphn1/Docuvia/commit/f30e6374dfe0692df51a6e178ab8eec0df76b3b1))

### Features

- **cli:** bootstrap semantic decision provider ([5d56842](https://github.com/dyphn1/Docuvia/commit/5d568420d2f1707e6938909ffef87c67be3628dd))
- **contracts:** add semantic decision provider contract ([2ff9c02](https://github.com/dyphn1/Docuvia/commit/2ff9c02ee3fccd2c628a01b896674c6182a89cc4))
- **contracts:** export semantic decision contract ([aebdc44](https://github.com/dyphn1/Docuvia/commit/aebdc44a086eb6451b6c9fc93609a32020510c32))
- **contracts:** register semantic decision factory token ([da7406b](https://github.com/dyphn1/Docuvia/commit/da7406bfc7cb44accd9d55c4d6443c84a9713d40))
- **semantic-decision:** add honest-degradation provider shell ([5c5da5c](https://github.com/dyphn1/Docuvia/commit/5c5da5c87308cfc44f0c7e70e4e9a397afb15542))
- **semantic-decision:** add isolated feature provider package ([1c85e21](https://github.com/dyphn1/Docuvia/commit/1c85e210be27dcaebeecc00aa9a49cd6f4e03733))
- **semantic-decision:** configure feature provider build ([7dc4807](https://github.com/dyphn1/Docuvia/commit/7dc4807f89ecc1afab90086fff72850c7f9cae6f))
- **semantic-decision:** expose registration entrypoint only ([81f8982](https://github.com/dyphn1/Docuvia/commit/81f8982205ddbeb852f9ddc287acc7b99af06b91))
- **semantic-decision:** register provider behind virtual contract ([298e23a](https://github.com/dyphn1/Docuvia/commit/298e23a3595e0938d6196b823dc07de59691c0f6))

## [1.10.1](https://github.com/dyphn1/Docuvia/compare/v1.10.0...v1.10.1) (2026-09-16)

### Bug Fixes

- **ci:** enforce hooks and harden analyze integration tests ([f30e637](https://github.com/dyphn1/Docuvia/commit/f30e6374dfe0692df51a6e178ab8eec0df76b3b1))

# [1.10.0](https://github.com/dyphn1/Docuvia/compare/v1.9.0...v1.10.0) (2026-09-14)

### Features

- **test-quality:** add category coverage ratchet ([#263](https://github.com/dyphn1/Docuvia/issues/263)) ([9b526a6](https://github.com/dyphn1/Docuvia/commit/9b526a6e7ece86e891886181e6ddb1c282882b1f))

# [1.10.0](https://github.com/dyphn1/Docuvia/compare/v1.9.0...v1.10.0) (2026-09-14)

### Features

- **test-quality:** add category coverage ratchet ([#263](https://github.com/dyphn1/Docuvia/issues/263)) ([9b526a6](https://github.com/dyphn1/Docuvia/commit/9b526a6e7ece86e891886181e6ddb1c282882b1f))

# [1.9.0](https://github.com/dyphn1/Docuvia/compare/v1.8.15...v1.9.0) (2026-09-14)

### Bug Fixes

- **contracts:** export dynamic dependency evidence types ([fcd1275](https://github.com/dyphn1/Docuvia/commit/fcd1275cff57ccc62f236aef42cac170d57aaf3f))
- **impact:** preserve single trailing slash in dynamic import prefixes ([922561a](https://github.com/dyphn1/Docuvia/commit/922561a1919873609f3313202696cb6f1795af7e))

### Features

- **core:** register phase393 evidence services ([9672113](https://github.com/dyphn1/Docuvia/commit/9672113a0c5423ad7247083b5b4949b4a99d6fba))
- **graph:** persist dynamic dependency evidence after phase6 ([291ebfd](https://github.com/dyphn1/Docuvia/commit/291ebfd5c76f7e08d54c7a70acd005ae0be11564))
- **impact:** define dynamic dependency evidence contract ([b14e2cf](https://github.com/dyphn1/Docuvia/commit/b14e2cf622bad2e7d28505560e86dbc22d4910d4))
- **impact:** explain dynamic dependency uncertainty ([32d179c](https://github.com/dyphn1/Docuvia/commit/32d179c3854fa51d9d925f687f09c9cdd7e837a2))
- **impact:** expose dynamic dependency evidence in results ([c6e8c83](https://github.com/dyphn1/Docuvia/commit/c6e8c83f6e693a2b4a8d58e7a64dd40d21ca1352))
- **impact:** fold dynamic evidence into epistemic verdict ([89e4d7a](https://github.com/dyphn1/Docuvia/commit/89e4d7a86f3e25bd393077470529fe88c439c030))
- **impact:** make dynamic candidates lower-bound evidence ([b4c801b](https://github.com/dyphn1/Docuvia/commit/b4c801b00c93fef8da1ffe4d1e5d5eccd6cffbd4))
- **impact:** persist deterministic dynamic dependency evidence ([b471775](https://github.com/dyphn1/Docuvia/commit/b471775bf6a1e7f44739a2d9d6924081377c70dd))
- **impact:** surface bounded dynamic dependency candidates ([7bfd0f0](https://github.com/dyphn1/Docuvia/commit/7bfd0f067a80d303d0d355e5054e18a63a57aea0))

## [1.8.15](https://github.com/dyphn1/Docuvia/compare/v1.8.14...v1.8.15) (2026-09-13)

### Bug Fixes

- **impact:** aggregate file dependents through contained symbols ([c1351c3](https://github.com/dyphn1/Docuvia/commit/c1351c37eb5f016b2bd058e02e30b28ee1f9e523))

## [1.8.14](https://github.com/dyphn1/Docuvia/compare/v1.8.13...v1.8.14) (2026-09-13)

### Bug Fixes

- distinguish malformed LLM response shapes ([f4eec45](https://github.com/dyphn1/Docuvia/commit/f4eec4511098b0d8e6b16f71868fb611d0335d66))
- distinguish malformed remote response shapes ([ed5cfe5](https://github.com/dyphn1/Docuvia/commit/ed5cfe5fc2ba990f147376a024d24b408ecf2d0d))
- validate LLM provider response contracts ([6569774](https://github.com/dyphn1/Docuvia/commit/6569774c6da03e37da79bf5472bf2c9f042e45d1))
- validate remote provider response contracts ([2630d48](https://github.com/dyphn1/Docuvia/commit/2630d48eba2d71dcef7b3a218306b9e152d1897c))

## [1.8.13](https://github.com/dyphn1/Docuvia/compare/v1.8.12...v1.8.13) (2026-09-13)

### Bug Fixes

- **impact:** include file-level dependents in symbol blast radius ([15ba317](https://github.com/dyphn1/Docuvia/commit/15ba317931cdc9579cb41d2030b4f319deff10e7))
- **impact:** persist statically provable import and process dependencies ([b00ffaf](https://github.com/dyphn1/Docuvia/commit/b00ffaf7b7751fd53e7d8d888f8ae709f64c355e))
- **impact:** wire phase6 static dependency services ([d26ff78](https://github.com/dyphn1/Docuvia/commit/d26ff7828fa0d51806368fc8c569f7bf592b1489))
- restore root typescript language server dependency ([7c88c21](https://github.com/dyphn1/Docuvia/commit/7c88c2162df5ae5fa5f6ae6e11f41b88c5a0865a))

## [1.8.12](https://github.com/dyphn1/Docuvia/compare/v1.8.11...v1.8.12) (2026-09-12)

### Bug Fixes

- **ast:** make semantic diff node ids deterministic ([59a254d](https://github.com/dyphn1/Docuvia/commit/59a254d843b71bceb4eb88a4fa3e3c5de8c32f42))

## [1.8.11](https://github.com/dyphn1/Docuvia/compare/v1.8.10...v1.8.11) (2026-09-12)

### Bug Fixes

- **discovery:** derive nested workspace VCS domains correctly ([6dd3787](https://github.com/dyphn1/Docuvia/commit/6dd3787787e3cfa783e4d2c1a82a35aeabc847b1))

## [1.8.10](https://github.com/dyphn1/Docuvia/compare/v1.8.9...v1.8.10) (2026-09-12)

### Bug Fixes

- validate complete IPC log message shape ([ab19f38](https://github.com/dyphn1/Docuvia/commit/ab19f3863f045acea4d29f2940feaacc63d15998))

## [1.8.9](https://github.com/dyphn1/Docuvia/compare/v1.8.8...v1.8.9) (2026-09-12)

### Bug Fixes

- align TDD scorer pass threshold with governance ([f3ca1df](https://github.com/dyphn1/Docuvia/commit/f3ca1dfc66623c136a33aeca4b83c7c63d5b2891))

## [1.8.8](https://github.com/dyphn1/Docuvia/compare/v1.8.7...v1.8.8) (2026-09-12)

### Bug Fixes

- **cli:** resolve init process lock through DI token ([e7be632](https://github.com/dyphn1/Docuvia/commit/e7be6324bc3096a3b00d634e9346b725c47dc1ac))
- complete process-lock DI migration ([ddf7856](https://github.com/dyphn1/Docuvia/commit/ddf785659b2eb5cd32e983b58ef8d230c5621d23))
- **ui-core:** remove unused core dependency ([8a33d79](https://github.com/dyphn1/Docuvia/commit/8a33d796e7f819fbd2c0c0b9913036484a3d166a))
- **ui-core:** resolve process lock through contracts token ([f9c35df](https://github.com/dyphn1/Docuvia/commit/f9c35df2307e95648c4c4397da9117444f5c7c98))

## [1.8.7](https://github.com/dyphn1/Docuvia/compare/v1.8.6...v1.8.7) (2026-09-12)

### Bug Fixes

- **cli:** consume analyze vocabulary from ui-core ([f4325ee](https://github.com/dyphn1/Docuvia/commit/f4325ee15dc557e60de9ee6fc3209232091b7b0f))
- **contracts:** avoid duplicate type/value re-exports ([b9c9a7d](https://github.com/dyphn1/Docuvia/commit/b9c9a7d1965560e7e19ca88f00d797f54b56b06f))
- **contracts:** centralize analyze result vocabulary ([f1a98dd](https://github.com/dyphn1/Docuvia/commit/f1a98dd70a9180472aee2c8759a57ce73f962204))
- **contracts:** export analyze vocabulary ([4e2cfb4](https://github.com/dyphn1/Docuvia/commit/4e2cfb438e6affefebccf3c9f743751bff1499dd))
- import decision vocabulary from contracts ([ac949dd](https://github.com/dyphn1/Docuvia/commit/ac949dd5bd49c51ecb4ac3aa27281ad9b9176f3b))
- source analyze discriminants from contracts ([fd1e314](https://github.com/dyphn1/Docuvia/commit/fd1e314dd1ae68ddf07dbc8ffb3ca21e555bf4ff))
- **ui-core:** re-export analyze discriminants ([d6ae37e](https://github.com/dyphn1/Docuvia/commit/d6ae37ea4ae57d98552ff445dc291220ad54e0c9))

## [1.8.6](https://github.com/dyphn1/Docuvia/compare/v1.8.5...v1.8.6) (2026-09-11)

### Bug Fixes

- **core:** contain LSP workspace file reads ([#365](https://github.com/dyphn1/Docuvia/issues/365)) ([599d134](https://github.com/dyphn1/Docuvia/commit/599d1349633363c02791477a61a024f2a39e65ed))

## [1.8.5](https://github.com/dyphn1/Docuvia/compare/v1.8.4...v1.8.5) (2026-09-11)

### Bug Fixes

- **git-local:** add hook path containment helper ([aaa76a4](https://github.com/dyphn1/Docuvia/commit/aaa76a461701aa82246b8ae3146949849332149e))
- **git-local:** contain hook file paths ([8566b56](https://github.com/dyphn1/Docuvia/commit/8566b567c18c08d41af64fa57fd6e6663386cee0))

## [1.8.4](https://github.com/dyphn1/Docuvia/compare/v1.8.3...v1.8.4) (2026-09-11)

### Bug Fixes

- **core:** fully tear down LSP client on stop ([#363](https://github.com/dyphn1/Docuvia/issues/363)) ([0e51d31](https://github.com/dyphn1/Docuvia/commit/0e51d3155e066b46f9a50f84eda404944491e2dd))

## [1.8.3](https://github.com/dyphn1/Docuvia/compare/v1.8.2...v1.8.3) (2026-09-11)

### Bug Fixes

- **ast-core:** reuse centralized query capture names ([#360](https://github.com/dyphn1/Docuvia/issues/360)) ([0c6eda1](https://github.com/dyphn1/Docuvia/commit/0c6eda1afeeb82a096f23aeb2ee8c376889a8d6a))
- **core:** inject Rust LSP process environment ([#361](https://github.com/dyphn1/Docuvia/issues/361)) ([3dce7b8](https://github.com/dyphn1/Docuvia/commit/3dce7b852308147f18e9e6211880e88f346f130a))
- **core:** prevent TypeScript LSP env secret leakage ([#359](https://github.com/dyphn1/Docuvia/issues/359)) ([7669cf0](https://github.com/dyphn1/Docuvia/commit/7669cf0ffc4fe3d79e3cd2585dea07ddd929e033))
- **core:** settle AST worker tasks during terminate ([#362](https://github.com/dyphn1/Docuvia/issues/362)) ([82d9108](https://github.com/dyphn1/Docuvia/commit/82d9108bc7687c5cd3e425ca459089d0956f9852))

## [1.8.2](https://github.com/dyphn1/Docuvia/compare/v1.8.1...v1.8.2) (2026-09-11)

### Bug Fixes

- **ui-core:** reject agent-authored target path traversal ([#353](https://github.com/dyphn1/Docuvia/issues/353)) ([dc6475b](https://github.com/dyphn1/Docuvia/commit/dc6475ba76b63652b2eb8d21e2c699ba670ab6d2))

## [1.8.1](https://github.com/dyphn1/Docuvia/compare/v1.8.0...v1.8.1) (2026-09-11)

### Bug Fixes

- **ui-core:** reuse acquireProcessLock for sync-state mutex instead of bespoke loop ([ed37668](https://github.com/dyphn1/Docuvia/commit/ed376685d60e91b7ac5bfd9a647a28bab22ec670))

# [1.8.0](https://github.com/dyphn1/Docuvia/compare/v1.7.1...v1.8.0) (2026-09-10)

### Features

- **impact:** add measurable partial-coverage baseline for issue [#192](https://github.com/dyphn1/Docuvia/issues/192) ([#310](https://github.com/dyphn1/Docuvia/issues/310)) ([942d74b](https://github.com/dyphn1/Docuvia/commit/942d74b7a43776fa6f3a44dc3b2d2bc43fbba1d1))

## [1.7.1](https://github.com/dyphn1/Docuvia/compare/v1.7.0...v1.7.1) (2026-09-10)

### Bug Fixes

- **llm-api,ui-core:** distinguish HTTP/response failures from bridge-unreachable (issue [#134](https://github.com/dyphn1/Docuvia/issues/134)) ([#280](https://github.com/dyphn1/Docuvia/issues/280)) ([1f88fa0](https://github.com/dyphn1/Docuvia/commit/1f88fa0669d459c874b2ac2ddfa98b8dc470db18))

# [1.7.0](https://github.com/dyphn1/Docuvia/compare/v1.6.2...v1.7.0) (2026-09-10)

### Bug Fixes

- **hooks,doctor:** pre-push prints one-line Tier B/sync failure hint without blocking push ([#308](https://github.com/dyphn1/Docuvia/issues/308)) ([3da5a74](https://github.com/dyphn1/Docuvia/commit/3da5a74f2ebc4659b783a452e26a581b7c2df69c)), closes [#134](https://github.com/dyphn1/Docuvia/issues/134) [#196](https://github.com/dyphn1/Docuvia/issues/196) [#196](https://github.com/dyphn1/Docuvia/issues/196) [#280](https://github.com/dyphn1/Docuvia/issues/280)
- **schema:** validate dbPath in GraphStore.open before fs access ([#296](https://github.com/dyphn1/Docuvia/issues/296)) ([a1e246a](https://github.com/dyphn1/Docuvia/commit/a1e246a1bbc997746538bd4e3640e42143225b3c)), closes [#134](https://github.com/dyphn1/Docuvia/issues/134) [#261](https://github.com/dyphn1/Docuvia/issues/261) [#280](https://github.com/dyphn1/Docuvia/issues/280)
- **ui-core,contracts:** guard destructive delete paths to stay within workspace ([#298](https://github.com/dyphn1/Docuvia/issues/298)) ([b158dbf](https://github.com/dyphn1/Docuvia/commit/b158dbfae7bf5c6d25dd42d98af463c76d795d40)), closes [#134](https://github.com/dyphn1/Docuvia/issues/134) [#266](https://github.com/dyphn1/Docuvia/issues/266) [#267](https://github.com/dyphn1/Docuvia/issues/267) [#280](https://github.com/dyphn1/Docuvia/issues/280)

### Features

- **status:** report graph freshness vs HEAD in status workflow and CLI ([#309](https://github.com/dyphn1/Docuvia/issues/309)) ([5f8accd](https://github.com/dyphn1/Docuvia/commit/5f8accd7fb14f4319c2e01e7d0765f9882a86f9f)), closes [#134](https://github.com/dyphn1/Docuvia/issues/134) [#193](https://github.com/dyphn1/Docuvia/issues/193) [#193](https://github.com/dyphn1/Docuvia/issues/193) [#280](https://github.com/dyphn1/Docuvia/issues/280)

## [1.6.2](https://github.com/dyphn1/Docuvia/compare/v1.6.1...v1.6.2) (2026-09-10)

### Bug Fixes

- **contracts,core,ui-core:** centralize KNOWLEDGE_LOG_SCAN_LIMIT in GitConstants ([#295](https://github.com/dyphn1/Docuvia/issues/295)) ([a4a5511](https://github.com/dyphn1/Docuvia/commit/a4a5511003222c960e9500ece4d03e4dfd5c2a2c)), closes [#134](https://github.com/dyphn1/Docuvia/issues/134) [#270](https://github.com/dyphn1/Docuvia/issues/270) [#283](https://github.com/dyphn1/Docuvia/issues/283) [#280](https://github.com/dyphn1/Docuvia/issues/280)
- **contracts,ui-core,cli:** use MemoryKeys instead of as-any casts for force/tierCDrainAll ([#294](https://github.com/dyphn1/Docuvia/issues/294)) ([d9e12c8](https://github.com/dyphn1/Docuvia/commit/d9e12c8fb7f172dae88b7de7cfd18106dd38b40a)), closes [#134](https://github.com/dyphn1/Docuvia/issues/134) [#281](https://github.com/dyphn1/Docuvia/issues/281) [#280](https://github.com/dyphn1/Docuvia/issues/280)
- resolve small type-safety and constant hygiene issues ([#348](https://github.com/dyphn1/Docuvia/issues/348)) ([3574b47](https://github.com/dyphn1/Docuvia/commit/3574b4789a9c99e8a1813c8ecdb1e63c3433730e))

## [1.6.1](https://github.com/dyphn1/Docuvia/compare/v1.6.0...v1.6.1) (2026-09-10)

### Bug Fixes

- **ast-core:** bound isOpenApiFile scan prefix to 8k chars ([#293](https://github.com/dyphn1/Docuvia/issues/293)) ([bda04f9](https://github.com/dyphn1/Docuvia/commit/bda04f907f537224aaae1a1cd1cbce94952cf02e)), closes [#134](https://github.com/dyphn1/Docuvia/issues/134) [#290](https://github.com/dyphn1/Docuvia/issues/290) [#280](https://github.com/dyphn1/Docuvia/issues/280)

# [1.6.0](https://github.com/dyphn1/Docuvia/compare/v1.5.1...v1.6.0) (2026-08-30)

### Features

- **doctor:** surface agent-authored decisions stranded in the staging file ([#275](https://github.com/dyphn1/Docuvia/issues/275)) ([25bf06d](https://github.com/dyphn1/Docuvia/commit/25bf06d535732f2ed22175568166da181de05fa3)), closes [#134](https://github.com/dyphn1/Docuvia/issues/134)

## [1.5.1](https://github.com/dyphn1/Docuvia/compare/v1.5.0...v1.5.1) (2026-08-30)

### Bug Fixes

- **test:** stop --testTimeout=30000 clamping the per-project budgets ([#274](https://github.com/dyphn1/Docuvia/issues/274)) ([25684c5](https://github.com/dyphn1/Docuvia/commit/25684c58b8380c102b4a3dc1d1d3ed3adacecd8b)), closes [#272](https://github.com/dyphn1/Docuvia/issues/272)

# [1.5.0](https://github.com/dyphn1/Docuvia/compare/v1.4.4...v1.5.0) (2026-08-30)

### Features

- **ci:** PR comment-triggered analysis (closes [#241](https://github.com/dyphn1/Docuvia/issues/241)) ([#242](https://github.com/dyphn1/Docuvia/issues/242)) ([f87204b](https://github.com/dyphn1/Docuvia/commit/f87204bd17807708420e071f2382dd96de703aae))

## [1.4.4](https://github.com/dyphn1/Docuvia/compare/v1.4.3...v1.4.4) (2026-08-30)

### Bug Fixes

- **test:** one constant for every real-subprocess timeout ([#272](https://github.com/dyphn1/Docuvia/issues/272)) ([1868cb0](https://github.com/dyphn1/Docuvia/commit/1868cb0bba49d204ef9a16cb54cdc1dcfeb9c4b7))

## [1.4.3](https://github.com/dyphn1/Docuvia/compare/v1.4.2...v1.4.3) (2026-08-30)

### Bug Fixes

- **#230:** honest call-resolution metric + barrel-receiver method resolution ([#245](https://github.com/dyphn1/Docuvia/issues/245)) ([e30746b](https://github.com/dyphn1/Docuvia/commit/e30746b6aac09644987e69bdc24cdfb95b91c582)), closes [#230](https://github.com/dyphn1/Docuvia/issues/230)

## [1.4.2](https://github.com/dyphn1/Docuvia/compare/v1.4.1...v1.4.2) (2026-08-29)

### Bug Fixes

- **husky:** skip pre-push verification suite for delete-only pushes ([b504976](https://github.com/dyphn1/Docuvia/commit/b504976803e0e2ea863f3b895b8d61d860205e5b))

## [1.4.1](https://github.com/dyphn1/Docuvia/compare/v1.4.0...v1.4.1) (2026-08-29)

### Bug Fixes

- **ast-core:** resolve tech debt [#227](https://github.com/dyphn1/Docuvia/issues/227) and [#228](https://github.com/dyphn1/Docuvia/issues/228) ([#251](https://github.com/dyphn1/Docuvia/issues/251)) ([11c57b5](https://github.com/dyphn1/Docuvia/commit/11c57b58422b2f2d149b8cef8942dec377907113))
- **git-local:** add path traversal protection to collectDirectoryFiles (issue [#244](https://github.com/dyphn1/Docuvia/issues/244)) ([#249](https://github.com/dyphn1/Docuvia/issues/249)) ([e341b6d](https://github.com/dyphn1/Docuvia/commit/e341b6d98dc02320e68da20f09e60993d8fa4ec2))
- **git-local:** wrap child.stdin.end() in try/catch to handle synchronous throws ([#258](https://github.com/dyphn1/Docuvia/issues/258)) ([c473087](https://github.com/dyphn1/Docuvia/commit/c4730870daa215605330257d45d28f235ab97c17))
- **ui-core:** move isDiscoverableSourceFile to contracts (issue [#243](https://github.com/dyphn1/Docuvia/issues/243)) ([#250](https://github.com/dyphn1/Docuvia/issues/250)) ([16b93d4](https://github.com/dyphn1/Docuvia/commit/16b93d4e61069538ca55634d3f64d755ad995618))
- **ui-core:** pass PAT directly to sync() instead of storing in memory ([#260](https://github.com/dyphn1/Docuvia/issues/260)) ([9ec0eb1](https://github.com/dyphn1/Docuvia/commit/9ec0eb11e83dca7e1e062826b54511c876470953))

# [1.4.0](https://github.com/dyphn1/Docuvia/compare/v1.3.2...v1.4.0) (2026-08-27)

### Bug Fixes

- **core,schema,contracts:** decompose callee evidence + member-call resolution (issue [#192](https://github.com/dyphn1/Docuvia/issues/192) root cause) ([359243b](https://github.com/dyphn1/Docuvia/commit/359243b57076dd0fdbf5ac433cc14b4c3d4f2082))
- **hooks:** improve post-commit logging + pre-push tier-b check ([b251fcc](https://github.com/dyphn1/Docuvia/commit/b251fcc2e89ab20481d7d6d156ed3a5bc752f57a))
- **schema:** add Windows-safe cleanup retry for temp SQLite dirs ([3ccdbfc](https://github.com/dyphn1/Docuvia/commit/3ccdbfc398986ada7f002e4b09c6c6eed1008169))

### Features

- **doctor:** call-graph resolution counters + call_graph_resolution diagnostic (issue [#221](https://github.com/dyphn1/Docuvia/issues/221) P1) ([2c16b26](https://github.com/dyphn1/Docuvia/commit/2c16b2667d1ba4ed7873b3f7922543e49e42a9e5))
- **impact,doctor:** low-resolution empty-result note + canary self-test (issue [#221](https://github.com/dyphn1/Docuvia/issues/221) P2'+P3) ([84b8c3c](https://github.com/dyphn1/Docuvia/commit/84b8c3ccd5f21fcc979cc8b3c103c2f6e56ca142))

## [1.3.2](https://github.com/dyphn1/Docuvia/compare/v1.3.1...v1.3.2) (2026-08-25)

### Bug Fixes

- **lsp:** basename-allowlist the --version spawn probe (issue [#207](https://github.com/dyphn1/Docuvia/issues/207)) ([8fc0a7f](https://github.com/dyphn1/Docuvia/commit/8fc0a7f7014df29c885962be6341632015e3e765))

## [1.3.1](https://github.com/dyphn1/Docuvia/compare/v1.3.0...v1.3.1) (2026-08-25)

### Bug Fixes

- **ast-core:** surface query-compile failures instead of silently falling back ([8e4b6d1](https://github.com/dyphn1/Docuvia/commit/8e4b6d198fc0c6dbbd9dfe4a3fbdf651b09990f0))
- **ci:** stop swallowing the eval summary's PR-comment failures ([b1592d0](https://github.com/dyphn1/Docuvia/commit/b1592d02c5ccbd917eb698fdacca1a6a19cbab14))

# [1.3.0](https://github.com/dyphn1/Docuvia/compare/v1.2.0...v1.3.0) (2026-08-25)

### Features

- **impact:** ast_call_sites reverse lookup as blast-radius fallback (issue [#217](https://github.com/dyphn1/Docuvia/issues/217)) ([3f6a06a](https://github.com/dyphn1/Docuvia/commit/3f6a06a39284d0e5a506714158f8c5de04423687)), closes [#218](https://github.com/dyphn1/Docuvia/issues/218) [#192](https://github.com/dyphn1/Docuvia/issues/192)

# [1.2.0](https://github.com/dyphn1/Docuvia/compare/v1.1.0...v1.2.0) (2026-08-25)

### Features

- **ast:** index exported consts + resolve barrel re-export chains ([#192](https://github.com/dyphn1/Docuvia/issues/192) gaps 1+2) ([5b2369b](https://github.com/dyphn1/Docuvia/commit/5b2369b0bffd596ca6938bf5108428fe47bde212)), closes [#217](https://github.com/dyphn1/Docuvia/issues/217)
- **impact:** UNKNOWN risk for empty results + impact-accuracy eval corpus/harness ([#192](https://github.com/dyphn1/Docuvia/issues/192)) ([f42e0d8](https://github.com/dyphn1/Docuvia/commit/f42e0d843bb84faa369145a66497fb0aae90e1ae)), closes [#217](https://github.com/dyphn1/Docuvia/issues/217)

# [1.1.0](https://github.com/dyphn1/Docuvia/compare/v1.0.0...v1.1.0) (2026-08-24)

### Bug Fixes

- **core:** contain workspace-relative fs access behind safe-fs helpers (issue [#208](https://github.com/dyphn1/Docuvia/issues/208)) ([f50ec93](https://github.com/dyphn1/Docuvia/commit/f50ec939c0a7fa5141efcae5f341f8dc4687cf86))
- **git-local:** surface fast-import stdin write errors instead of discarding them (issue [#186](https://github.com/dyphn1/Docuvia/issues/186)) ([a30e4a2](https://github.com/dyphn1/Docuvia/commit/a30e4a27da1f8c994795f910bb625a4988588f36))

### Features

- **core,cli:** surface l3 write-path provenance in the query read path ([#68](https://github.com/dyphn1/Docuvia/issues/68)) ([1114924](https://github.com/dyphn1/Docuvia/commit/1114924151c61a5a74250f0abc391fc1695f6101)), closes [190/#199](https://github.com/dyphn1/Docuvia/issues/199)
- **git-local,schema,ui-core:** blame-based L3 validity pass at sync-knowledge ([#68](https://github.com/dyphn1/Docuvia/issues/68)) ([c5a0fa5](https://github.com/dyphn1/Docuvia/commit/c5a0fa5cda2742d9d268e4c9b1a2161b0fd4ccf8))
- **schema,ui-core:** capture region anchors from diff hunks at L3 write time ([#68](https://github.com/dyphn1/Docuvia/issues/68)) ([f7ccc53](https://github.com/dyphn1/Docuvia/commit/f7ccc530b71ac4aedcb855de25d1f0c4fa234aec))
- **ui-core:** flush-time writer-side L3 contradiction warning ([#68](https://github.com/dyphn1/Docuvia/issues/68)) ([9973c42](https://github.com/dyphn1/Docuvia/commit/9973c42c9d716d9173c3d1b4eb4cec8890cecfe5))

# 1.0.0 (2026-08-23)

### Bug Fixes

- **agents,cli:** apply issue [#53](https://github.com/dyphn1/Docuvia/issues/53) review follow-ups ([e4270a3](https://github.com/dyphn1/Docuvia/commit/e4270a307b55ff7a642e2315edf05b6937b7e087))
- **analyze,doctor:** hard-fail Tier B on an unready LSP environment instead of silently degrading ([548eb2b](https://github.com/dyphn1/Docuvia/commit/548eb2b8ca61b533a958c97d2c6c3a3cceb43233))
- **analyze:** attribute runParseAndPersist's JSONL lines to the calling workflow's own log ([bd9b18a](https://github.com/dyphn1/Docuvia/commit/bd9b18a8972aebb25cbb8b26b1df25626a04b898)), closes [#12](https://github.com/dyphn1/Docuvia/issues/12)
- **analyze:** guard delta ingestion against backward-moving HEAD ([8600a9f](https://github.com/dyphn1/Docuvia/commit/8600a9faa948dea0d275598365fef6a7ad213693))
- **analyze:** populate Tier B queue on full ingestion and for added files ([f5293b0](https://github.com/dyphn1/Docuvia/commit/f5293b04577c4f923392ea57815791d929328cd1))
- **analyze:** surface a note when the sha fast-path skips a dirty working tree ([06910a5](https://github.com/dyphn1/Docuvia/commit/06910a529686029612aafeb225fcf52cb9bc5bb6))
- **analyze:** surface Tier B runtime degradation in exit code and logs ([c507a27](https://github.com/dyphn1/Docuvia/commit/c507a270b13ccf2fb6f82bd3094550dc9410bbe3))
- **ast-core,ui-core:** validate TOML parse output and enforce path boundary in collectSourceFiles ([#168](https://github.com/dyphn1/Docuvia/issues/168), [#162](https://github.com/dyphn1/Docuvia/issues/162)) ([b7cdccf](https://github.com/dyphn1/Docuvia/commit/b7cdccfc088630ca7c40cdafeb19f84c6f8ea28e))
- **ast-core:** declare js-yaml, smol-toml, web-tree-sitter as runtime deps ([085d44e](https://github.com/dyphn1/Docuvia/commit/085d44e4a2e71e2bc0c613265f8bcb790e7d5f8e))
- **ast-core:** declare js-yaml, smol-toml, web-tree-sitter as runtime deps ([#15](https://github.com/dyphn1/Docuvia/issues/15)) ([3ef74f5](https://github.com/dyphn1/Docuvia/commit/3ef74f5012aa2b0d2f0330f77af56ae1ad25a45a))
- **ast-core:** match semantic-diff boundaries spanning sibling nodes ([0891722](https://github.com/dyphn1/Docuvia/commit/089172296e86977db24fd930c37486fd89b16f50))
- **ast-core:** replace any cast with typed PathItemObject in parseOpenApiSpec (issue [#143](https://github.com/dyphn1/Docuvia/issues/143)) ([92b86dc](https://github.com/dyphn1/Docuvia/commit/92b86dc708eeb2822cdcf9ab08e59950279d9065))
- **ast-core:** replace AstEvent [key: string]: any with strict discriminated union (issue [#166](https://github.com/dyphn1/Docuvia/issues/166)) ([164f23d](https://github.com/dyphn1/Docuvia/commit/164f23d4f0b0fc5fcf764300eb41752ff0b8c1a1))
- **ast:** capture cross-file inheritance edges for blast-radius accuracy ([2dd9fa6](https://github.com/dyphn1/Docuvia/commit/2dd9fa6497ffd160e06080592424c7c7d43c4824))
- **ast:** move default registry + language configs into ast-core (issues [#117](https://github.com/dyphn1/Docuvia/issues/117), [#118](https://github.com/dyphn1/Docuvia/issues/118)) ([7ca643f](https://github.com/dyphn1/Docuvia/commit/7ca643fc19d749975d9aa2fe817987e7d6e4b149))
- **build:** declare contracts project reference in ast-core and plugins-ast (issue [#30](https://github.com/dyphn1/Docuvia/issues/30)) ([4f1926f](https://github.com/dyphn1/Docuvia/commit/4f1926f3bc4717f63428b861638f5272315e1fbb))
- **ci:** make OpenCodeReview job actually review PRs ([#38](https://github.com/dyphn1/Docuvia/issues/38)) ([0135989](https://github.com/dyphn1/Docuvia/commit/0135989de319a54365b03a95440e4ec6c25e5f1a))
- **ci:** relink docuvia CLI bin before graph-knowledge job's npx calls (issue [#138](https://github.com/dyphn1/Docuvia/issues/138)) ([3b9dd57](https://github.com/dyphn1/Docuvia/commit/3b9dd57924c17e2245a29b399e3bf44530a70314))
- **ci:** render knowledge-graph PR comment for humans, not agents ([#200](https://github.com/dyphn1/Docuvia/issues/200)) ([9683174](https://github.com/dyphn1/Docuvia/commit/96831747f639a4396348570c419d3e8ab7f42088))
- **cli,contracts:** implement IFCE-002 — remove the --global flag entirely ([fd3a71d](https://github.com/dyphn1/Docuvia/commit/fd3a71d4728222d5bc0c28a24108e88e8de5d643)), closes [#3](https://github.com/dyphn1/Docuvia/issues/3)
- **cli,core,ui-core:** fix silent-failure bugs found during CLI test-gap verification ([1460a73](https://github.com/dyphn1/Docuvia/commit/1460a73835a3560a3223f8aeec4f0556cc725568))
- **cli,core:** fix dist build packaging, AST node_key collisions, and init/status data loss ([5249da9](https://github.com/dyphn1/Docuvia/commit/5249da9c05aa14a61801dcc7a95bae14a8bfb455))
- **cli,hooks:** neutralize shell injection in docuvia-hook.js context injection (issue [#51](https://github.com/dyphn1/Docuvia/issues/51)) ([ad3b8f4](https://github.com/dyphn1/Docuvia/commit/ad3b8f4224e4cf23f5a36269f3d2219e518c3c55)), closes [#42](https://github.com/dyphn1/Docuvia/issues/42)
- **cli,ui-core:** never persist LLM API key to docuviaMemory (issue [#109](https://github.com/dyphn1/Docuvia/issues/109)) ([930b348](https://github.com/dyphn1/Docuvia/commit/930b3486ca1ea09dc542c2a21d7adc503db871d1))
- **cli:** close MCP docuvia_init's bypass of PLAT-006's single-flight lock ([6a51ead](https://github.com/dyphn1/Docuvia/commit/6a51eadd34c35edeb3e62187450f1f0e0c8f01bf))
- **cli:** explicitly close the readline interface in readStdin (issue [#72](https://github.com/dyphn1/Docuvia/issues/72)) ([44ca6eb](https://github.com/dyphn1/Docuvia/commit/44ca6ebf8049d116820fd3f099bdf2387b81956b))
- **cli:** extract export-topology success-message formatting ([1722814](https://github.com/dyphn1/Docuvia/commit/1722814c18bb0ff4b7eb0f1059cc729018b1bf11))
- **cli:** honest export-topology density, full uninstall teardown, richer query context ([e1a07c3](https://github.com/dyphn1/Docuvia/commit/e1a07c3bfe4a1c6dfefea64d4e5cc16957961e8f))
- **cli:** parse DOCUVIA_LSP_ARGS quote-aware, with JSON array form (issue [#74](https://github.com/dyphn1/Docuvia/issues/74)) ([e976c2d](https://github.com/dyphn1/Docuvia/commit/e976c2de52d1ffcdb079fdcc5ba166f9d6b96599))
- **cli:** propagate agent-authored stage-and-flush mandate into init-templates ([e666364](https://github.com/dyphn1/Docuvia/commit/e6663643975cdc3f0efd8914c5d90b2b0fd3b3b0)), closes [#42](https://github.com/dyphn1/Docuvia/issues/42)
- **cli:** remove redundant registration import in MCP init tool (issue [#110](https://github.com/dyphn1/Docuvia/issues/110)) ([4c73e41](https://github.com/dyphn1/Docuvia/commit/4c73e41fea08973d38488d99f7364a2d798c8241))
- **cli:** replace console.error with structured logger in MCP server ready message (issue [#146](https://github.com/dyphn1/Docuvia/issues/146)) ([47d561b](https://github.com/dyphn1/Docuvia/commit/47d561b1b9b35a210b5704e98ade40bac801b6da))
- **cli:** resolve NaN vulnerability and add validation for lspProcesses ([d90d56f](https://github.com/dyphn1/Docuvia/commit/d90d56fa1b3d03ae7fa4d6a0a609f9861d9d4a6f)), closes [#26](https://github.com/dyphn1/Docuvia/issues/26) [#27](https://github.com/dyphn1/Docuvia/issues/27) [#28](https://github.com/dyphn1/Docuvia/issues/28)
- **cli:** split analyzeCommand's --agent-authored dispatch out to stay under the complexity budget ([257a04a](https://github.com/dyphn1/Docuvia/commit/257a04a34f3212a3760ad43f9c9b5a69f726fd7b))
- **cli:** stop ANSI codes leaking into piped output, fix stale status test ([efc728a](https://github.com/dyphn1/Docuvia/commit/efc728a8b7c3aa63d1b8ae44529096bc8edb39fd))
- **cli:** stop l3-distribution test racing its own pre-push hook ([27fda0d](https://github.com/dyphn1/Docuvia/commit/27fda0da0299da5296ee4798876433da2c4475b2))
- **cli:** stop tsc --build from clobbering tsup's dist/cli.js bundle ([a489345](https://github.com/dyphn1/Docuvia/commit/a489345b87c15611bfbe8062d0f74d35b6dc6753))
- **cli:** stop uninstall from writing Claude Desktop's global config ([a31d0cb](https://github.com/dyphn1/Docuvia/commit/a31d0cb3f45c3ae7569bbcf7f7090d23ccd92a72))
- **cli:** use async fs APIs in export-topology (issue [#71](https://github.com/dyphn1/Docuvia/issues/71)) ([1f64b75](https://github.com/dyphn1/Docuvia/commit/1f64b75fa99d0b9777ece8b0429415fff269cf57))
- **cli:** validate output path boundary in export-topology to prevent path traversal (issue [#179](https://github.com/dyphn1/Docuvia/issues/179)) ([200d3b9](https://github.com/dyphn1/Docuvia/commit/200d3b9e346c8264e7fffa1fbd374ec485a0cd2e)), closes [#181](https://github.com/dyphn1/Docuvia/issues/181)
- **contracts,ast-core,core,ui-core:** move isSupportedSourceFile to contracts as single source of truth (issue [#147](https://github.com/dyphn1/Docuvia/issues/147)) ([48c6bf6](https://github.com/dyphn1/Docuvia/commit/48c6bf688f8f3cc4302d4419453b2d5e5b4db187))
- **contracts,libgit2,core,ui-core:** honor core.hooksPath (husky included) when installing/reading Docuvia's git hooks ([240f96e](https://github.com/dyphn1/Docuvia/commit/240f96ee1648e2b81033951f149b77920faaf5ce))
- **contracts:** apply prettier formatting to source-files.ts ([08560f3](https://github.com/dyphn1/Docuvia/commit/08560f39bce9f969cbb8f2d4c8bd72068400e84d))
- **contracts:** handle transient Windows file lock errors and centralize fs constants ([59990ae](https://github.com/dyphn1/Docuvia/commit/59990ae4d14a1d4f9a2b8e11809338eace3aa6be))
- **contracts:** move GitConstants and parseSourceTrailer into @workspace/contracts ([c8bfae2](https://github.com/dyphn1/Docuvia/commit/c8bfae25241934b11810ae25ced06f9cde2af734)), closes [#114](https://github.com/dyphn1/Docuvia/issues/114)
- **core,ci:** install rust-analyzer in CI and make Rust preflight probe real spawnability (issue [#31](https://github.com/dyphn1/Docuvia/issues/31)) ([a8f4b51](https://github.com/dyphn1/Docuvia/commit/a8f4b5138869399ff0a9050afe87e2c20a682f87))
- **core,contracts:** validate workspaceRoot to prevent path traversal (issue [#141](https://github.com/dyphn1/Docuvia/issues/141)) ([62b2f50](https://github.com/dyphn1/Docuvia/commit/62b2f50a3e2f0e9d4476145ce3d0b78b94055ff3))
- **core,lsp:** add LSP cold-start settle so rust-analyzer cross-file refs aren't dropped (issue [#31](https://github.com/dyphn1/Docuvia/issues/31)) ([8dc8f9b](https://github.com/dyphn1/Docuvia/commit/8dc8f9bc174745febfa3dcd16e955a491be36722))
- **core,lsp:** align Rust Tier B method node_keys with Tier A via Object-kind impl containment ([97c30d9](https://github.com/dyphn1/Docuvia/commit/97c30d9743553055c24576151ffe9574fab6c61e)), closes [#31](https://github.com/dyphn1/Docuvia/issues/31)
- **core,lsp:** extract settleColdStart helper to keep runBatch complexity within budget; run complexity check fail-fast in pre-push and CI ([13b440d](https://github.com/dyphn1/Docuvia/commit/13b440deac3f1d4fecadc48dbadd7e9b8210ea9b))
- **core,lsp:** harden topology collapse across multi-hop containment; verify GRPH-006 Go stays false ([d2072ce](https://github.com/dyphn1/Docuvia/commit/d2072ced9694f482945133984185f4c9c6c56c91))
- **core,lsp:** surface friendly binary-unresolvable reason for npx-fallback languages (Closes [#32](https://github.com/dyphn1/Docuvia/issues/32)) ([2e51886](https://github.com/dyphn1/Docuvia/commit/2e51886eaea9d4abbef846c0bdf53d66fca1491a))
- **core,schema,contracts:** make vscode-scale persist atomic/FTS-cheap, restore correct Disposable resolution ([89384e3](https://github.com/dyphn1/Docuvia/commit/89384e389dd3748e05db6785172cc5f543e3fc25))
- **core,schema:** fix query FTS ranking from 51.9% to 100% self-test accuracy (item 25) ([6085f45](https://github.com/dyphn1/Docuvia/commit/6085f45806ce3109de3c96fe204313851d4f61cb))
- **core,ui-core,cli:** guard hydration against destructive rebuild after a pack failure ([3cd9401](https://github.com/dyphn1/Docuvia/commit/3cd9401f5734ebacb478db581534cfc193b656e7))
- **core,ui-core,cli:** keep post-commit hook alive with nohup + hook log; doctor post_commit_ingestion check + status Tier C queue (issue [#58](https://github.com/dyphn1/Docuvia/issues/58)) ([36b2938](https://github.com/dyphn1/Docuvia/commit/36b293851394b6420128eae9ffb28c020dc00d3d))
- **core:** add cross-batch zero-progress watchdog to the Tier B re-queue (issue [#22](https://github.com/dyphn1/Docuvia/issues/22) split 2) ([67a470d](https://github.com/dyphn1/Docuvia/commit/67a470dc5d1ab31a24327012b9bd7401cbfae328))
- **core:** align Go Tier B method node_keys with Tier A via normalizeSymbolName ([c5f76cd](https://github.com/dyphn1/Docuvia/commit/c5f76cd896e07a5afb2d4d1ae3a2f31bcbd3accb)), closes [#20](https://github.com/dyphn1/Docuvia/issues/20) [#11](https://github.com/dyphn1/Docuvia/issues/11)
- **core:** bound Tier B LSP batches to a fixed number of simultaneously-open documents ([90ab36a](https://github.com/dyphn1/Docuvia/commit/90ab36a7445d01292d2304735db529d80d9af7e2))
- **core:** capture LSP child-process stderr instead of discarding it ([d3aef52](https://github.com/dyphn1/Docuvia/commit/d3aef5275ca08c7e58ba70c09ef65a873b1f0085))
- **core:** close probe-opened files in PRJ-007 readiness poll ([c5ef195](https://github.com/dyphn1/Docuvia/commit/c5ef1957d6ef2ec0373e8784ad2f3af47af442bd))
- **core:** default LSP child processes to a minimal allowlist env (issue [#165](https://github.com/dyphn1/Docuvia/issues/165)) ([2c8c9b9](https://github.com/dyphn1/Docuvia/commit/2c8c9b97823b41678a6cfb1a244d0e7ac8109344))
- **core:** guard Tier B LSP edge resolution against out-of-workspace refs and unbounded open-document growth ([efea870](https://github.com/dyphn1/Docuvia/commit/efea870d7a2bb7576095a81578464145c972c0f4))
- **core:** invalidate stale dev-mode AstWorkerPool compile cache on source change ([08db0c3](https://github.com/dyphn1/Docuvia/commit/08db0c3201ff5d99012d9282e1faee75dee65a32))
- **core:** log worker.terminate() failures instead of silently swallowing (issue [#116](https://github.com/dyphn1/Docuvia/issues/116)) ([e41e1d7](https://github.com/dyphn1/Docuvia/commit/e41e1d7bc82ab3a58921be225bac8733127ed1c4))
- **core:** make L2 snapshot output deterministic across ingestion runs ([05a8dc1](https://github.com/dyphn1/Docuvia/commit/05a8dc1040f1a2397637dac8beca79dc74e12000))
- **core:** make temp-file path assertions platform-independent ([1e4ef1b](https://github.com/dyphn1/Docuvia/commit/1e4ef1ba0d07c7a3667b3265a0db3506b855ebd2)), closes [#156](https://github.com/dyphn1/Docuvia/issues/156) [#141](https://github.com/dyphn1/Docuvia/issues/141)
- **core:** pack real content onto the knowledge branch on first init/analyze ([f92928b](https://github.com/dyphn1/Docuvia/commit/f92928baf77118714d3a5d6d7a37e056257db334))
- **core:** raise typescript-language-server's heap ceiling (item 28) ([06641d3](https://github.com/dyphn1/Docuvia/commit/06641d31fa0201962db415ece7c1a2c91acec68d))
- **core:** reach tsserver's real heap flag via initializationOptions (item 28) ([1410f46](https://github.com/dyphn1/Docuvia/commit/1410f46b26ac6dbbd0d2951685799beb66407d74))
- **core:** remove GitConstants re-export shim, import directly from contracts (issue [#149](https://github.com/dyphn1/Docuvia/issues/149)) ([d32dd47](https://github.com/dyphn1/Docuvia/commit/d32dd472e8df45e562c09ca66a6fec811098a594))
- **core:** remove parseSourceTrailer re-export shim (issue [#150](https://github.com/dyphn1/Docuvia/issues/150)) ([a9873a5](https://github.com/dyphn1/Docuvia/commit/a9873a53624fc4e57f9f2bb03cdb49d22690b568))
- **core:** resolve Go same-package, no-import cross-file calls (item 19) ([0b87ce3](https://github.com/dyphn1/Docuvia/commit/0b87ce3badbb65b1c715d8a4f90aa41656a0fd90))
- **core:** spawn typescript-language-server safely on Windows .cmd shims ([bbb08d0](https://github.com/dyphn1/Docuvia/commit/bbb08d09b54e4ebebfc7fb63fe505cb9ac31557f))
- **core:** split oversized topology-builder test to satisfy complexity budget ([46ccd21](https://github.com/dyphn1/Docuvia/commit/46ccd219271cb9bf03bf4fec12776ed7ba365ab2)), closes [#5](https://github.com/dyphn1/Docuvia/issues/5)
- **core:** stack-safe edge merge + l2 node_key lookup index (issue [#11](https://github.com/dyphn1/Docuvia/issues/11), uncapped batch crash fixes) ([375e29a](https://github.com/dyphn1/Docuvia/commit/375e29a1a7553c94948acc3dc8426761885d9373))
- **core:** stop re-queuing permanently-failed files on every Tier B batch ([3e6dd97](https://github.com/dyphn1/Docuvia/commit/3e6dd9740e1dc5d408df96763b130ad968274489)), closes [#22](https://github.com/dyphn1/Docuvia/issues/22)
- **core:** treat a knowledge branch missing on origin as first-push, not offline ([a122863](https://github.com/dyphn1/Docuvia/commit/a122863b7cf87aa7dabac01301b6489f1df2a524))
- **core:** unmask DB_OPEN_FAILED and add sqlite ABI drift diagnostic (dogfooding findings) ([a8b1a8c](https://github.com/dyphn1/Docuvia/commit/a8b1a8cae1cdb3488b671996d275ce260f28e348))
- **docs:** fail-closed calibrate harness -- DB validation + explicit phase failures ([b1c506e](https://github.com/dyphn1/Docuvia/commit/b1c506e3da660e3bd11e3dc43d7c558602086da0))
- **docs:** remove stale --local flag and old-Docuvia boilerplate from agent specs ([be4f36d](https://github.com/dyphn1/Docuvia/commit/be4f36d7ce679f583bd633f9792c6a62faf45a06))
- **git-local:** force stable C locale on git shell-outs so localized stderr can't break error parsing ([bd17a87](https://github.com/dyphn1/Docuvia/commit/bd17a87ce8dfe71b68cad3a58c55c0c7048c347e))
- **git-local:** kill fast-import child that outlives its timeout (issue [#100](https://github.com/dyphn1/Docuvia/issues/100)) ([b2f170c](https://github.com/dyphn1/Docuvia/commit/b2f170c8b72a7b7be4c09dcf843aa0d1585c47f7))
- **git-local:** pass --no-verify to knowledge-branch pushRef ([62ea40e](https://github.com/dyphn1/Docuvia/commit/62ea40e9f91ad4c67c43857147e3893440b52761))
- **git-local:** raise maxBuffer on ls-files discovery calls to 64MB ([1921568](https://github.com/dyphn1/Docuvia/commit/19215685aca1398b116a3c52155c00cdc3fcc1c2))
- **graph:** detect worker_threads spawns as depends_on edges ([033a461](https://github.com/dyphn1/Docuvia/commit/033a461c943dfaf5f95bd3210797f0a94c510209))
- **graph:** keep resolveCallableName under the complexity budget ([3ad7279](https://github.com/dyphn1/Docuvia/commit/3ad72791f335a01443296cf818670bd4738e4cb8))
- **husky:** unset ambient git env vars in pre-commit/pre-push ([#14](https://github.com/dyphn1/Docuvia/issues/14)) ([5f6a532](https://github.com/dyphn1/Docuvia/commit/5f6a532109748f2b53792bc0f80b04a54970b6b7)), closes [#10](https://github.com/dyphn1/Docuvia/issues/10)
- **init:** skip re-ingestion when a populated graph already exists ([#43](https://github.com/dyphn1/Docuvia/issues/43)) ([fca0ab0](https://github.com/dyphn1/Docuvia/commit/fca0ab06b0542db3dd5fdfbfb7ea88ab083f9313))
- **libgit2:** bound fetchRef/pushRef with a 30s timeout so a stalled remote fails fast ([1672ff3](https://github.com/dyphn1/Docuvia/commit/1672ff3791c1740c33a7910e11b83815bad940a2))
- **libgit2:** resolve hooks dir and knowledge lock via git-dir/git-common-dir ([faaf846](https://github.com/dyphn1/Docuvia/commit/faaf846f19b82622bd083c320d0dd092f1977eca))
- **llm-api:** stop doubling /v1 in the chat-completions URL ([5c05e20](https://github.com/dyphn1/Docuvia/commit/5c05e20f6c728de1ecf3cf74dfbb5b93aa45870d))
- **lsp,analyze:** preserve partial progress when a Tier B batch times out ([edc6023](https://github.com/dyphn1/Docuvia/commit/edc60238aea50d0516fb04fa4c55e2e7c2b5c4c5))
- **lsp,git:** fix Go Tier B LSP resolution and knowledge-branch pack-step crash ([58f2ae4](https://github.com/dyphn1/Docuvia/commit/58f2ae46886586eced16c080250b6109aa6728a2))
- **lsp,graph:** share node_key disambiguation between Tier A and Tier B, fix collision handling ([2e4176d](https://github.com/dyphn1/Docuvia/commit/2e4176d17413324b9a473ebe2f830316ce2a87d1))
- **lsp:** assign node_key by line position, not by discovery order ([c04f077](https://github.com/dyphn1/Docuvia/commit/c04f07704d6442a14c7d7ec9e999c2389c8fe08a))
- **lsp:** fall back to well-known install dirs when a language server isn't on PATH ([063ddb0](https://github.com/dyphn1/Docuvia/commit/063ddb0210abed74e1788d9763e315cec161563a))
- **lsp:** fix Windows npx-preflight false-negative, share the shell-wrapper fix across languages ([18640d7](https://github.com/dyphn1/Docuvia/commit/18640d71a212491d104f0cdf4e7bb880eb8b0f4e))
- **lsp:** mock binary resolution at the right boundary in preflight tests ([b5f6f96](https://github.com/dyphn1/Docuvia/commit/b5f6f96969cb4364134ed40ea9901e66ca679832))
- **lsp:** Polyglot readiness gate and symbol naming paths ([6298979](https://github.com/dyphn1/Docuvia/commit/6298979a2cc3effd8e891dee55aa9f4e4ed18481))
- **lsp:** recognize .slnx solutions, fix flaky csharp-ls preflight mock ([f816706](https://github.com/dyphn1/Docuvia/commit/f816706b596aab15f4cf14fd718b474602754fbf))
- **plugins-ast:** bind function/class query captures to definition node, not name identifier ([f3e1b64](https://github.com/dyphn1/Docuvia/commit/f3e1b643970d26ce7df43022bc39a1b4102058ca))
- **plugins-ast:** extract TypeScript abstract class declarations ([99934dd](https://github.com/dyphn1/Docuvia/commit/99934dd9d5c19359948d925906a4cf7206acaaa0))
- **release:** disable github plugin issue comments/labels that fail validation ([af47a5b](https://github.com/dyphn1/Docuvia/commit/af47a5b922fd26864fde73add4e813eae0419cec))
- **release:** set NODE_AUTH_TOKEN so setup-node's generated .npmrc resolves a token ([bded73b](https://github.com/dyphn1/Docuvia/commit/bded73b3393aafea09c365092e40175a9a17fb60))
- **schema,ui-core:** harden findNodeByName ranking and quiet an expected-fallback log ([394bb0d](https://github.com/dyphn1/Docuvia/commit/394bb0d9b40a5e7ba88f420127f414fe6471ae9d))
- **schema,ui-core:** serialize concurrent init to fix migration crash and duplicate project rows ([aedbdaf](https://github.com/dyphn1/Docuvia/commit/aedbdaf0e87afbacef5b18e227ce4e05384a60fb))
- **schema:** Correct column names in findNodeByName order matching query ([f2b3995](https://github.com/dyphn1/Docuvia/commit/f2b39958409fa3a164fac7b64721133147094d4d))
- **tasks:** repair broken npm/pnpm CLI register-unregister tasks ([dcdbc64](https://github.com/dyphn1/Docuvia/commit/dcdbc645851ad30196b52c4a4b15e670089cb741))
- **test:** add try-catch fallback for worktree path normalization on Windows CI ([a0da6a8](https://github.com/dyphn1/Docuvia/commit/a0da6a834cb14571766b623676935936212796d6))
- **test:** address Windows CI test failures for windows-latest matrix (issue [#175](https://github.com/dyphn1/Docuvia/issues/175)) ([7eb2d58](https://github.com/dyphn1/Docuvia/commit/7eb2d58a6673c7b1dc7d40317714a9d0972370f5))
- **test:** consistent path resolution strategy for worktree comparison ([c26d331](https://github.com/dyphn1/Docuvia/commit/c26d3317a609cccc919651f8242a81a2dfc7087f))
- **test:** isolate tier-c-drain unit tests from real system load (issue [#129](https://github.com/dyphn1/Docuvia/issues/129)) ([3989043](https://github.com/dyphn1/Docuvia/commit/3989043b504cc45c0ef678aedbed94367affa813))
- **test:** normalize forward slashes to native before realpathSync on Windows ([72e3d65](https://github.com/dyphn1/Docuvia/commit/72e3d6561f9c3efc119585661d493d7e3680b17b))
- **test:** robust Windows CI path normalization and LSP resilience (issue [#175](https://github.com/dyphn1/Docuvia/issues/175)) ([431169f](https://github.com/dyphn1/Docuvia/commit/431169f0d7e6b50c8721fb01dfaf473264830e60))
- **test:** soften worktree main-entry assertion for Windows CI junction resolution ([b95d92a](https://github.com/dyphn1/Docuvia/commit/b95d92a4cae60341507d65b8fa1bb58b75cbed5e))
- **test:** use branch + suffix matching for worktree assertions on Windows CI ([7efa08f](https://github.com/dyphn1/Docuvia/commit/7efa08fed9765d14e967dc6dcf3a9243a503f5b5))
- **ui-core,cli:** detect the empty (never-ingested) graph — doctor graph_empty diagnostic + flush advice (issue [#57](https://github.com/dyphn1/Docuvia/issues/57)) ([37c5273](https://github.com/dyphn1/Docuvia/commit/37c52737ec2099fef8038cd44c5dab16e98d39dc))
- **ui-core,cli:** refuse agent-authored L3 decisions anchored to non-source files (roadmap [#37](https://github.com/dyphn1/Docuvia/issues/37)) ([dcf1d9b](https://github.com/dyphn1/Docuvia/commit/dcf1d9be04008048f592019f0dd99b8306895cce)), closes [#30](https://github.com/dyphn1/Docuvia/issues/30)
- **ui-core,contracts,core:** route importL3Cards through IHydrationService factory token (issue [#148](https://github.com/dyphn1/Docuvia/issues/148)) ([96a79dd](https://github.com/dyphn1/Docuvia/commit/96a79ddd0c0cb4d888c5ab1c0fce6da6cd7ee463))
- **ui-core,core,schema,cli:** add Tier B full-resync + scale impact risk thresholds to repo size ([4013d79](https://github.com/dyphn1/Docuvia/commit/4013d799972f9b11cc694238a2c33e4b63ee5e3b))
- **ui-core:** doctor git-hook diagnostics recognize post-commit/pre-push upgrade markers (issue [#48](https://github.com/dyphn1/Docuvia/issues/48)) ([381fe33](https://github.com/dyphn1/Docuvia/commit/381fe3381fdacca70e5edd56282509eaebc8a880)), closes [pre-#42](https://github.com/pre-/issues/42)
- **ui-core:** evict permanently-failing Tier C queue items instead of blocking forever ([9c31722](https://github.com/dyphn1/Docuvia/commit/9c31722546e9a06d81b34c12dc05068d7208add9))
- **ui-core:** make doctor --fix upgrade stale post-commit/pre-push hooks in place (issue [#133](https://github.com/dyphn1/Docuvia/issues/133)) ([a7c0d6e](https://github.com/dyphn1/Docuvia/commit/a7c0d6ec0c1ea6d7efbd32eb075baa82c2e2552d))
- **ui-core:** pin loadThreshold in tier-c-drain test helper to prevent flaky CI failures ([592adf2](https://github.com/dyphn1/Docuvia/commit/592adf260d4e5c0f9e0bc817c5b6327e74064486))
- **ui-core:** probe docuvia resolvability for the pre-push hook diagnostic too; link the docuvia bin at the workspace root ([1430827](https://github.com/dyphn1/Docuvia/commit/1430827209da1fcde47c94ba040e910ded691fff))
- **ui-core:** queue init's initial parse for Tier B, matching analyze's full ingestion ([4232439](https://github.com/dyphn1/Docuvia/commit/4232439f3633a82c8c76d0b7ea297af4ca5e4882))
- **ui-core:** resolve Tier B coverage hint via ITierBCoverageHintProvider token (issue [#115](https://github.com/dyphn1/Docuvia/issues/115)) ([14b9764](https://github.com/dyphn1/Docuvia/commit/14b9764b608a01dbd4d001cd9f38bd7b26f563b8))
- **ui-core:** scope degraded to meaningful buckets, un-suppress zero-progress watchdog on stray degradation (Closes [#33](https://github.com/dyphn1/Docuvia/issues/33)) ([cc86e91](https://github.com/dyphn1/Docuvia/commit/cc86e9199acebca75a9920946380d9545f610e62))
- **ui-core:** scope Tier B LSP gate to queued languages only ([4e28ae1](https://github.com/dyphn1/Docuvia/commit/4e28ae1c01569a49d65c84f3fcd9ae80fb6543bc))
- **ui-core:** skip to next item on bridge-unreachable instead of stopping drain loop (issue [#145](https://github.com/dyphn1/Docuvia/issues/145)) ([e07a47e](https://github.com/dyphn1/Docuvia/commit/e07a47ed3a1233cfa674d480a442b81c60ccd34f))
- **ui-core:** treat Tier C commit messages as untrusted data (issue [#111](https://github.com/dyphn1/Docuvia/issues/111)) ([570a296](https://github.com/dyphn1/Docuvia/commit/570a296c493eebf7ef05a38d962010f5eb627943))

### Features

- **agents:** wire docuvia knowledge-graph hooks into claude and copilot ([285d5cf](https://github.com/dyphn1/Docuvia/commit/285d5cfab4bd448cfe058d99b68865d8c5907286))
- **analyze:** implement Tier B batch processing and LSP escalation ([0b7daf7](https://github.com/dyphn1/Docuvia/commit/0b7daf77af8db0d652936f0d4614d203b1176020)), closes [hi#precision](https://github.com/hi/issues/precision)
- **analyze:** implement Tier C budgeted async LLM decision queue ([daa7bfd](https://github.com/dyphn1/Docuvia/commit/daa7bfd4cc441f79aceff24afcf2fa735b45eff4))
- **ci,docs:** extend Type B directionality locks to all Tech Providers (issue [#30](https://github.com/dyphn1/Docuvia/issues/30)) ([e24ac86](https://github.com/dyphn1/Docuvia/commit/e24ac863567b34167dfb0b680270a9d4538b4051))
- **cli,core,contracts,schema,libgit2:** migrate clean/status/sync/analyze/query/review/impact/export-topology/snapshot to Virtual Contracts architecture ([624fad5](https://github.com/dyphn1/Docuvia/commit/624fad5a05ae4d1c7520d4c0269669b25a1359f1))
- **cli,core,contracts:** single-flight lock for init, close remaining concurrent-init races (PLAT-006) ([93d59ff](https://github.com/dyphn1/Docuvia/commit/93d59ff927f1ea8fb92cef396b6b8e0bd3990f1c))
- **cli,core,ui-core,llm-api:** PLAT-007 Slice 5 — doctor reliability checks ([cc19aa2](https://github.com/dyphn1/Docuvia/commit/cc19aa205d18e5634104c89d4c64060e831bfe24))
- **cli:** add --format=json to query/impact/review (issue [#52](https://github.com/dyphn1/Docuvia/issues/52), roadmap item 31) ([e1de7c4](https://github.com/dyphn1/Docuvia/commit/e1de7c49d22d57449cc9918b9dec8da4ad2d0df4))
- **cli:** add --help/--version and make --interactive opt-in ([0361cd5](https://github.com/dyphn1/Docuvia/commit/0361cd527fea32f829b98f40b3cfc581173d0a42))
- **cli:** add doctor and uninstall commands, enhance AI platforms ([407eeb4](https://github.com/dyphn1/Docuvia/commit/407eeb4ecd3985166011a2fb5f591b5bfc9ebaf8))
- **cli:** add docuvia-* skill set with init --skills / uninstall --skills ([#50](https://github.com/dyphn1/Docuvia/issues/50)) ([cb32c2d](https://github.com/dyphn1/Docuvia/commit/cb32c2dc9143e9264f1bf18946322aa9c0326262))
- **cli:** analyze --agent-authored command surface (Part D, issue [#42](https://github.com/dyphn1/Docuvia/issues/42)) ([af3e641](https://github.com/dyphn1/Docuvia/commit/af3e641fc1d17d4429e81478efda838f6056e7cf))
- **cli:** consistent, readable text output for the remaining commands ([d429d8b](https://github.com/dyphn1/Docuvia/commit/d429d8bba7d0d67bb26130641ceddd87b1a9b7d9))
- **cli:** extend table-based output style to status, query, impact ([bedf146](https://github.com/dyphn1/Docuvia/commit/bedf146fce4f4f17fc49414d0f7ddcf5c729f3f3))
- **cli:** register Claude PreToolUse hook via project-level settings.json ([48036ab](https://github.com/dyphn1/Docuvia/commit/48036ab16782b5ffbfcfc66a5b2dedc102ec0b9e)), closes [anthropics/claude-code#24529](https://github.com/anthropics/claude-code/issues/24529)
- **cli:** rename sync command to publish (IFCE-005) ([f260d6a](https://github.com/dyphn1/Docuvia/commit/f260d6a2859fa711b4b8c6fa1755034010a98f0f))
- **cli:** render doctor diagnostics as sectioned, human/agent-readable tables ([75c852a](https://github.com/dyphn1/Docuvia/commit/75c852a834204aaea3c6cacb33325468f09ea1eb))
- **cli:** replace Markdown Agents catch-all with named Copilot/Codex/Continue/Hermes platforms ([dea8e1b](https://github.com/dyphn1/Docuvia/commit/dea8e1b01ac41c5bdc39829714825cb726fc6496))
- **cli:** support CI/CD detection and align ADRs ([a5dd7c4](https://github.com/dyphn1/Docuvia/commit/a5dd7c4b6b2ac5f3572d799166e37a9d2a49afaa))
- **contracts,ci:** enforce Virtual Contracts layer boundaries + move shared constants to contracts (issue [#30](https://github.com/dyphn1/Docuvia/issues/30)) ([9678428](https://github.com/dyphn1/Docuvia/commit/967842892dce0da6860f7c76b6dee562df288158))
- **contracts,ci:** resolve ast-core classification + Type B layer-boundary rules (issue [#30](https://github.com/dyphn1/Docuvia/issues/30)) ([fa146a6](https://github.com/dyphn1/Docuvia/commit/fa146a646938357e9e2b928c0602973fbbb12e3d))
- **contracts,core,libgit2,ui-core,cli:** analyze auto mode with tiered delta ingestion (PLAT-007 Slice 2a) ([0e66ed6](https://github.com/dyphn1/Docuvia/commit/0e66ed66411b787f3951ce06f5217832772939c6))
- **contracts,core,ui-core,cli:** implement analyze <targetPath> LLM decision extraction, close analyze.md test gaps ([269b810](https://github.com/dyphn1/Docuvia/commit/269b810f1cc8ab4dbed24d4507873eee99fa6c73))
- **contracts,llm-api,cli:** bridge to CLIProxyAPI for multi-provider LLM access (LLM-002) ([1edd630](https://github.com/dyphn1/Docuvia/commit/1edd630528992cbe40c28084f01a9e5436b6a652))
- **contracts,schema:** agent-authored L3 decision source (Part A+B, issue [#42](https://github.com/dyphn1/Docuvia/issues/42)) ([136b41e](https://github.com/dyphn1/Docuvia/commit/136b41ee8588efbeb688090b6d985ee2d0776bf5))
- **contracts,ui-core,cli,core:** docuvia hooks list/enable/disable (Part E, issue [#42](https://github.com/dyphn1/Docuvia/issues/42)) ([4a79495](https://github.com/dyphn1/Docuvia/commit/4a794957b880625453a35f4e28a05b53dce9aa36))
- **core,contracts,cli:** signal query match confidence via match_type ([3517ed1](https://github.com/dyphn1/Docuvia/commit/3517ed1c515caf20d5783e35fc3e9f5dde36de0b))
- **core,contracts,libgit2,schema,ui-core,cli:** implement L3 distribution strategy (Phase 2, item 1) ([5db3610](https://github.com/dyphn1/Docuvia/commit/5db361001e2bb35bbe1e8c95a69a78a7d9e70450))
- **core,contracts,libgit2,ui-core,cli:** flip post-commit hook to analyze behind concurrency gates (PLAT-007 Slice 2b) ([b316f2f](https://github.com/dyphn1/Docuvia/commit/b316f2f939ca03d2719a305a83f25d62c82db1bb))
- **core,lsp:** project-aware + dependency-ordered Tier B sharding (issue [#41](https://github.com/dyphn1/Docuvia/issues/41)) ([74d88cb](https://github.com/dyphn1/Docuvia/commit/74d88cbd30c488402e8b2b1f2c7270da8f14c63d))
- **core,ui-core:** implement §9m item 1 — Tier B commit-cap trigger switches to cumulative changed-bytes ([5d0022c](https://github.com/dyphn1/Docuvia/commit/5d0022c0370c6369fb8414af99c09bcd1dc6f0f8))
- **core,ui-core:** wire sync-knowledge into pre-push hook, park remote-sync auto-push (Phase 2, items 1-2) ([f381a91](https://github.com/dyphn1/Docuvia/commit/f381a91200012e373a74e1bbf1c4902e6851ffbe))
- **core:** bounded K-way cross-file concurrency for Tier B LSP batch (issue [#11](https://github.com/dyphn1/Docuvia/issues/11) follow-up) ([2fd96b9](https://github.com/dyphn1/Docuvia/commit/2fd96b976a99c35afa930a59ea044b6ca3db9f2e))
- **core:** enrich export-topology output with L2/L3 detail and edge provenance (roadmap [#5](https://github.com/dyphn1/Docuvia/issues/5)) ([949a65d](https://github.com/dyphn1/Docuvia/commit/949a65d81c7782900692bc423b858b488c51bbbe))
- **core:** forward Tier B edge resolution core via textDocument/definition (issue [#11](https://github.com/dyphn1/Docuvia/issues/11) Slice 2) ([#12](https://github.com/dyphn1/Docuvia/issues/12)) ([08a2344](https://github.com/dyphn1/Docuvia/commit/08a23444cb70da39d8a94719195716e3f05a8e59))
- **core:** forward Tier B edge resolution TS flip (issue [#11](https://github.com/dyphn1/Docuvia/issues/11) plan A, Slice 3) ([b89de1c](https://github.com/dyphn1/Docuvia/commit/b89de1cf290715a058f232e71660c285f4db0230))
- **core:** multi-process sharding for Tier B LSP batch (issue [#11](https://github.com/dyphn1/Docuvia/issues/11), Slice 4) ([0a9de9d](https://github.com/dyphn1/Docuvia/commit/0a9de9dff8c1cd6bf027cf5f3ad9c921ba794b22))
- **core:** persist AST call-site source positions (forward resolution Slice 1) ([bd7d3c9](https://github.com/dyphn1/Docuvia/commit/bd7d3c946092e648c5ddb09b340d5188b948bbf8)), closes [#11](https://github.com/dyphn1/Docuvia/issues/11)
- **core:** surface L3 why data in review/impact output ([492e93b](https://github.com/dyphn1/Docuvia/commit/492e93bae00d74d996ef9d9d4eb354abeeaed55d)), closes [#4](https://github.com/dyphn1/Docuvia/issues/4)
- doctor graph-health checks, impact coverage note, CI graph job (issues [#134](https://github.com/dyphn1/Docuvia/issues/134)-139) ([b365743](https://github.com/dyphn1/Docuvia/commit/b365743a74ed526f567fd7cd465cd649724af6b3)), closes [#134-139](https://github.com/dyphn1/Docuvia/issues/134-139)
- **graph:** qualify node_key by containment (GRPH-006) ([7e99979](https://github.com/dyphn1/Docuvia/commit/7e99979d7ec80076f5b46e0f0ace6746567c4616))
- **graph:** resolve Rust/Go/C++ node_key containment (GRPH-006 follow-up) ([9baf6e6](https://github.com/dyphn1/Docuvia/commit/9baf6e6107bf2bbb2d1cbcb2bdbad495fd199522))
- **lint:** enforce cyclomatic complexity budget (max 10) via ESLint ([f0c4a1b](https://github.com/dyphn1/Docuvia/commit/f0c4a1b8511299bacacb557ae00ceceaa2c7516f))
- **lsp:** add --lsp-timeout flag, 0 = never time out (fixes csharp-ls hang) ([2903417](https://github.com/dyphn1/Docuvia/commit/2903417316d57c657497afb7b81d75de6f0b5017))
- **lsp:** add C/C++ LSP support with clangd ([be0c4bd](https://github.com/dyphn1/Docuvia/commit/be0c4bd1eae709465296fcdc345ef14ce3c00718))
- **lsp:** add C# LSP support with csharp-ls ([528e1fb](https://github.com/dyphn1/Docuvia/commit/528e1fbd5f92d7444eb71afb8bddb13ea5e2fc99))
- **lsp:** add Go LSP support with gopls ([b867394](https://github.com/dyphn1/Docuvia/commit/b867394e336189ccaba0ff71bc19015f2fcabf3d))
- **lsp:** add Java LSP support with jdtls ([f896b0c](https://github.com/dyphn1/Docuvia/commit/f896b0cf3943035f9f6919cfdd6fa2f6c5504972))
- **lsp:** add per-language provider registry and Python LSP support ([ebc33b4](https://github.com/dyphn1/Docuvia/commit/ebc33b492182929f4b80e403a6f1fda316d024e5))
- **lsp:** add PHP LSP support with intelephense ([f42182e](https://github.com/dyphn1/Docuvia/commit/f42182e40920713394cbdebc742621763a87f993))
- **lsp:** add Ruby LSP support with ruby-lsp ([1a90134](https://github.com/dyphn1/Docuvia/commit/1a90134cd08a653665d7978270d8bb6f23004e02))
- **lsp:** add Rust LSP support with rust-analyzer ([4a92c41](https://github.com/dyphn1/Docuvia/commit/4a92c41d623a82848d8634d77f4597cd09158dd6))
- **mcp,ui-core:** add query/impact/applyDecision MCP tools ([#49](https://github.com/dyphn1/Docuvia/issues/49), [#47](https://github.com/dyphn1/Docuvia/issues/47)) ([1d2c5a4](https://github.com/dyphn1/Docuvia/commit/1d2c5a48917ccab1e027b8d0bc3e708d0230e8b8))
- **mcp:** add docuvia_query/impact/status/detect_changes read-path tools ([#190](https://github.com/dyphn1/Docuvia/issues/190)) ([0e9efa4](https://github.com/dyphn1/Docuvia/commit/0e9efa4fffa272c4d9c42e35b99d29d070ba6404))
- **release:** add semantic-release pipeline, npm publish config, backfilled CHANGELOG (issue [#191](https://github.com/dyphn1/Docuvia/issues/191)) ([4092682](https://github.com/dyphn1/Docuvia/commit/4092682030ece34734a2782a92cdd09676a3c6e8))
- **schema,contracts,ui-core,cli:** persist analyze <targetPath> L3 decisions with provenance (PLAT-007 Slice 1) ([871c961](https://github.com/dyphn1/Docuvia/commit/871c961d8638f76d28c4c1ecd6c99ed08136e76b))
- **storage:** implement STOR-001 cross-clone reconciliation (Phase 3) ([551f574](https://github.com/dyphn1/Docuvia/commit/551f574a378fc6f34a0d8735b8404f37b18478db))
- **storage:** implement STOR-005 node identity + STOR-001/002 hydration pipeline (Phases 0-2) ([e997af2](https://github.com/dyphn1/Docuvia/commit/e997af2252f29598e4051a4671538f2a12fb83da))
- **sync-knowledge:** make git push/fetch network timeout configurable, default to none ([2b1ec1a](https://github.com/dyphn1/Docuvia/commit/2b1ec1a22fc60718cf0903a902a962942053ad12))
- **ui-core,cli,core:** stage-and-flush for commit-l3-write (Part F, issue [#42](https://github.com/dyphn1/Docuvia/issues/42)) ([9b8b159](https://github.com/dyphn1/Docuvia/commit/9b8b159c2b04c5fa434220e36ad15bded9f38ef3))
- **ui-core,cli:** add --tier-c-all flag to drain entire Tier C queue in one run (issue [#145](https://github.com/dyphn1/Docuvia/issues/145)) ([4a20577](https://github.com/dyphn1/Docuvia/commit/4a2057728116351a7eac83ca76fbe90844c2e281))
- **ui-core,cli:** surface Tier B processing coverage in status and doctor ([7314553](https://github.com/dyphn1/Docuvia/commit/731455338e23570ec72ef44e9048801192979a77))
- **ui-core:** agent-authored L3 write path (Part C, issue [#42](https://github.com/dyphn1/Docuvia/issues/42)) ([c1b6484](https://github.com/dyphn1/Docuvia/commit/c1b6484fb8105718d3e63dc476c6d8136099a2c4))
- **workflow:** implement early-exit optimization and overwrite protection ([8673d8c](https://github.com/dyphn1/Docuvia/commit/8673d8c3d11fee79eff80a13602dfbe821565d72))

### Performance Improvements

- **ast:** cache Language.load() per wasmPath in the AST worker ([32ab66a](https://github.com/dyphn1/Docuvia/commit/32ab66a53358c7ee14852a7a52b2f160ae43aa9a)), closes [#2](https://github.com/dyphn1/Docuvia/issues/2)
- **core:** pipeline per-file references requests in Tier B LSP batch (issue [#11](https://github.com/dyphn1/Docuvia/issues/11)) ([3bc58cb](https://github.com/dyphn1/Docuvia/commit/3bc58cba1c837e91e2bbde3d58747dad15685280))
- **plugins-ast:** compile a functions query for TS/JS instead of a fallback tree walk ([ca732e0](https://github.com/dyphn1/Docuvia/commit/ca732e0657e5b8586170c496e69c4b050945b3d6)), closes [#3](https://github.com/dyphn1/Docuvia/issues/3)
- **ui-core:** hydrate from knowledge branch before delta ingestion (roadmap [#11](https://github.com/dyphn1/Docuvia/issues/11)) ([f2f44d3](https://github.com/dyphn1/Docuvia/commit/f2f44d3017ad48a2eb99c729db987656e0dbc7f6))

## [0.0.x] — initial public baseline (backfilled)

Backfilled from the roadmap and ADR record (2026-07 → 2026-08); the project shipped continuously
during this window without tags or a changelog. New entries above are generated automatically by
semantic-release from conventional commits.

### Added

- **Knowledge graph core** — tree-sitter AST ingestion, FTS5 query, SQLite storage, git-history-driven change detection (`lib/core`, `lib/ast-core`, `lib/plugins-ast`).
- **Tiered background knowledge evolution** (PLAT-007) — Tier A snapshot, Tier B LSP cross-file edge escalation, Tier C queued decisions.
- **CLI commands** — `init`, `analyze`, `query`, `impact`, `review`, `status`, `doctor`, `hooks`, `snapshot`, `hydrate`, `export-topology`, `publish`, `sync-knowledge`, `uninstall`.
- **MCP server** — `docuvia_query` / `docuvia_impact` / `docuvia_status` / `docuvia_detect_changes` read-path tools plus `docuvia_applyDecision` staging (#49, #47, #190), with behavioral descriptions that steer agent invocation.
- **Agent-authored L3 write path** — `analyze <file> --agent-authored --stage` persists agent-supplied architectural decisions into the graph (2026-08-15).
- **Per-behavior hook lifecycle** — `docuvia hooks list/enable/disable/check` (2026-08-15).
- **Shared `--format` flag with `json` output** across `query`/`impact`/`review`/`detect-changes` (#52, 2026-08-18).
- **`docuvia-*` skill set** — four task-routed skill files installed via `docuvia init --skills` / removed via `uninstall --skills` (PR #176, IFCE-007).
- **L3 distribution strategy & sync-knowledge scheduling** (2026-07-21) — see `phase2-l3-distribution.md`, `phase2-sync-knowledge-scheduling.md`.
- **Multi-platform agent integration installers** — Claude Code, Cursor, GitHub Copilot, Codex, Continue, Hermes.

### Changed

- `sync` renamed to `publish`; `sync-knowledge` unchanged (IFCE-005, 2026-07-28).
- L3 "why" rationale now surfaced in `review`/`impact` output (2026-07-28).
- Richer `export-topology` output (2026-07-28).
- `query`/`impact` results carry `matchType: "exact" | "keyword" | "neighbor"` confidence signals; empty results mean unknown, not zero (#22, 2026-08-05).

### Fixed

- Race between foreground `query` reads and background `analyze` writes (Race C, 2026-07-28).
- Hydrate-then-delta optimization avoids full rehydration when possible (2026-07-28).
- Test resilience: poll rust-analyzer `documentSymbol` instead of fixed sleeps; centralized git-local fixtures + fs-race retries (#187, #188).

### Infrastructure

- CI runs the platform-sensitive test gate on both ubuntu and windows runners.
- Knowledge-graph PR comment rendering targeted at humans, not agents (#200).

import crypto from "node:crypto";
import {
  findMoves,
  pairByDeclarations,
  readDeclarations,
  type Moves,
} from "./find-moved-files.js";
import { DocuviaError, ErrorCodes } from "@workspace/contracts";
import {
  docuviaFactory,
  TOKENS,
  ChangedFileStatuses,
  UTF8_ENCODING,
  type AstParseFailure,
  type CallResolutionStats,
  type CallSiteResolutionInvalidationResult,
  type CallSiteResolutionDependency,
  type ChangedFileEntry,
  type DiscoveredFile,
  type IGitProvider,
  type IGraphStore,
  type IGraphPersister,
  type IAstProcessor,
  type ParsedAstFileResult,
  type IKnowledgeGitService,
  type ILogger,
  type ISemanticDiffAnalyzer,
  isDiscoverableSourceFile,
  isDocuviaGeneratedPath,
} from "@workspace/contracts";
import {
  aggregateCallResolution,
  GitConstants,
  MAX_FILE_SIZE_BYTES,
  HASH_ALGO_SHA256,
  isBlobOf,
  ENCODING_HEX,
} from "@workspace/contracts";
import { runParseAndPersist } from "../init/run-parse-and-persist.js";
import { readUnprovenFiles } from "../../utils/read-unproven-files.js";
import { appendAnalyzeLogLine } from "./analyze-log-writer.js";
import { mergeDeltaCallResolution } from "./call-resolution-stats.js";
import { ANALYZE_EVENTS, ANALYZE_MESSAGES } from "./analyze-messages.js";
import {
  isNodeKeyFormatStale,
  lacksCBindings,
} from "./node-key-format-guard.js";
import { retirePath } from "./path-retirement.js";
import { runFullIngestion } from "./run-full-ingestion.js";
import {
  appendTierBQueueEntries,
  removeTierBQueueEntriesForFiles,
  type TierBQueueEntry,
} from "./tier-b-queue.js";
import { AnalyzeResultKind, type AutoModeResult } from "./analyze-result.js";
import {
  rememberDeclarations,
  rememberCallers,
  isScript,
  type RelinkOptions,
} from "./relink-callers.js";

/**
 * `analyze` auto mode's delta-ingestion branch (§6b) — the graph already has data and `HEAD` has
 * moved since `fromSha` (the last-ingested source sha, resolved by the caller per §6a's
 * fast-path/fallback order). Diffs `fromSha -> headSha`, re-parses added/modified/renamed source
 * files through the same `AstProcessingService` + `GraphPersister` `init`/full-ingestion use (via
 * the shared `runParseAndPersist` phase helper — its own `deleteNodesForPath()` call per parsed
 * file gives per-file replace "for free"), drops deleted files' L2 rows, and classifies each
 * *modified* file with `ISemanticDiffAnalyzer` solely to enqueue `CONTRACT_CHANGED` files into
 * the Tier B queue. Changed files are re-parsed regardless of what the detector finds.
 */
export async function runDeltaIngestion(deps: {
  workspaceRoot: string;
  logger: ILogger;
  store: IGraphStore;
  git: IGitProvider;
  knowledgeGit: IKnowledgeGitService;
  projectId: number;
  fromSha: string;
  headSha: string;
}): Promise<AutoModeResult> {
  const {
    workspaceRoot,
    logger,
    store,
    git,
    knowledgeGit,
    projectId,
    fromSha,
    headSha,
  } = deps;
  const ingestedBefore = store.meta.get(
    GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
  );

  // GRPH-006's migration guard: a stale/missing `node_key` format stamp means the graph predates
  // qualified/structural keys -- an incremental re-parse of only the changed files below would
  // leave untouched files' old-flat-format keys mixed with the just-reparsed files' new-qualified
  // ones in the same graph, which `findNodeIdByNodeKey` cross-file resolution can't tell apart.
  // Force a full re-ingestion instead, exactly once, until the stamp is current again.
  if (isNodeKeyFormatStale(store)) {
    logger.info(ANALYZE_MESSAGES.NODE_KEY_FORMAT_STALE);
    await appendAnalyzeLogLine(workspaceRoot, {
      event: ANALYZE_EVENTS.DELTA_NODE_KEY_FORMAT_STALE,
    });
    return runFullIngestion({ workspaceRoot, logger, store, git });
  }
  if (lacksCBindings(store, projectId)) {
    logger.info(ANALYZE_MESSAGES.C_BINDINGS_MISSING);
    await appendAnalyzeLogLine(workspaceRoot, {
      event: ANALYZE_EVENTS.DELTA_C_BINDINGS_MISSING,
    });
    return runFullIngestion({ workspaceRoot, logger, store, git });
  }

  // §6.3's backward-HEAD guard: `getChangedFilesSince(fromSha, headSha)` and readFileAtRef(headSha,
  // ...)` below both assume headSha descends from fromSha. When something moves HEAD backward while
  // the working tree/index stays at the newer state (git reset --soft, an undone amend, an aborted
  // mid-rebase), that assumption is false: the diff runs backward (real additions read as deletions)
  // and re-parsed content comes from stale git-blob history instead of what's actually on disk.
  // Bail to a full re-ingestion, which re-discovers everything from the real working tree instead of
  // trusting commit-graph position. The same goes for a commit that is gone, for example after a
  // rebase and `git gc`: git fails instead of answering, and there is nothing to diff against.
  const descends = await git
    .isAncestor(workspaceRoot, fromSha, headSha)
    .catch(() => false);
  if (!descends) {
    logger.info(ANALYZE_MESSAGES.HEAD_NOT_DESCENDANT_OF_LAST_INGESTED);
    await appendAnalyzeLogLine(workspaceRoot, {
      event: ANALYZE_EVENTS.DELTA_HEAD_NOT_DESCENDANT,
      fromSha,
      headSha,
    });
    return runFullIngestion({ workspaceRoot, logger, store, git });
  }

  logger.info(ANALYZE_MESSAGES.AUTO_DELTA_INGESTION);
  await appendAnalyzeLogLine(workspaceRoot, {
    event: ANALYZE_EVENTS.DELTA_START,
    fromSha,
    headSha,
  });

  const changedEntries = await git.getChangedFilesSince(
    workspaceRoot,
    fromSha,
    headSha,
  );
  const unreadable = changedEntries.filter(
    ({ unreadable, status }) =>
      unreadable && status !== ChangedFileStatuses.DELETED,
  );
  if (unreadable.length > 0) {
    // Stop before HEAD is recorded as ingested, so the next run tries again.
    throw new DocuviaError(
      ErrorCodes.GIT_COMMAND_FAILED,
      ANALYZE_MESSAGES.SUBMODULES_UNREADABLE(
        unreadable.map(({ file }) => file),
      ),
    );
  }
  const { toDelete, toReparse } = partitionChangedEntries(changedEntries);
  addFilesOfDeletedDirectories(store, toDelete);
  const changedDependencySnapshot = await collectChangedDependencyHashes(
    deps,
    changedEntries,
  );
  const { filesToParse, skippedOversized, tierBEntries, changedBytes } =
    await collectFilesToParse(
      deps,
      toReparse,
      changedDependencySnapshot.contentByPath,
    );
  const pathsToRetire = new Set(toDelete);
  for (const { file } of skippedOversized) pathsToRetire.add(file);

  // §6b's locking requirement: the delta persist step (deletes + re-parse/persist + Tier B/C queue
  // + last-ingested-sha meta write) runs under the knowledge-branch lock, the same discipline
  // `snapshot`'s git-write step uses — so a concurrent `snapshot` can't read a half-updated
  // local.db mid-delta.
  let failures: AstParseFailure[] = [];
  let filesParsed = 0;
  let isOvertaken = false;
  await knowledgeGit.runUnderKnowledgeLock(workspaceRoot, async () => {
    // Another update can have finished while this one waited, as after two quick commits.
    const now = store.meta.get(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA);
    isOvertaken = now !== (ingestedBefore && fromSha);
    if (isOvertaken) return;
    const invalidation: CallSiteResolutionInvalidationResult | undefined =
      await store.withWriteLock(() =>
        changedDependencySnapshot.dependencies.length > 0
          ? store.callSiteResolutions?.invalidateChangedDependencies(
              projectId,
              changedDependencySnapshot.dependencies,
            )
          : undefined,
      );
    const persisted = await persistDelta(deps, {
      pathsToRetire,
      filesToParse,
      affectedCallerFilePaths: invalidation?.affectedFilePaths ?? [],
      tierBEntries,
      changedBytes,
      moves: findMoves(
        changedEntries,
        new Map(
          store.files
            .getAllHashes()
            .map(({ filePath, contentHash }) => [filePath, contentHash]),
        ),
        new Map(filesToParse.map(({ file, hash }) => [file, hash])),
      ),
      skipped: skippedOversized.map(({ file }) => file),
      added: changedEntries.flatMap(({ status, file }) =>
        status === ChangedFileStatuses.ADDED ? [file] : [],
      ),
    });
    failures = persisted.failures;
    filesParsed = persisted.filesParsed;
  });

  if (isOvertaken) return continueFromNewer(deps);

  const filesReparsed = filesParsed - failures.length;

  await appendAnalyzeLogLine(workspaceRoot, {
    event: ANALYZE_EVENTS.DELTA_SUMMARY,
    fromSha,
    headSha,
    filesReparsed,
    filesDeleted: toDelete.size,
    filesFailed: failures.length,
    filesSkippedOversized: skippedOversized.length,
    tierBQueued: tierBEntries.length,
  });

  return {
    kind: AnalyzeResultKind.AUTO_DELTA,
    fromSha,
    headSha,
    filesReparsed,
    filesDeleted: toDelete.size,
    filesFailed: failures.length,
    filesSkippedOversized: skippedOversized.length,
    tierBQueued: tierBEntries.length,
  };
}

type DeltaDeps = Parameters<typeof runDeltaIngestion>[0];

/** The graph has moved on: nothing is left to do when it includes this commit already, and
 *  otherwise the update starts from there. Writing the older state would undo the newer one. */
async function continueFromNewer(deps: DeltaDeps): Promise<AutoModeResult> {
  const { workspaceRoot, git, store, headSha } = deps;
  const now = store.meta.get(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA);
  const isIncluded =
    now === headSha ||
    (now !== undefined &&
      (await git.isAncestor(workspaceRoot, headSha, now).catch(() => false)));
  if (now === undefined) return runFullIngestion(deps);
  if (isIncluded) {
    await appendAnalyzeLogLine(workspaceRoot, {
      event: ANALYZE_EVENTS.DELTA_NOOP,
      headSha,
      dirtyWorktree: false,
    });
    return {
      kind: AnalyzeResultKind.AUTO_DELTA_NOOP,
      headSha,
      dirtyWorktree: false,
    };
  }
  return runDeltaIngestion({ ...deps, fromSha: now });
}

async function collectChangedDependencyHashes(
  deps: DeltaDeps,
  changedEntries: ChangedFileEntry[],
): Promise<{
  dependencies: CallSiteResolutionDependency[];
  contentByPath: Map<string, string>;
}> {
  const contentHashByPath = new Map<string, string | null>();
  const contentByPath = new Map<string, string>();

  for (const entry of changedEntries) {
    if (isDocuviaGeneratedPath(entry.file)) continue;
    if (entry.status === ChangedFileStatuses.DELETED) {
      contentHashByPath.set(entry.file, null);
      continue;
    }
    if (entry.status === ChangedFileStatuses.RENAMED && entry.oldFile) {
      if (!isDocuviaGeneratedPath(entry.oldFile)) {
        contentHashByPath.set(entry.oldFile, null);
      }
    }

    const content = await deps.git.readFileAtRef(
      deps.workspaceRoot,
      deps.headSha,
      entry.file,
    );
    if (content !== undefined) contentByPath.set(entry.file, content);
    contentHashByPath.set(
      entry.file,
      content === undefined ? null : hashContent(content),
    );
  }

  return {
    dependencies: [...contentHashByPath]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([filePath, contentHash]) => ({ filePath, contentHash })),
    contentByPath,
  };
}

function hashContent(content: string): string {
  return crypto
    .createHash(HASH_ALGO_SHA256)
    .update(content, UTF8_ENCODING)
    .digest(ENCODING_HEX);
}

async function collectDependentCallerFiles(
  deps: DeltaDeps,
  affectedFilePaths: string[],
  pathsToRetire: ReadonlySet<string>,
  filesToParse: DiscoveredFile[],
): Promise<DiscoveredFile[]> {
  const existingPaths = new Set(filesToParse.map(({ file }) => file));
  const wanted = affectedFilePaths.filter(
    (file) =>
      !existingPaths.has(file) &&
      !pathsToRetire.has(file) &&
      isDiscoverableSourceFile(file),
  );
  if (wanted.length === 0) return [];
  // The hash that `init` stores too; with another one the file counts as changed later (#783).
  const blobHashes = await deps.git.listTrackedFilesWithBlobHash(
    deps.workspaceRoot,
  );
  const additionalFiles: DiscoveredFile[] = [];
  for (const file of wanted) {
    const code = await deps.git.readFileAtRef(
      deps.workspaceRoot,
      deps.headSha,
      file,
    );
    if (code === undefined) continue;
    const blobHash = blobHashes.get(file);
    // Something else can be staged: the index then has another version than the commit.
    const hash =
      blobHash !== undefined && isBlobOf(blobHash, code)
        ? blobHash
        : hashContent(code);
    additionalFiles.push({ file, hash, code });
  }
  return additionalFiles;
}

/** A removed submodule is reported as one path; retire the files the graph has under it. */
function addFilesOfDeletedDirectories(
  store: IGraphStore,
  toDelete: Set<string>,
): void {
  if (toDelete.size === 0) return;
  const known = store.files.getAllHashes().map(({ filePath }) => filePath);
  const files = new Set(known);
  for (const deleted of [...toDelete].filter((path) => !files.has(path))) {
    for (const file of known) {
      if (file.startsWith(`${deleted}/`)) toDelete.add(file);
    }
  }
}

/** Splits a name-status diff into paths whose L2 rows must be dropped (deleted files + renames'
 *  old paths) and discoverable source files to re-parse (§6b: renames are delete + add). */
function partitionChangedEntries(changedEntries: ChangedFileEntry[]): {
  toDelete: Set<string>;
  toReparse: ChangedFileEntry[];
} {
  const toDelete = new Set<string>();
  const toReparse: ChangedFileEntry[] = [];

  for (const entry of changedEntries) {
    if (entry.status === ChangedFileStatuses.DELETED) {
      toDelete.add(entry.file);
      continue;
    }
    if (entry.status === ChangedFileStatuses.RENAMED && entry.oldFile) {
      toDelete.add(entry.oldFile);
    }
    if (!isDiscoverableSourceFile(entry.file)) continue;
    toReparse.push(entry);
  }

  return { toDelete, toReparse };
}

/** Reads each re-parse candidate at `headSha`, applying the same oversize guard `init`'s
 *  discovery uses, and classifies modified files for the Tier B queue and Tier C's
 *  `CONTRACT_CHANGED`-symbol candidates (phase1-decision-integration.md §9b). Also sums each
 *  parsed file's byte size into `changedBytes` — §9m item 1's commit-cap trigger data, collected
 *  here "for free" since `sizeBytes` is already computed for the oversize guard. */
async function collectFilesToParse(
  deps: DeltaDeps,
  toReparse: ChangedFileEntry[],
  changedContentByPath: ReadonlyMap<string, string>,
): Promise<{
  filesToParse: DiscoveredFile[];
  skippedOversized: { file: string; sizeBytes: number }[];
  tierBEntries: TierBQueueEntry[];
  changedBytes: number;
}> {
  const { workspaceRoot, logger, git, headSha } = deps;

  const blobHashes = await git.listTrackedFilesWithBlobHash(workspaceRoot);
  const semanticDiffAnalyzer = docuviaFactory.resolve(
    TOKENS.SemanticDiffAnalyzer,
    { logger },
  );

  const filesToParse: DiscoveredFile[] = [];
  const skippedOversized: { file: string; sizeBytes: number }[] = [];
  const tierBEntries: TierBQueueEntry[] = [];
  let changedBytes = 0;

  for (const entry of toReparse) {
    const content =
      changedContentByPath.get(entry.file) ??
      (await git.readFileAtRef(workspaceRoot, headSha, entry.file));
    if (content === undefined) continue; // gone by the time we read it (rare race) — skip, not fatal

    const sizeBytes = Buffer.byteLength(content, UTF8_ENCODING);
    if (sizeBytes > MAX_FILE_SIZE_BYTES) {
      skippedOversized.push({ file: entry.file, sizeBytes });
      await appendAnalyzeLogLine(workspaceRoot, {
        event: ANALYZE_EVENTS.DELTA_FILE_SKIPPED_OVERSIZED,
        file: entry.file,
        sizeBytes,
      });
      continue;
    }

    // Prefer the git blob sha (matches `FileDiscoveryService`'s own hashing scheme for tracked,
    // clean files); fall back to a content sha256 (mirrors that same service's manual-hash path)
    // for the rare case a just-changed file isn't yet reflected in `listTrackedFilesWithBlobHash`.
    const hash = blobHashes.get(entry.file) ?? hashContent(content);
    filesToParse.push({ file: entry.file, hash, code: content });
    changedBytes += sizeBytes;

    if (await isContractChanged(deps, semanticDiffAnalyzer, entry, content)) {
      tierBEntries.push({ file: entry.file, commitSha: headSha });
    }
  }

  return {
    filesToParse,
    skippedOversized,
    tierBEntries,
    changedBytes,
  };
}

/** Detector classification (§6b) — modified and added files are classified (added files are
 *  diffed against an empty old-content baseline; renamed files have no meaningful "old content"
 *  at this path to diff against, so they're excluded); re-parsing is never gated on the outcome.
 */
async function isContractChanged(
  deps: DeltaDeps,
  semanticDiffAnalyzer: ISemanticDiffAnalyzer,
  entry: ChangedFileEntry,
  newContent: string,
): Promise<boolean> {
  const { workspaceRoot, git, fromSha, headSha } = deps;
  if (
    entry.status !== ChangedFileStatuses.MODIFIED &&
    entry.status !== ChangedFileStatuses.ADDED
  )
    return false;

  // A brand-new file has no prior commit to diff against -- diff it against an empty baseline so
  // every top-level export falls into resolvePruningLevel()'s existing "no matching old node" ->
  // CONTRACT_CHANGED branch, instead of the file being silently excluded from Tier B forever.
  const oldContent =
    entry.status === ChangedFileStatuses.ADDED
      ? ""
      : await git.readFileAtRef(workspaceRoot, fromSha, entry.file);
  if (oldContent === undefined) return false;

  const lineRanges = await git.getChangedLineRanges(
    workspaceRoot,
    fromSha,
    headSha,
    entry.file,
  );
  if (lineRanges.length === 0) return false;

  const findings = await semanticDiffAnalyzer.analyzeFile({
    filePath: entry.file,
    oldContent,
    newContent,
    changedLineRanges: lineRanges,
  });
  return findings.some((f) => f.pruningLevel === 1);
}

/** Retires deleted, renamed-old, oversized, and parse-failed paths (`retirePath`), re-parses +
 *  persists the changed files via the shared `runParseAndPersist` phase helper, appends the Tier
 *  B/C queues, advances the Tier B commit-cap's cumulative-bytes accumulator (§9m item 1), and
 *  stamps the last-ingested source sha. Returns the parse failures. */
async function persistDelta(
  deps: DeltaDeps,
  work: {
    pathsToRetire: Set<string>;
    filesToParse: DiscoveredFile[];
    affectedCallerFilePaths: string[];
    tierBEntries: TierBQueueEntry[];
    changedBytes: number;
    moves: Moves;
    added: string[];
    /** Too large to be read. */
    skipped: string[];
  },
): Promise<{ failures: AstParseFailure[]; filesParsed: number }> {
  const filesToPersist = await prepareDeltaFiles(deps, work);
  const isInterrupted = await markStarted(deps.store);
  const relink: RelinkOptions = {
    store: deps.store,
    projectId: deps.projectId,
    isInterrupted,
    readVersions: (file) => readVersions(deps, file),
  };
  const changed = [
    ...work.pathsToRetire,
    ...filesToPersist.map(({ file }) => file),
  ];
  let affectedCallers = rememberCallers(relink, changed);
  const forgetCallsBehind = rememberDeclarations(relink, changed);
  // A file that is too large has no names, so the names of the project are not complete.
  if (work.skipped.some(isScript)) forgetProofNames(deps);
  const deleted = readDeclarations(
    deps.store.graph,
    [...work.pathsToRetire].filter((file) => !work.moves.has(file)),
  );
  await moveDecisions(deps.store, work.moves);
  await retireDeltaPaths(deps, work.pathsToRetire);
  const { failures, callResolutionByFile = {} } = await parseDeltaFiles(
    deps,
    filesToPersist,
    work.pathsToRetire,
  );
  await moveDecisions(
    deps.store,
    pairByDeclarations(deleted, readDeclarations(deps.store.graph, work.added)),
  );
  // A caller can itself pass on names to further files. Ends, because no file is parsed twice.
  for (;;) {
    const callers = await collectDependentCallerFiles(
      deps,
      await affectedCallers(),
      work.pathsToRetire,
      filesToPersist,
    );
    if (callers.length === 0) break;
    affectedCallers = rememberCallers(
      { ...relink, isInterrupted: false },
      callers.map(({ file }) => file),
    );
    const relinked = await parseDeltaFiles(deps, callers, new Set());
    failures.push(...relinked.failures);
    filesToPersist.push(...callers);
    Object.assign(callResolutionByFile, relinked.callResolutionByFile);
  }
  await forgetCallsBehind();
  await recordDeltaCallResolution(
    deps,
    work.pathsToRetire,
    filesToPersist,
    callResolutionByFile,
  );
  await commitDeltaMetadata(deps, work, failures);
  return { failures, filesParsed: filesToPersist.length };
}

async function moveDecisions(store: IGraphStore, moves: Moves): Promise<void> {
  if (moves.size === 0) return;
  await store.withWriteLock(() => {
    store.l3?.renameSourceFiles?.(moves);
    store.l3?.reattachDetached?.();
  });
}

/** Marks the update as started, and tells whether the last one did not reach its end. */
async function markStarted(store: IGraphStore): Promise<boolean> {
  const key = GitConstants.META_KEY_UPDATE_STARTED;
  const isInterrupted = store.meta.get(key) === "true";
  await store.withWriteLock(() => store.meta.set(key, "true"));
  return isInterrupted;
}

async function readVersions(deps: DeltaDeps, file: string): Promise<string[]> {
  const versions = await Promise.all(
    [deps.fromSha, deps.headSha].map((sha) =>
      deps.git.readFileAtRef(deps.workspaceRoot, sha, file),
    ),
  );
  return versions.filter((text) => text !== undefined);
}

async function prepareDeltaFiles(
  deps: DeltaDeps,
  work: {
    pathsToRetire: Set<string>;
    filesToParse: DiscoveredFile[];
    affectedCallerFilePaths: string[];
  },
): Promise<DiscoveredFile[]> {
  const { pathsToRetire, filesToParse, affectedCallerFilePaths } = work;
  const dependentCallerFiles = await collectDependentCallerFiles(
    deps,
    affectedCallerFilePaths,
    pathsToRetire,
    filesToParse,
  );
  return [...filesToParse, ...dependentCallerFiles];
}

async function retireDeltaPaths(
  deps: DeltaDeps,
  pathsToRetire: Set<string>,
): Promise<void> {
  if (pathsToRetire.size === 0) return;
  const { store, projectId } = deps;
  await store.withWriteLock(() => {
    for (const file of pathsToRetire) retirePath(store, projectId, file);
    // A waiting entry would write a row for the file again.
    removeTierBQueueEntriesForFiles(store, pathsToRetire);
  });
}

async function parseDeltaFiles(
  deps: DeltaDeps,
  filesToPersist: DiscoveredFile[],
  pathsToRetire: Set<string>,
): Promise<{
  failures: AstParseFailure[];
  callResolutionByFile?: Record<string, CallResolutionStats>;
}> {
  const { workspaceRoot, logger, store, projectId } = deps;
  if (filesToPersist.length === 0) {
    if (pathsToRetire.size > 0) {
      // Refresh #393 evidence against the remaining tracked files on retirement-only deltas.
      await docuviaFactory.resolve(TOKENS.GraphPersister).persist({
        store,
        workspaceRoot,
        projectId,
        parsedResults: [],
        tags: [],
      });
    }
    return { failures: [] };
  }

  const astProcessor = docuviaFactory.resolve(TOKENS.AstProcessor, { logger });
  const graphPersister = docuviaFactory.resolve(TOKENS.GraphPersister);
  const result = await runParseAndPersist({
    astProcessor,
    graphPersister: {
      persist: async (input) => {
        const read = new Set(input.parsedResults.map(({ file }) => file));
        if (
          filesToPersist.some(({ file }) => isScript(file) && !read.has(file))
        )
          forgetProofNames(deps);
        return graphPersister.persist({
          ...input,
          ...(await collectProofInputs(
            deps,
            astProcessor,
            graphPersister,
            input.parsedResults,
          )),
        });
      },
    },
    store,
    workspaceRoot,
    projectId,
    filesToParse: filesToPersist,
    // Already logged (analyze.delta.file_skipped_oversized) while collecting source changes.
    skippedOversized: [],
    tags: new Set(),
    appendLogLine: appendAnalyzeLogLine,
    logEvents: {
      parseFailure: ANALYZE_EVENTS.DELTA_PARSE_FAILURE,
      fileSkippedOversized: ANALYZE_EVENTS.DELTA_FILE_SKIPPED_OVERSIZED,
    },
  });
  return {
    failures: result.failures,
    callResolutionByFile: result.callResolutionByFile,
  };
}

// Bound both the number of retained syntax trees and the text sent to workers.
const MISSING_PROOF_INVENTORY = "missing_full_inventory";
const MAX_PROOF_FILES = 128;
const MAX_PROOF_BYTES = 1024 * 1024;

/** For a script file that cannot be read: the names of the project are then not complete. */
export function forgetProofNames({
  store,
  projectId,
}: Pick<DeltaDeps, "store" | "projectId">): void {
  const prefix = docuviaFactory.resolve(
    TOKENS.GraphPersister,
  ).proofInventoryKeyPrefix;
  if (prefix) store.meta.delete?.(prefix + projectId);
}

function hasProofInventory(deps: DeltaDeps, persister: IGraphPersister) {
  const prefix = persister.proofInventoryKeyPrefix;
  return !prefix || Boolean(deps.store.meta.get(prefix + deps.projectId));
}

async function collectProofInputs(
  deps: DeltaDeps,
  processor: IAstProcessor,
  persister: IGraphPersister,
  callers: ParsedAstFileResult[],
) {
  const scripts = callers.filter(({ file }) => isScript(file));
  if (!scripts.length) return {};
  const repo = deps.store.callSiteResolutions;
  const dependencies = persister.proofDependencies;
  if (!repo || !dependencies) return {};
  const seen = new Set(callers.map(({ file }) => file));
  let bytes = 0;
  const skipped = async (reason?: string) => {
    await appendAnalyzeLogLine(deps.workspaceRoot, {
      event: ANALYZE_EVENTS.DELTA_PROOFS_SKIPPED,
      reason,
      files: seen.size,
      bytes,
      maxFiles: MAX_PROOF_FILES,
      maxBytes: MAX_PROOF_BYTES,
    });
    await noteUnproven(deps.store, scripts, true);
    return {};
  };
  if (!hasProofInventory(deps, persister))
    return skipped(MISSING_PROOF_INVENTORY);
  const paths = new Set(
    deps.store.files
      .getAllHashes()
      .map(({ filePath }) => filePath)
      .concat([...seen]),
  );
  const proofPaths = [...paths];
  const proofInputs: ParsedAstFileResult[] = [];
  let pending = scripts;
  const recorded = scripts.flatMap(({ file }) =>
    repo
      .getForFile(deps.projectId, file)
      .flatMap((row) => row.dependencies.map((dep) => dep.filePath)),
  );
  for (;;) {
    const files = proofFiles(
      pending,
      recorded.splice(0),
      dependencies,
      proofPaths,
      paths,
      seen,
    );
    if (seen.size > MAX_PROOF_FILES) return skipped();
    if (!files.length) {
      await noteUnproven(deps.store, scripts, false);
      return { proofInputs, proofPaths };
    }
    const inputs = await readProofFiles(deps, files);
    bytes += inputs.reduce(
      (total, { code }) => total + Buffer.byteLength(code, UTF8_ENCODING),
      0,
    );
    if (bytes > MAX_PROOF_BYTES) return skipped();
    const result = await processor.processFiles(deps.workspaceRoot, inputs);
    if (result.parsed.length !== files.length) return skipped();
    pending = result.parsed;
    proofInputs.push(...pending);
  }
}

/** `status` and `impact` say that calls of these files may be missing (#815). */
async function noteUnproven(
  store: IGraphStore,
  scripts: ParsedAstFileResult[],
  isUnproven: boolean,
): Promise<void> {
  const known = readUnprovenFiles(store);
  const files = new Set(known);
  for (const { file } of scripts) {
    if (isUnproven) files.add(file);
    else files.delete(file);
  }
  if (!isUnproven && files.size === known.length) return;
  await store.withWriteLock(() =>
    store.meta.set(
      GitConstants.META_KEY_CALLS_NOT_PROVEN,
      JSON.stringify([...files]),
    ),
  );
}

/** Only read, never stored, so their hash in Git is not needed. */
async function readProofFiles(
  { git, workspaceRoot, headSha }: DeltaDeps,
  files: string[],
): Promise<DiscoveredFile[]> {
  const found: DiscoveredFile[] = [];
  for (const file of files) {
    const code = await git.readFileAtRef(workspaceRoot, headSha, file);
    if (code !== undefined) found.push({ file, hash: hashContent(code), code });
  }
  return found;
}

function proofFiles(
  pending: ParsedAstFileResult[],
  recorded: string[],
  dependencies: NonNullable<IGraphPersister["proofDependencies"]>,
  proofPaths: string[],
  paths: Set<string>,
  seen: Set<string>,
) {
  const wanted = new Set(recorded);
  for (const source of pending) {
    for (const path of dependencies(source, proofPaths)) wanted.add(path);
  }
  const files = [...wanted].filter(
    (file) => paths.has(file) && !seen.has(file) && isScript(file),
  );
  for (const file of files) seen.add(file);
  return files;
}

async function recordDeltaCallResolution(
  deps: DeltaDeps,
  pathsToRetire: Set<string>,
  filesToPersist: DiscoveredFile[],
  callResolutionByFile: Record<string, CallResolutionStats> | undefined,
): Promise<void> {
  if (filesToPersist.length === 0 && pathsToRetire.size === 0) return;
  const { workspaceRoot, store } = deps;
  const deltaCallResolution = callResolutionByFile ?? {};
  mergeDeltaCallResolution(
    store,
    deltaCallResolution,
    filesToPersist.map(({ file }) => file),
    pathsToRetire,
  );
  const totals = aggregateCallResolution(deltaCallResolution);
  await appendAnalyzeLogLine(workspaceRoot, {
    event: ANALYZE_EVENTS.DELTA_CALL_RESOLUTION,
    ...totals,
    files: Object.keys(deltaCallResolution).length,
  });
}

async function commitDeltaMetadata(
  deps: DeltaDeps,
  work: {
    tierBEntries: TierBQueueEntry[];
    changedBytes: number;
  },
  failures: AstParseFailure[],
): Promise<void> {
  const { store, projectId, headSha } = deps;
  const failedPaths = new Set(failures.map(({ file }) => file));
  await store.withWriteLock(() => {
    for (const file of failedPaths) retirePath(store, projectId, file);
    if (work.tierBEntries.length > 0) {
      appendTierBQueueEntries(store, work.tierBEntries);
    }
    removeTierBQueueEntriesForFiles(store, failedPaths);
    if (work.changedBytes > 0) {
      const priorBytes = Number(
        store.meta.get(GitConstants.META_KEY_TIER_B_CHANGED_BYTES) ?? 0,
      );
      store.meta.set(
        GitConstants.META_KEY_TIER_B_CHANGED_BYTES,
        String(priorBytes + work.changedBytes),
      );
    }
    store.meta.set(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA, headSha);
    store.meta.set(GitConstants.META_KEY_UPDATE_STARTED, "false");
  });
}

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  ChangedFileStatuses,
  DOCUVIA_DIR_NAME,
  docuviaFactory,
  GitConstants,
  isDiscoverableSourceFile,
  MAX_FILE_SIZE_BYTES,
  TOKENS,
  UTF8_ENCODING,
  createNoopLogger,
  type ChangedFileEntry,
  type IGitProvider,
  type IGraphStore,
  type IKnowledgeGitService,
  type ILogger,
  type UncommittedNotIncluded,
} from "@workspace/contracts";
import { resolveDbPath } from "./resolve-db-path.js";
import { isNodeKeyFormatStale } from "../workflows/analyze/node-key-format-guard.js";
import { AnalyzeResultKind } from "../workflows/analyze/analyze-result.js";
import {
  forgetProofNames,
  runDeltaIngestion,
} from "../workflows/analyze/run-delta-ingestion.js";
import { isScript } from "../workflows/analyze/relink-callers.js";

const WORKTREE_DIR_NAME = "worktree";
/** Stands for the files on disk where the ingestion expects a commit. */
const WORKTREE_REF = "worktree";
/** shortcut: with more changed files than this a query would wait too long, so the committed graph
 *  answers; raise it when parsing is faster. */
const MAX_CHANGED_FILES = 1000;
/** One copy is built at a time; another query waits for it instead of building its own. */
const BUILD_LOCK_FILE_NAME = "build.lock";
const FAILED_SUFFIX = ".failed";
const LOCK_IS_OLD_AFTER_MS = 60_000;
const MAX_WAIT_FOR_BUILD_MS = 120_000;

/** The changed files with their content, read once so that the name of a copy matches what is in
 *  it. */
interface Changes {
  entries: ChangedFileEntry[];
  contentByFile: ReadonlyMap<string, string>;
  fingerprint: string;
  fromSha: string;
  /** A changed script file is too large to be read. */
  hasTooLarge: boolean;
}

const BUILD_FAILED = "The graph of the working tree could not be built";

export interface WorktreeGraph {
  store?: IGraphStore;
  /** What an answer from `local.db` does not know. */
  missing?: UncommittedNotIncluded;
}

/**
 * The graph of what is on disk now: `HEAD` plus uncommitted edits, new files, and commits inside a
 * submodule that the superproject does not record yet.
 *
 * It is a disposable copy. `local.db` keeps describing commits only, because that is what gets
 * shared (PLAT-007). The copy is reused until a changed file or `local.db` changes.
 *
 * There is no `store` when nothing changed, when it cannot be built completely, or when only the last
 * commit has `target`: a deleted symbol still shows the callers it breaks. `local.db` then answers,
 * and `missing` says what the answer leaves out.
 *
 * Building takes seconds after a large change. With `isQuick` only a copy that exists is used.
 */
export async function openWorktreeGraph(
  workspaceRoot: string,
  target: string,
  logger: ILogger,
  isQuick = false,
): Promise<WorktreeGraph> {
  try {
    if (!docuviaFactory.has(TOKENS.GitProvider)) return {};
    const git = docuviaFactory.resolve(TOKENS.GitProvider);
    const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
    const base = await openStore({
      dbPath: resolveDbPath(workspaceRoot),
      readonly: true,
    });
    try {
      const { dbPath, missing } = await prepare(
        workspaceRoot,
        base,
        git,
        logger,
        isQuick,
      );
      if (!dbPath) return { missing };
      const store = await openStore({ dbPath, readonly: true });
      if (hasExactly(store, target) || !hasExactly(base, target))
        return { store };
      await store.close();
      return {};
    } finally {
      await base.close();
    }
  } catch (error) {
    logger.debug(BUILD_FAILED, { error });
    return {};
  }
}

/** Names are also matched in part, so `load` would find `reload` once `load` is deleted. */
function hasExactly(store: IGraphStore, target: string): boolean {
  return store.graph.findNodeByName(target)?.name === target;
}

/** The path of an up-to-date copy, built when there is none. */
async function prepare(
  workspaceRoot: string,
  base: IGraphStore,
  git: IGitProvider,
  logger: ILogger,
  isQuick: boolean,
): Promise<{ dbPath?: string; missing?: UncommittedNotIncluded }> {
  const fromSha = base.meta.get(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA);
  const project = base.projects.getFirst();
  if (!fromSha || !project || !base.copyTo || isNodeKeyFormatStale(base)) {
    return {};
  }
  // A graph behind HEAD is reported as stale (#508); a copy must not hide that.
  if ((await git.getHeadSha(workspaceRoot)) !== fromSha) return {};
  const changes = await readChanges(workspaceRoot, git, fromSha);
  if (!changes) return {};
  if (typeof changes === "number") {
    return { missing: { changedFiles: changes, needsBuild: false } };
  }
  return findOrBuild(
    workspaceRoot,
    base,
    git,
    project.id,
    changes,
    logger,
    isQuick,
  );
}

async function findOrBuild(
  workspaceRoot: string,
  base: IGraphStore,
  git: IGitProvider,
  projectId: number,
  changes: Changes,
  logger: ILogger,
  isQuick: boolean,
): Promise<{ dbPath?: string; missing?: UncommittedNotIncluded }> {
  const directory = path.join(
    workspaceRoot,
    DOCUVIA_DIR_NAME,
    WORKTREE_DIR_NAME,
  );
  const target = path.join(directory, `${changes.fingerprint}.db`);
  if (await exists(target)) return { dbPath: target };

  const changedFiles = changes.entries.length;
  const lock = path.join(directory, BUILD_LOCK_FILE_NAME);
  // Otherwise every quick query would start a build that fails again.
  const failed = path.join(directory, `${changes.fingerprint}${FAILED_SUFFIX}`);
  if (isQuick) {
    const needsBuild = !(await isHeld(lock)) && !(await exists(failed));
    return { missing: { changedFiles, needsBuild } };
  }
  try {
    await fs.mkdir(directory, { recursive: true });
    const acquire = docuviaFactory.resolve(TOKENS.ProcessLock);
    const held = await acquire(lock, { maxWaitMs: MAX_WAIT_FOR_BUILD_MS });
    try {
      // The one that was waited for may have built this copy.
      if (!(await exists(target))) {
        await build(workspaceRoot, base, git, projectId, changes, target);
      }
    } finally {
      await held.release();
    }
    return { dbPath: target };
  } catch (error) {
    // For example in a sandbox that may only read (#825).
    logger.debug(BUILD_FAILED, { error });
    await fs.writeFile(failed, "").catch(() => undefined);
    return { missing: { changedFiles, needsBuild: false } };
  }
}

/** Its holder touches the lock file every 10 s. A stopped one leaves it, and the next build takes it
 *  over. */
async function isHeld(lock: string): Promise<boolean> {
  const stat = await fs.stat(lock).catch(() => undefined);
  return stat !== undefined && Date.now() - stat.mtimeMs < LOCK_IS_OLD_AFTER_MS;
}

/** Under the lock. */
async function build(
  workspaceRoot: string,
  base: IGraphStore,
  git: IGitProvider,
  projectId: number,
  changes: Changes,
  target: string,
): Promise<void> {
  const directory = path.dirname(target);
  await removeInterruptedBuilds(directory);
  const building = path.join(directory, `${crypto.randomUUID()}.tmp`);
  try {
    await base.copyTo!(building);
    await ingest(
      workspaceRoot,
      building,
      git,
      projectId,
      changes.fromSha,
      changes,
    );
    await fs.rename(building, target);
  } finally {
    await removeDatabase(building);
  }
  await removeOlderCopies(directory, path.basename(target));
}

/** Each is as large as the graph. Only the holder of the lock builds, so none is in use (#824). */
async function removeInterruptedBuilds(directory: string): Promise<void> {
  const files = await fs.readdir(directory);
  await Promise.all(
    files
      .filter((file) => file.endsWith(".tmp") || file.endsWith(FAILED_SUFFIX))
      .map((file) => removeDatabase(path.join(directory, file))),
  );
}

/** Only how many there are, when they are too many or cannot be read. */
async function readChanges(
  workspaceRoot: string,
  git: IGitProvider,
  fromSha: string,
): Promise<Changes | number | undefined> {
  const all = await listChanges(workspaceRoot, git, fromSha);
  const sources = new Set(all.filter(isSource));
  if (all.some(isUnreadable) || sources.size > MAX_CHANGED_FILES) {
    return all.length;
  }

  const hash = crypto.createHash("sha256");
  hash.update(JSON.stringify([fromSha, await databaseState(workspaceRoot)]));
  const entries: ChangedFileEntry[] = [];
  const contentByFile = new Map<string, string>();
  let hasTooLarge = false;
  for (const entry of all) {
    hash.update(JSON.stringify(entry));
    if (!sources.has(entry)) {
      // A removed submodule holds source files; a changed `go.mod` or `tsconfig.json` moves calls.
      if (entry.unreadable) entries.push(entry);
      hash.update(await fileState(workspaceRoot, entry.file));
      continue;
    }
    const content = await readSource(workspaceRoot, entry);
    hash.update(JSON.stringify(content ?? null));
    if (content === undefined) {
      hasTooLarge ||= await isLargeScript(workspaceRoot, entry.file);
      entries.push(...asDeleted(entry));
    } else {
      entries.push(entry);
      contentByFile.set(entry.file, content);
    }
  }
  if (entries.length === 0) return undefined;
  return {
    entries,
    contentByFile,
    fingerprint: hash.digest("hex"),
    fromSha,
    hasTooLarge,
  };
}

function isSource({ file, oldFile }: ChangedFileEntry): boolean {
  return (
    isDiscoverableSourceFile(file) ||
    (oldFile !== undefined && isDiscoverableSourceFile(oldFile))
  );
}

/** A submodule whose changes cannot be read; a removed one needs no reading. */
function isUnreadable({ unreadable, status }: ChangedFileEntry): boolean {
  return unreadable === true && status !== ChangedFileStatuses.DELETED;
}

function asDeleted({ file, oldFile }: ChangedFileEntry): ChangedFileEntry[] {
  return [file, ...(oldFile ? [oldFile] : [])].map((path) => ({
    file: path,
    status: ChangedFileStatuses.DELETED,
  }));
}

async function listChanges(
  workspaceRoot: string,
  git: IGitProvider,
  fromSha: string,
): Promise<ChangedFileEntry[]> {
  const tracked = await git.getChangedFilesSince(workspaceRoot, fromSha);
  const byFile = new Map(tracked.map((entry) => [entry.file, entry]));
  for (const file of await git.listUntrackedFiles(workspaceRoot)) {
    if (file.startsWith(`${DOCUVIA_DIR_NAME}/`)) continue;
    // `git rm` and then written again: it is there.
    const status = byFile.has(file)
      ? ChangedFileStatuses.MODIFIED
      : ChangedFileStatuses.ADDED;
    byFile.set(file, { file, status });
  }
  return [...byFile.values()];
}

/** Changes whenever `local.db` does. */
async function databaseState(workspaceRoot: string): Promise<number[]> {
  const dbPath = resolveDbPath(workspaceRoot);
  const { mtimeMs, size } = await fs.stat(dbPath);
  const wal = await fs.stat(`${dbPath}-wal`).catch(() => undefined);
  return [mtimeMs, size, wal?.size ?? 0];
}

/** What a commit of the file would add to the graph; undefined for nothing: the file is gone, too
 *  large, or a link. A file that cannot be read throws, so that no incomplete copy is made. */
async function readSource(
  workspaceRoot: string,
  { file, status }: ChangedFileEntry,
): Promise<string | undefined> {
  if (status === ChangedFileStatuses.DELETED) return undefined;
  const stat = await lstat(workspaceRoot, file);
  if (!stat?.isFile() || stat.size > MAX_FILE_SIZE_BYTES) return undefined;
  return fs.readFile(path.join(workspaceRoot, file), UTF8_ENCODING);
}

async function isLargeScript(root: string, file: string): Promise<boolean> {
  if (!isScript(file)) return false;
  const stat = await lstat(root, file);
  return Boolean(stat?.isFile() && stat.size > MAX_FILE_SIZE_BYTES);
}

async function fileState(root: string, file: string): Promise<string> {
  const stat = await lstat(root, file);
  return JSON.stringify([stat?.mtimeMs, stat?.size]);
}

async function lstat(workspaceRoot: string, file: string) {
  try {
    return await fs.lstat(path.join(workspaceRoot, file));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function ingest(
  workspaceRoot: string,
  dbPath: string,
  git: IGitProvider,
  projectId: number,
  fromSha: string,
  changes: Changes,
): Promise<void> {
  const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
  const store = await openStore({ dbPath, readonly: false });
  try {
    // `local.db` can be replaced while it is copied. The ingestion would then rebuild and publish
    // everything, which must never happen with uncommitted files.
    if (
      isNodeKeyFormatStale(store) ||
      store.meta.get(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA) !== fromSha
    ) {
      throw new Error("The graph changed while it was copied");
    }
    if (changes.hasTooLarge) forgetProofNames({ store, projectId });
    const result = await runDeltaIngestion({
      workspaceRoot,
      logger: createNoopLogger(),
      store,
      git: readingFromDisk(git, changes),
      // The copy is private to this run, so there is nothing to lock.
      knowledgeGit: {
        runUnderKnowledgeLock: (_cwd, run) => run(),
      } as Pick<
        IKnowledgeGitService,
        "runUnderKnowledgeLock"
      > as IKnowledgeGitService,
      projectId,
      fromSha,
      headSha: WORKTREE_REF,
    });
    if (
      result.kind !== AnalyzeResultKind.AUTO_DELTA ||
      result.filesFailed > 0
    ) {
      throw new Error("Not every changed file could be parsed");
    }
    store.meta.set(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA, fromSha);
  } finally {
    await store.close();
  }
}

/** The git provider, answering for `WORKTREE_REF` with the files on disk. */
function readingFromDisk(git: IGitProvider, changes: Changes): IGitProvider {
  const overrides: Partial<IGitProvider> = {
    isAncestor: async () => true,
    getChangedFilesSince: async () => changes.entries,
    // Files that did not change are the same in the commit.
    readFileAtRef: async (cwd, ref, file) =>
      ref === WORKTREE_REF
        ? (changes.contentByFile.get(file) ??
          git.readFileAtRef(cwd, changes.fromSha, file))
        : git.readFileAtRef(cwd, ref, file),
    // These only choose work for later background analysis, which a copy never runs.
    getChangedLineRanges: async () => [],
    getCommitLog: async () => [],
  };
  return new Proxy(git, {
    get(target, key) {
      const value: unknown =
        Reflect.get(overrides, key) ?? Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function exists(file: string): Promise<boolean> {
  return fs.access(file).then(
    () => true,
    () => false,
  );
}

async function removeDatabase(file: string): Promise<void> {
  await Promise.all(
    ["", "-wal", "-shm"].map((suffix) =>
      fs.rm(`${file}${suffix}`, { force: true }).catch(() => undefined),
    ),
  );
}

/** Keeps the newest other copy: a query running at the same time may be about to open it. Windows
 *  refuses to remove one that is open, and a later run removes it. */
async function removeOlderCopies(
  directory: string,
  current: string,
): Promise<void> {
  const copies: Array<{ file: string; mtimeMs: number }> = [];
  for (const file of await fs.readdir(directory)) {
    const stat = await lstat(directory, file).catch(() => undefined);
    if (!stat || file === current) continue;
    if (file.endsWith(".db")) copies.push({ file, mtimeMs: stat.mtimeMs });
  }
  copies.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const { file } of copies.slice(1)) {
    await removeDatabase(path.join(directory, file));
  }
}

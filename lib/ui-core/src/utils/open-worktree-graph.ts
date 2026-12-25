import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  ChangedFileStatuses,
  DOCUVIA_DIR_NAME,
  docuviaFactory,
  GitConstants,
  isDiscoverableSourceFile,
  TOKENS,
  UTF8_ENCODING,
  createNoopLogger,
  type ChangedFileEntry,
  type IGitProvider,
  type IGraphStore,
  type IKnowledgeGitService,
  type ILogger,
} from "@workspace/contracts";
import { resolveDbPath } from "./resolve-db-path.js";
import { isNodeKeyFormatStale } from "../workflows/analyze/node-key-format-guard.js";
import { runDeltaIngestion } from "../workflows/analyze/run-delta-ingestion.js";

const WORKTREE_DIR_NAME = "worktree";
/** Stands for the files on disk where the ingestion expects a commit. */
const WORKTREE_REF = "worktree";
/** shortcut: with more changed files than this a query would wait too long, so the committed graph
 *  answers; raise it when parsing is faster. */
const MAX_CHANGED_FILES = 1000;
const ABANDONED_AFTER_MS = 10 * 60 * 1000;

/**
 * The graph of what is on disk now: `HEAD` plus uncommitted edits, new files, and commits inside a
 * submodule that the superproject does not record yet.
 *
 * It is a disposable copy. `local.db` keeps describing commits only, because that is what gets
 * shared (PLAT-007). The copy is reused until a changed file or `local.db` changes.
 *
 * Returns undefined when nothing changed, or when it cannot be built; `local.db` then answers.
 */
export async function openWorktreeGraph(
  workspaceRoot: string,
  logger: ILogger,
): Promise<IGraphStore | undefined> {
  try {
    if (!docuviaFactory.has(TOKENS.GitProvider)) return undefined;
    const git = docuviaFactory.resolve(TOKENS.GitProvider);
    const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
    const base = await openStore({
      dbPath: resolveDbPath(workspaceRoot),
      readonly: true,
    });
    try {
      const dbPath = await prepare(workspaceRoot, base, git);
      return dbPath ? await openStore({ dbPath, readonly: true }) : undefined;
    } finally {
      await base.close();
    }
  } catch (error) {
    logger.debug("The graph of the working tree could not be built", { error });
    return undefined;
  }
}

/** The path of an up-to-date copy, built when there is none. */
async function prepare(
  workspaceRoot: string,
  base: IGraphStore,
  git: IGitProvider,
): Promise<string | undefined> {
  const fromSha = base.meta.get(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA);
  const project = base.projects.getFirst();
  if (!fromSha || !project || !base.copyTo || isNodeKeyFormatStale(base)) {
    return undefined;
  }
  // A graph behind HEAD is reported as stale (#508); a copy must not hide that.
  if ((await git.getHeadSha(workspaceRoot)) !== fromSha) return undefined;
  const changes = await listChanges(workspaceRoot, git, fromSha);
  if (changes.length === 0 || changes.length > MAX_CHANGED_FILES) {
    return undefined;
  }

  const directory = path.join(
    workspaceRoot,
    DOCUVIA_DIR_NAME,
    WORKTREE_DIR_NAME,
  );
  const name = `${await fingerprint(workspaceRoot, fromSha, changes)}.db`;
  const target = path.join(directory, name);
  if (await exists(target)) return target;

  await fs.mkdir(directory, { recursive: true });
  const building = path.join(directory, `${crypto.randomUUID()}.tmp`);
  try {
    await base.copyTo(building);
    await ingest(workspaceRoot, building, git, project.id, fromSha, changes);
    await fs.rename(building, target);
  } finally {
    await removeDatabase(building);
  }
  await removeOlderCopies(directory, name);
  return target;
}

async function listChanges(
  workspaceRoot: string,
  git: IGitProvider,
  fromSha: string,
): Promise<ChangedFileEntry[]> {
  const tracked = await git.getChangedFilesSince(workspaceRoot, fromSha);
  const byFile = new Map(tracked.map((entry) => [entry.file, entry]));
  for (const file of await git.listUntrackedFiles(workspaceRoot)) {
    if (!byFile.has(file)) {
      byFile.set(file, { file, status: ChangedFileStatuses.ADDED });
    }
  }
  // An unreadable submodule is kept, so that the ingestion refuses instead of skipping it.
  return [...byFile.values()].filter(
    ({ file, oldFile, unreadable }) =>
      unreadable ||
      isDiscoverableSourceFile(file) ||
      (oldFile !== undefined && isDiscoverableSourceFile(oldFile)),
  );
}

async function fingerprint(
  workspaceRoot: string,
  fromSha: string,
  changes: readonly ChangedFileEntry[],
): Promise<string> {
  const hash = crypto.createHash("sha256");
  const dbPath = resolveDbPath(workspaceRoot);
  const { mtimeMs, size } = await fs.stat(dbPath);
  const wal = await fs.stat(`${dbPath}-wal`).catch(() => undefined);
  hash.update(JSON.stringify([fromSha, mtimeMs, size, wal?.size ?? 0]));
  for (const { file, oldFile, status } of changes) {
    const content = await readFromDisk(workspaceRoot, file);
    hash.update(JSON.stringify([status, file, oldFile, content?.length]));
    hash.update(content ?? "");
  }
  return hash.digest("hex");
}

async function ingest(
  workspaceRoot: string,
  dbPath: string,
  git: IGitProvider,
  projectId: number,
  fromSha: string,
  changes: ChangedFileEntry[],
): Promise<void> {
  const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
  const store = await openStore({ dbPath, readonly: false });
  try {
    await runDeltaIngestion({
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
    store.meta.set(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA, fromSha);
  } finally {
    await store.close();
  }
}

/** The git provider, answering for `WORKTREE_REF` with the files on disk. */
function readingFromDisk(
  git: IGitProvider,
  changes: ChangedFileEntry[],
): IGitProvider {
  const overrides: Partial<IGitProvider> = {
    isAncestor: async () => true,
    getChangedFilesSince: async () => changes,
    readFileAtRef: (cwd, ref, file) =>
      ref === WORKTREE_REF
        ? readFromDisk(cwd, file)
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

async function readFromDisk(
  workspaceRoot: string,
  file: string,
): Promise<string | undefined> {
  return fs
    .readFile(path.join(workspaceRoot, file), UTF8_ENCODING)
    .catch(() => undefined);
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

/** Another query may still read an older copy; Windows then refuses, and a later run removes it. */
async function removeOlderCopies(
  directory: string,
  current: string,
): Promise<void> {
  const isOutdated = async (file: string) => {
    if (file.endsWith(".db")) return file !== current;
    if (!file.endsWith(".tmp")) return false;
    // Left by a run that was stopped; a recent one may still be in use.
    const { mtimeMs } = await fs.stat(path.join(directory, file));
    return Date.now() - mtimeMs > ABANDONED_AFTER_MS;
  };
  for (const file of await fs.readdir(directory)) {
    if (await isOutdated(file).catch(() => false)) {
      await removeDatabase(path.join(directory, file));
    }
  }
}

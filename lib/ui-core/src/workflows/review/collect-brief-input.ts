import fs from "node:fs/promises";
import path from "node:path";
import {
  GitConstants,
  UTF8_ENCODING,
  type ChangedFileEntry,
  type DecisionBriefInput,
  type FileSides,
  type IGitProvider,
  type IGraphStore,
} from "@workspace/contracts";

const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const MANIFEST = "package.json";
const NATIVE_MANIFEST = /(?:^|\/)(?:go\.mod|Cargo\.toml)$/;
const MIGRATION =
  /(?:^|\/)migrations?\/(?:.*\/)?[^/]+\.(?:sql|[cm]?[jt]s|py|rb|go|php|java|kt|cs)$/;
const SOURCE = /\.[cm]?[jt]sx?$/;
const TEST_FOLDER = /(?:^|\/)(?:tests?|__tests__|fixtures)\//;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const isTest = (file: string) => TEST_FOLDER.test(file) || TEST_FILE.test(file);
const DOCUMENT = /\.mdx?$/i;
/** Documents that record the past are right to name what no longer exists. */
const HISTORY = /(?:^|\/)(?:changelog[^/]*|adrs?\/.*)$/i;
const README = /(?:^|\/)readme[^/]*$/i;
const READ_BATCH = 32;
/** All of these are held in memory at once. */
const MAX_FILES = 5_000;
/** Larger files are generated or bundled, not written by hand. */
const MAX_FILE_BYTES = 1_000_000;

type Git = Pick<
  IGitProvider,
  "readFileAtRef" | "listTrackedFilesWithBlobHash" | "listModifiedFiles"
>;

export interface BriefComparison {
  /** Commit the changes are measured from. */
  baseSha: string | null;
  /** Reviewed commit, or `null` for the working tree. */
  headSha: string | null;
  changes: ChangedFileEntry[];
}

/** Names a published package installs on the user's path. */
function executablesOf(manifest: string | undefined): string[] {
  try {
    const {
      name,
      bin,
      private: isPrivate,
    } = JSON.parse(manifest ?? "") as {
      name?: string;
      bin?: string | Record<string, string>;
      private?: boolean;
    };
    if (!bin || isPrivate === true) return [];
    if (typeof bin !== "string") return Object.keys(bin);
    return name ? [name.replace(/^@[^/]+\//, "")] : [];
  } catch {
    return [];
  }
}

/** Reads both sides of the files the decision brief looks at. */
class SideReader {
  private readonly changed: Map<string, ChangedFileEntry>;

  constructor(
    private readonly workspaceRoot: string,
    private readonly git: Git,
    private readonly comparison: BriefComparison,
    /** Files whose checked-out content is not the reviewed commit's. */
    private readonly dirty: ReadonlySet<string>,
  ) {
    this.changed = new Map(comparison.changes.map((c) => [c.file, c]));
  }

  async read(files: string[]): Promise<FileSides[]> {
    const result: FileSides[] = [];
    for (let i = 0; i < files.length; i += READ_BATCH) {
      result.push(
        ...(await Promise.all(
          files.slice(i, i + READ_BATCH).map((file) => this.readFile(file)),
        )),
      );
    }
    return result;
  }

  private async readFile(file: string): Promise<FileSides> {
    const change = this.changed.get(file);
    const head = await this.readHead(file);
    if (!change) return { file, base: head, head };
    return {
      file,
      base: await this.readRef(this.comparison.baseSha, change.oldFile ?? file),
      head,
    };
  }

  private async readHead(file: string): Promise<string | undefined> {
    if (this.comparison.headSha !== null && this.dirty.has(file)) {
      return this.readRef(this.comparison.headSha, file);
    }
    const absolute = path.join(this.workspaceRoot, file);
    try {
      if (
        !this.changed.has(file) &&
        (await fs.stat(absolute)).size > MAX_FILE_BYTES
      ) {
        return undefined;
      }
      return await fs.readFile(absolute, UTF8_ENCODING);
    } catch {
      return undefined;
    }
  }

  private async readRef(
    ref: string | null,
    file: string,
  ): Promise<string | undefined> {
    return ref === null
      ? undefined
      : this.git.readFileAtRef(this.workspaceRoot, ref, file);
  }
}

/**
 * Source files of the changed packages that ship a command. Unchanged ones are included, so that a
 * flag that is still declared elsewhere in the package does not read as removed.
 */
async function findCommands(
  files: string[],
  changed: string[],
  reader: SideReader,
): Promise<{ executables: string[]; sources: string[] }> {
  const isSource = (file: string) => SOURCE.test(file) && !isTest(file);
  if (!changed.some(isSource)) return { executables: [], sources: [] };
  const packages = (
    await reader.read(
      files.filter((file) => path.posix.basename(file) === MANIFEST),
    )
  )
    .map(({ file, base, head }) => ({
      root: file.slice(0, -MANIFEST.length),
      executables: [...executablesOf(base), ...executablesOf(head)],
    }))
    .filter(
      ({ root, executables }) =>
        executables.length > 0 && changed.some((file) => file.startsWith(root)),
    );
  return {
    executables: [...new Set(packages.flatMap((p) => p.executables))],
    sources: files.filter(
      (file) =>
        isSource(file) && packages.some(({ root }) => file.startsWith(root)),
    ),
  };
}

/** Gathers what `IDecisionBriefService` needs from Git, the checkout and the graph. */
export async function collectBriefInput(
  workspaceRoot: string,
  git: Git,
  store: IGraphStore,
  comparison: BriefComparison,
): Promise<DecisionBriefInput> {
  const [tracked, modified] = await Promise.all([
    git.listTrackedFilesWithBlobHash(workspaceRoot),
    git.listModifiedFiles(workspaceRoot),
  ]);
  const changed = comparison.changes.map(({ file }) => file);
  const files = [...new Set([...tracked.keys(), ...changed])].sort();
  const reader = new SideReader(
    workspaceRoot,
    git,
    comparison,
    new Set(modified),
  );

  const { executables, sources } = await findCommands(files, changed, reader);
  const documents = files.filter(
    (file) => DOCUMENT.test(file) && !HISTORY.test(file),
  );
  const skipped = {
    commandSources: sources.length > MAX_FILES,
    documents: documents.length > MAX_FILES,
  };

  return {
    versions: {
      baseSha: comparison.baseSha,
      headSha: comparison.headSha,
      graphSha:
        store.meta.get(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA) ?? null,
    },
    changes: comparison.changes,
    manifests: await reader.read(
      changed.filter((file) => path.posix.basename(file) === MANIFEST),
    ),
    nativeManifests: await reader.read(
      changed.filter((file) => NATIVE_MANIFEST.test(file) && !isTest(file)),
    ),
    workflows: await reader.read(changed.filter((file) => WORKFLOW.test(file))),
    migrations: await reader.read(
      changed.filter((file) => MIGRATION.test(file) && !isTest(file)),
    ),
    executables,
    // Part of the sources would make flags declared in the rest look removed.
    commandSources: skipped.commandSources ? [] : await reader.read(sources),
    documents: await reader.read(
      skipped.documents
        ? documents.filter(
            (file) => README.test(file) || changed.includes(file),
          )
        : documents,
    ),
    skipped,
  };
}

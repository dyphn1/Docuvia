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

const MANIFEST = "package.json";
const MIGRATION =
  /(?:^|\/)migrations?\/(?:.*\/)?[^/]+\.(?:sql|[cm]?[jt]s|py|rb|go|php|java|kt|cs)$/;
const SOURCE = /\.[cm]?[jt]sx?$/;
const TEST =
  /(?:^|\/)(?:tests?|__tests__|fixtures)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const DOCUMENT = /\.mdx?$/i;
/** Documents that record the past are right to name what no longer exists. */
const HISTORY = /(?:^|\/)(?:changelog[^/]*|adrs?\/.*)$/i;
const READ_BATCH = 32;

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

function shipsCommand(manifest: string | undefined): boolean {
  try {
    const parsed = JSON.parse(manifest ?? "") as {
      bin?: unknown;
      private?: boolean;
    };
    return !!parsed.bin && parsed.private !== true;
  } catch {
    return false;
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
    try {
      return await fs.readFile(
        path.join(this.workspaceRoot, file),
        UTF8_ENCODING,
      );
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
async function listCommandSources(
  files: string[],
  changed: string[],
  reader: SideReader,
): Promise<string[]> {
  if (!changed.some((file) => SOURCE.test(file) && !TEST.test(file))) return [];
  const manifests = await reader.read(
    files.filter((file) => path.posix.basename(file) === MANIFEST),
  );
  const roots = manifests
    .filter(({ base, head }) => shipsCommand(base) || shipsCommand(head))
    .map(({ file }) => file.slice(0, -MANIFEST.length))
    .filter((root) => changed.some((file) => file.startsWith(root)));
  return files.filter(
    (file) =>
      SOURCE.test(file) &&
      !TEST.test(file) &&
      roots.some((root) => file.startsWith(root)),
  );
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

  return {
    versions: {
      baseSha: comparison.baseSha,
      headSha: comparison.headSha,
      graphSha:
        store.meta.get(GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA) ?? null,
    },
    manifests: await reader.read(
      changed.filter((file) => path.posix.basename(file) === MANIFEST),
    ),
    migrations: await reader.read(
      changed.filter((file) => MIGRATION.test(file) && !TEST.test(file)),
    ),
    commandSources: await reader.read(
      await listCommandSources(files, changed, reader),
    ),
    documents: await reader.read(
      files.filter((file) => DOCUMENT.test(file) && !HISTORY.test(file)),
    ),
  };
}

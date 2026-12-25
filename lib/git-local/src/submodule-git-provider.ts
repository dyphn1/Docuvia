import { existsSync } from "node:fs";
import path from "node:path";
import {
  ChangedFileStatuses,
  type ChangedFileEntry,
  type DiffLineRange,
} from "@workspace/contracts";
import { GIT_BIN } from "./constants/git-cli.js";
import { GIT_HEAD_REF } from "./constants/git-refs.js";
import { GitLocalProvider } from "./git-local-provider.js";

const GITMODULES_FILE = ".gitmodules";
/** Index and tree mode of a submodule entry: a commit id instead of a file. */
const GITLINK_MODE = "160000";

interface SubmodulePaths {
  readonly ready: readonly string[];
  /** Registered, but `git submodule update --init` has not been run for it. */
  readonly missing: readonly string[];
}

const NO_SUBMODULES: SubmodulePaths = { ready: [], missing: [] };

/**
 * Reads a superproject and its submodules as one tree (#626). Git itself reports a submodule as a
 * single commit pointer, so every method that lists, compares or reads files also asks each
 * submodule and prefixes its paths. The methods call each other on the submodule's directory, so
 * nested submodules need nothing extra. A repository without `.gitmodules` is not affected.
 */
export class SubmoduleGitProvider extends GitLocalProvider {
  /** Which submodule holds a blob, filled while listing files; other blobs are in `cwd`. */
  private readonly blobDirectories = new Map<string, string>();

  public override async listTrackedFilesWithBlobHash(
    cwd: string,
  ): Promise<Map<string, string>> {
    const files = await super.listTrackedFilesWithBlobHash(cwd);
    const { ready, missing } = await this.submodules(cwd);
    for (const submodule of [...ready, ...missing]) files.delete(submodule);
    for (const submodule of ready) {
      const directory = path.join(cwd, submodule);
      const inner = await this.listTrackedFilesWithBlobHash(directory);
      for (const [file, blob] of inner) {
        files.set(`${submodule}/${file}`, blob);
        if (!this.blobDirectories.has(blob)) {
          this.blobDirectories.set(blob, directory);
        }
      }
    }
    return files;
  }

  public override async listUntrackedFiles(cwd: string): Promise<string[]> {
    return this.withSubmodules(cwd, await super.listUntrackedFiles(cwd), (d) =>
      this.listUntrackedFiles(d),
    );
  }

  public override async listModifiedFiles(cwd: string): Promise<string[]> {
    return this.withSubmodules(cwd, await super.listModifiedFiles(cwd), (d) =>
      this.listModifiedFiles(d),
    );
  }

  public override async readBlobContent(
    cwd: string,
    sha: string,
  ): Promise<string> {
    return super.readBlobContent(this.blobDirectories.get(sha) ?? cwd, sha);
  }

  public override async readFileAtRef(
    cwd: string,
    ref: string,
    filePath: string,
  ): Promise<string | undefined> {
    const inner = await this.locate(cwd, filePath);
    const commit = inner && (await this.gitlinkAt(cwd, ref, inner.submodule));
    return commit
      ? this.readFileAtRef(inner.directory, commit, inner.file)
      : super.readFileAtRef(cwd, ref, filePath);
  }

  public override async getChangedLineRanges(
    cwd: string,
    fromRef: string,
    toRef: string,
    filePath: string,
  ): Promise<DiffLineRange[]> {
    const inner = await this.locate(cwd, filePath);
    const from = inner && (await this.gitlinkAt(cwd, fromRef, inner.submodule));
    const to = inner && (await this.gitlinkAt(cwd, toRef, inner.submodule));
    return from && to
      ? this.getChangedLineRanges(inner.directory, from, to, inner.file)
      : super.getChangedLineRanges(cwd, fromRef, toRef, filePath);
  }

  public override async getChangedFilesSince(
    cwd: string,
    baseRef?: string,
    toRef?: string,
  ): Promise<ChangedFileEntry[]> {
    const changes = await super.getChangedFilesSince(cwd, baseRef, toRef);
    const { ready } = await this.submodules(cwd);
    if (ready.length === 0) return changes;
    const expanded = await Promise.all(
      changes.map((change) =>
        ready.includes(change.file)
          ? this.expandSubmodule(cwd, change, baseRef ?? GIT_HEAD_REF, toRef)
          : [change],
      ),
    );
    // Untracked files of a submodule are already in the base result as well.
    const byFile = new Map(expanded.flat().map((entry) => [entry.file, entry]));
    return [...byFile.values()];
  }

  public override async getFilesChangedByCommit(
    cwd: string,
    sha: string,
  ): Promise<string[]> {
    const files = await super.getFilesChangedByCommit(cwd, sha);
    const { ready } = await this.submodules(cwd);
    const expanded = await Promise.all(
      files.map(async (file) =>
        ready.includes(file)
          ? (
              await this.expandSubmodule(
                cwd,
                { file, status: ChangedFileStatuses.MODIFIED },
                `${sha}^`,
                sha,
              )
            ).map((change) => change.file)
          : [file],
      ),
    );
    return expanded.flat();
  }

  public async listMissingSubmodules(cwd: string): Promise<string[]> {
    const { ready, missing } = await this.submodules(cwd);
    const nested = await Promise.all(
      ready.map(async (submodule) =>
        (await this.listMissingSubmodules(path.join(cwd, submodule))).map(
          (inner) => `${submodule}/${inner}`,
        ),
      ),
    );
    return [...missing, ...nested.flat()];
  }

  /** The files that changed inside a submodule. Keeps the submodule itself when they cannot be
   *  read, for example because one of the two commits was never fetched. */
  private async expandSubmodule(
    cwd: string,
    change: ChangedFileEntry,
    fromRef: string,
    toRef: string | undefined,
  ): Promise<ChangedFileEntry[]> {
    const submodule = change.file;
    const directory = path.join(cwd, submodule);
    const from = await this.gitlinkAt(cwd, fromRef, submodule);
    const to = toRef && (await this.gitlinkAt(cwd, toRef, submodule));
    if (toRef && !to) return [change];
    for (const commit of [from, to]) {
      if (commit && !(await this.hasCommit(directory, commit))) return [change];
    }
    const inner = from
      ? await this.getChangedFilesSince(directory, from, to)
      : [...(await this.listTrackedFilesWithBlobHash(directory)).keys()].map(
          (file) => ({ file, status: ChangedFileStatuses.ADDED }),
        );
    return inner.map((entry: ChangedFileEntry) => ({
      ...entry,
      file: `${submodule}/${entry.file}`,
      ...(entry.oldFile ? { oldFile: `${submodule}/${entry.oldFile}` } : {}),
    }));
  }

  /** Replaces the submodule entries of a file list with the files inside them. */
  private async withSubmodules(
    cwd: string,
    files: readonly string[],
    list: (directory: string) => Promise<string[]>,
  ): Promise<string[]> {
    const { ready, missing } = await this.submodules(cwd);
    const inner = await Promise.all(
      ready.map(async (submodule) =>
        (await list(path.join(cwd, submodule))).map(
          (file) => `${submodule}/${file}`,
        ),
      ),
    );
    const own = files.filter(
      (file) => !ready.includes(file) && !missing.includes(file),
    );
    return [...own, ...inner.flat()];
  }

  private async submodules(cwd: string): Promise<SubmodulePaths> {
    if (!existsSync(path.join(cwd, GITMODULES_FILE))) return NO_SUBMODULES;
    const { stdout } = await this.execFileAsync(
      GIT_BIN,
      ["ls-files", "--stage"],
      { cwd, maxBuffer: 64 * 1024 * 1024 },
    );
    const paths = stdout
      .split("\n")
      .filter((line) => line.startsWith(`${GITLINK_MODE} `))
      .map((line) => line.slice(line.indexOf("\t") + 1));
    const isReady = (submodule: string) =>
      existsSync(path.join(cwd, submodule, ".git"));
    return {
      ready: paths.filter(isReady),
      missing: paths.filter((submodule) => !isReady(submodule)),
    };
  }

  private async locate(cwd: string, filePath: string) {
    const file = filePath.split(path.sep).join(path.posix.sep);
    const { ready } = await this.submodules(cwd);
    const submodule = ready.find((entry) => file.startsWith(`${entry}/`));
    return submodule === undefined
      ? undefined
      : {
          submodule,
          directory: path.join(cwd, submodule),
          file: file.slice(submodule.length + 1),
        };
  }

  /** The submodule commit that `ref` of the superproject records. */
  private async gitlinkAt(
    cwd: string,
    ref: string,
    submodule: string,
  ): Promise<string | undefined> {
    try {
      const { stdout } = await this.execFileAsync(
        GIT_BIN,
        ["ls-tree", "--end-of-options", ref, "--", submodule],
        { cwd },
      );
      const [mode, , commit] = stdout.split(/\s+/);
      return mode === GITLINK_MODE ? commit : undefined;
    } catch {
      return undefined;
    }
  }

  private async hasCommit(cwd: string, commit: string): Promise<boolean> {
    try {
      await this.execFileAsync(
        GIT_BIN,
        ["cat-file", "-e", `${commit}^{commit}`],
        {
          cwd,
        },
      );
      return true;
    } catch {
      return false;
    }
  }
}

import { existsSync } from "node:fs";
import path from "node:path";
import {
  ChangedFileStatuses,
  DOCUVIA_DIR_NAME,
  type ChangedFileEntry,
  type DiffLineRange,
} from "@workspace/contracts";
import { GIT_BIN } from "./constants/git-cli.js";
import { GIT_HEAD_REF } from "./constants/git-refs.js";
import { GitLocalProvider } from "./git-local-provider.js";

const GITMODULES_FILE = ".gitmodules";
/** Index and tree mode of a submodule entry: a commit id instead of a file. */
const GITLINK_MODE = "160000";
const GIT_LIST_BUFFER = 256 * 1024 * 1024;

/** Submodule path to the commit recorded for it. */
type Gitlinks = ReadonlyMap<string, string>;

const NO_GITLINKS: Gitlinks = new Map();
const FULL_SHA = /^[0-9a-f]{40,64}$/;

/**
 * Reads a superproject and its submodules as one tree (#626). Git itself reports a submodule as a
 * single commit pointer, so every method that lists, compares or reads files also asks each
 * submodule and prefixes its paths. The methods call each other on the submodule's directory, so
 * nested submodules need nothing extra. A repository without `.gitmodules` is not affected.
 *
 * Which submodules exist is read from the commit being asked about, not from the working tree, so
 * a submodule that was added, moved or removed in between is still understood.
 */
export class SubmoduleGitProvider extends GitLocalProvider {
  /** Which submodule holds a blob, filled while listing files; other blobs are in `cwd`. */
  private readonly blobDirectories = new Map<string, string>();
  /** A commit never changes, so its submodules are read once; keyed by directory and full sha. */
  private readonly gitlinksByCommit = new Map<string, Promise<Gitlinks>>();

  public override async listTrackedFilesWithBlobHash(
    cwd: string,
  ): Promise<Map<string, string>> {
    const files = await super.listTrackedFilesWithBlobHash(cwd);
    for (const submodule of (await this.indexedGitlinks(cwd)).keys()) {
      files.delete(submodule);
      if (!isCheckedOut(cwd, submodule)) continue;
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
    const inner = await this.locate(cwd, ref, filePath);
    return inner
      ? this.readFileAtRef(inner.directory, inner.commit, inner.file)
      : super.readFileAtRef(cwd, ref, filePath);
  }

  public override async getChangedLineRanges(
    cwd: string,
    fromRef: string,
    toRef: string,
    filePath: string,
  ): Promise<DiffLineRange[]> {
    const to = await this.locate(cwd, toRef, filePath);
    if (!to) return super.getChangedLineRanges(cwd, fromRef, toRef, filePath);
    const from = await this.locate(cwd, fromRef, filePath);
    if (from) {
      return this.getChangedLineRanges(
        to.directory,
        from.commit,
        to.commit,
        to.file,
      );
    }
    // The submodule is new, so every line of the file is.
    const content = await this.readFileAtRef(to.directory, to.commit, to.file);
    return content
      ? [{ startRow: 0, endRow: content.trimEnd().split("\n").length - 1 }]
      : [];
  }

  public override async getChangedFilesSince(
    cwd: string,
    baseRef?: string,
    toRef?: string,
  ): Promise<ChangedFileEntry[]> {
    const changes = await super.getChangedFilesSince(cwd, baseRef, toRef);
    const from = await this.gitlinksAt(cwd, baseRef ?? GIT_HEAD_REF);
    const to = toRef
      ? await this.gitlinksAt(cwd, toRef)
      : await this.indexedGitlinks(cwd);
    const submodules = [...new Set([...from.keys(), ...to.keys()])];
    if (submodules.length === 0) return changes;

    // Git may hide a submodule (`ignore=`) or call a moved one a rename, so its own entries are
    // dropped and every submodule is compared here.
    const own = changes.filter(({ file }) => !submodules.includes(file));
    const inner = await Promise.all(
      submodules.map((submodule) =>
        this.compareSubmodule(
          cwd,
          submodule,
          from.get(submodule),
          to.get(submodule),
          toRef === undefined,
        ),
      ),
    );
    const byFile = new Map(
      [...own, ...inner.flat()].map((entry) => [entry.file, entry]),
    );
    return [...byFile.values()];
  }

  public override async getFilesChangedByCommit(
    cwd: string,
    sha: string,
    options?: { firstAndMerges?: boolean },
  ): Promise<string[]> {
    const files = await super.getFilesChangedByCommit(cwd, sha, options);
    const from = await this.gitlinksAt(cwd, `${sha}^`);
    const to = await this.gitlinksAt(cwd, sha);
    const inner = await Promise.all(
      [...new Set([...from.keys(), ...to.keys()])].map((submodule) =>
        this.compareSubmodule(
          cwd,
          submodule,
          from.get(submodule),
          to.get(submodule),
          false,
        ),
      ),
    );
    return [
      ...files.filter((file) => !from.has(file) && !to.has(file)),
      ...inner.flat().map(({ file }) => file),
    ];
  }

  public async listMissingSubmodules(cwd: string): Promise<string[]> {
    const nested = await Promise.all(
      [...(await this.indexedGitlinks(cwd)).keys()].map(async (submodule) =>
        isCheckedOut(cwd, submodule)
          ? (await this.listMissingSubmodules(path.join(cwd, submodule))).map(
              (inner) => `${submodule}/${inner}`,
            )
          : [submodule],
      ),
    );
    return nested.flat();
  }

  /** The files that changed inside one submodule. When they cannot be read, the submodule itself is
   *  returned, marked `unreadable`. */
  private async compareSubmodule(
    cwd: string,
    submodule: string,
    from: string | undefined,
    to: string | undefined,
    withWorkingTree: boolean,
  ): Promise<ChangedFileEntry[]> {
    const target = withWorkingTree ? undefined : to;
    const checkedOut = isCheckedOut(cwd, submodule);
    // Unchanged. Without a checkout there are no edits either: `listMissingSubmodules` reports it.
    if (from === to && !(withWorkingTree && checkedOut)) return [];

    const directory = path.join(cwd, submodule);
    const status = statusOf(from, to);
    if (!checkedOut || !(await this.hasCommits(directory, [from, target]))) {
      return [{ file: submodule, status, unreadable: true }];
    }
    const inner =
      status === ChangedFileStatuses.MODIFIED
        ? await this.getChangedFilesSince(directory, from, target)
        : (await this.listAll(directory, target ?? from)).map((file) => ({
            file,
            status,
          }));
    return inner.map((entry) => prefixEntry(submodule, entry));
  }

  /** Every tracked file: of a commit, or of the index when no commit is given. */
  private async listAll(cwd: string, commit?: string): Promise<string[]> {
    return commit
      ? this.listTree(cwd, commit)
      : [...(await this.listTrackedFilesWithBlobHash(cwd)).keys()];
  }

  /** Every file of a commit, submodules included where their commit is available. */
  private async listTree(cwd: string, commit: string): Promise<string[]> {
    const { stdout } = await this.execFileAsync(
      GIT_BIN,
      ["ls-tree", "-r", "--name-only", "--end-of-options", commit],
      { cwd, maxBuffer: GIT_LIST_BUFFER },
    );
    const links = await this.gitlinksAt(cwd, commit);
    const own = stdout.split("\n").filter((file) => file && !links.has(file));
    const inner = await Promise.all(
      [...links].map(async ([submodule, inner]) => {
        const directory = path.join(cwd, submodule);
        return isCheckedOut(cwd, submodule) &&
          (await this.hasCommits(directory, [inner]))
          ? (await this.listTree(directory, inner)).map(
              (file) => `${submodule}/${file}`,
            )
          : [];
      }),
    );
    return [...own, ...inner.flat()];
  }

  /** Replaces the submodule entries of a file list with the files inside them. */
  private async withSubmodules(
    cwd: string,
    files: readonly string[],
    list: (directory: string) => Promise<string[]>,
  ): Promise<string[]> {
    const submodules = [...(await this.indexedGitlinks(cwd)).keys()];
    const inner = await Promise.all(
      submodules
        .filter((submodule) => isCheckedOut(cwd, submodule))
        .map(async (submodule) =>
          (await list(path.join(cwd, submodule)))
            // A graph made inside the submodule is not part of its source.
            .filter((file) => !file.startsWith(`${DOCUVIA_DIR_NAME}/`))
            .map((file) => `${submodule}/${file}`),
        ),
    );
    return [
      ...files.filter((file) => !submodules.includes(file)),
      ...inner.flat(),
    ];
  }

  /** The submodules of the current index. */
  private async indexedGitlinks(cwd: string): Promise<Gitlinks> {
    if (!existsSync(path.join(cwd, GITMODULES_FILE))) return NO_GITLINKS;
    return this.parseGitlinks(cwd, ["ls-files", "--stage"]);
  }

  /** The submodules that a commit of the superproject records. */
  private async gitlinksAt(cwd: string, ref: string): Promise<Gitlinks> {
    const read = async () => {
      try {
        const { stdout } = await this.execFileAsync(
          GIT_BIN,
          ["ls-tree", "--end-of-options", ref, "--", GITMODULES_FILE],
          { cwd },
        );
        return stdout
          ? await this.parseGitlinks(cwd, [
              "ls-tree",
              "-r",
              "--end-of-options",
              ref,
            ])
          : NO_GITLINKS;
      } catch {
        return NO_GITLINKS; // No such ref: the plain git command reports it in its own way.
      }
    };
    if (!FULL_SHA.test(ref)) return read();
    const key = `${cwd}\0${ref}`;
    const known = this.gitlinksByCommit.get(key) ?? read();
    this.gitlinksByCommit.set(key, known);
    return known;
  }

  /** Reads `<mode> ... <commit> ...<tab><path>` lines, the shape `ls-files` and `ls-tree` share. */
  private async parseGitlinks(
    cwd: string,
    args: readonly string[],
  ): Promise<Gitlinks> {
    const { stdout } = await this.execFileAsync(GIT_BIN, args, {
      cwd,
      maxBuffer: GIT_LIST_BUFFER,
    });
    const links = new Map<string, string>();
    for (const line of stdout.split("\n")) {
      if (!line.startsWith(`${GITLINK_MODE} `)) continue;
      const [entry, file] = line.split("\t");
      const commit = entry?.split(" ").find((part) => FULL_SHA.test(part));
      if (file && commit) links.set(file, commit);
    }
    return links;
  }

  /** The checked-out submodule that holds a file at a ref, if any. */
  private async locate(cwd: string, ref: string, filePath: string) {
    const file = filePath.split(path.sep).join(path.posix.sep);
    for (const [submodule, commit] of await this.gitlinksAt(cwd, ref)) {
      if (file.startsWith(`${submodule}/`) && isCheckedOut(cwd, submodule)) {
        return {
          commit,
          directory: path.join(cwd, submodule),
          file: file.slice(submodule.length + 1),
        };
      }
    }
    return undefined;
  }

  private async hasCommits(
    cwd: string,
    commits: readonly (string | undefined)[],
  ): Promise<boolean> {
    for (const commit of commits) {
      if (commit && !(await this.hasCommit(cwd, commit))) return false;
    }
    return true;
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

function isCheckedOut(cwd: string, submodule: string): boolean {
  return existsSync(path.join(cwd, submodule, ".git"));
}

function statusOf(from: string | undefined, to: string | undefined) {
  if (!to) return ChangedFileStatuses.DELETED;
  return from ? ChangedFileStatuses.MODIFIED : ChangedFileStatuses.ADDED;
}

function prefixEntry(
  submodule: string,
  entry: ChangedFileEntry,
): ChangedFileEntry {
  return {
    ...entry,
    file: `${submodule}/${entry.file}`,
    ...(entry.oldFile ? { oldFile: `${submodule}/${entry.oldFile}` } : {}),
  };
}

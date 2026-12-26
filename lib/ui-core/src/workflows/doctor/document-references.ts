import fs from "node:fs/promises";
import path from "node:path";
import { UTF8_ENCODING, type IGitProvider } from "@workspace/contracts";

const DOCUMENT = /\.mdx?$/i;
/** Documents that record the past are right to name what no longer exists. */
const HISTORY =
  /(?:^|\/)(?:changelog[^/]*|history[^/]*|(?:adrs?|decisions)\/.*)$/i;
const MANIFEST = "package.json";
const IGNORE_FILE = ".gitignore";
const SUBMODULES_FILE = ".gitmodules";
const SUBMODULE_PATH = /^\s*path\s*=\s*(.+?)\s*$/gm;
/** Built or installed, so rightly absent from Git. */
const GENERATED = /(?:^|\/)(?:dist|build|out|target|coverage|node_modules)\//;
const FENCE = /^\s*(?:```|~~~)/;
const CODE_SPAN = /`[^`]*`/g;
/** Destinations with brackets inside are left out: where they end takes a real parser. */
const LINK = /\]\((?:<([^<>]*)>|([^\s()<>]+))(?=[\s)])/g;
/** A URL, an absolute path, or a placeholder such as `{id}` or `*.md`. */
const NOT_A_FILE = /^[a-z][a-z\d+.-]*:|^\/|[{}$*]/i;
/** `lib/core/src/index.ts`, `lib/core/`, `lib/a.ts:12`. */
const PATH_SPAN = /`([\w.@-]+(?:\/[\w.@-]+)+\/?)(?::\d+(?:-\d+)?)?`/g;
const EXTENSION = /\.[a-z][a-z\d]{0,5}$/i;
const SCRIPT = /\b(?:npm|pnpm|yarn) run ([\w:.-]+)/g;

export interface BrokenReference {
  document: string;
  /** 1-indexed. */
  line: number;
  /** What the document names, as written. */
  target: string;
}

/** What the repository holds, to look up what its documents name. */
class Inventory {
  private readonly topFolders: Set<string>;
  /** Every tracked file and folder, by its last name. */
  private readonly byName = new Map<string, string[]>();
  private readonly known = new Map<string, Promise<boolean>>();

  constructor(
    private readonly root: string,
    files: string[],
    private readonly scripts: ReadonlySet<string>,
    /** Folders whose content cannot be judged from this checkout. */
    private readonly unknown: string[],
  ) {
    this.topFolders = new Set(
      files.filter((f) => f.includes("/")).map((f) => f.split("/")[0]),
    );
    const seen = new Set<string>();
    for (const file of files) {
      for (
        let entry = file;
        entry !== "." && !seen.has(entry);
        entry = path.posix.dirname(entry)
      ) {
        seen.add(entry);
        const name = path.posix.basename(entry);
        const same = this.byName.get(name);
        if (same) same.push(entry);
        else this.byName.set(name, [entry]);
      }
    }
  }

  hasScript(name: string): boolean {
    // Without a manifest there is nothing to compare with.
    return this.scripts.size === 0 || this.scripts.has(name);
  }

  /** The disk decides, not Git's list: a new file is not in it, and a name can be spelled otherwise. */
  has(entry: string): Promise<boolean> {
    const target = path.posix.normalize(entry).replace(/\/$/, "");
    if (
      target.startsWith("..") ||
      GENERATED.test(`${target}/`) ||
      this.unknown.some((folder) => `${target}/`.startsWith(`${folder}/`))
    ) {
      return Promise.resolve(true);
    }
    let known = this.known.get(target);
    if (!known) {
      known = exists(path.join(this.root, target));
      this.known.set(target, known);
    }
    return known;
  }

  /** `test/unit/` in a sentence about one package names a folder of that package. */
  hasAnywhere(entry: string): boolean {
    const tail = entry.replace(/\/$/, "");
    return (this.byName.get(path.posix.basename(tail)) ?? []).some((known) =>
      known.endsWith(`/${tail}`),
    );
  }

  /** Prose is full of `and/or`; only a path that starts in a real folder is meant as one. */
  startsInRepository(entry: string): boolean {
    return this.topFolders.has(entry.split("/")[0]);
  }
}

/** Only "not there" counts; a file that cannot be looked at may well exist. */
async function exists(file: string): Promise<boolean> {
  try {
    await fs.stat(file);
    return true;
  } catch (error: unknown) {
    const { code } = error as NodeJS.ErrnoException;
    return code !== "ENOENT" && code !== "ENOTDIR";
  }
}

function decode(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

function brokenScripts(line: string, inventory: Inventory): string[] {
  return Array.from(line.matchAll(SCRIPT), ([, name]) =>
    name.replace(/[:.-]+$/, ""),
  ).filter((name) => !inventory.hasScript(name));
}

async function brokenLinks(
  line: string,
  folder: string,
  inventory: Inventory,
): Promise<string[]> {
  const broken: string[] = [];
  for (const [, quoted, bare] of line.replace(CODE_SPAN, "").matchAll(LINK)) {
    const target = (quoted ?? bare).replace(/[?#].*$/, "");
    // Without an extension it may be a route of a documentation site.
    if (NOT_A_FILE.test(target) || !EXTENSION.test(target)) continue;
    if (!(await inventory.has(path.posix.join(folder, decode(target))))) {
      broken.push(target);
    }
  }
  return broken;
}

async function brokenPaths(
  line: string,
  folder: string,
  inventory: Inventory,
): Promise<string[]> {
  const broken: string[] = [];
  for (const [, target] of line.matchAll(PATH_SPAN)) {
    if (!target.endsWith("/") && !EXTENSION.test(target)) continue;
    if (!inventory.startsInRepository(target)) continue;
    if (inventory.hasAnywhere(target)) continue;
    if (await inventory.has(target)) continue;
    if (await inventory.has(path.posix.join(folder, target))) continue;
    broken.push(target);
  }
  return broken;
}

async function read(root: string, file: string): Promise<string> {
  try {
    return await fs.readFile(path.join(root, file), UTF8_ENCODING);
  } catch {
    return "";
  }
}

function scriptsOf(manifest: string): string[] {
  try {
    const { scripts } = JSON.parse(manifest) as { scripts?: object };
    return Object.keys(scripts ?? {});
  } catch {
    return [];
  }
}

/** Entries that name one file or folder; patterns are left out. */
function ignoredPaths(ignoreFile: string): string[] {
  return ignoreFile
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^\/|\/$/g, ""))
    .filter((line) => line !== "" && !/^[#!]|[*?[]/.test(line));
}

/** Submodules that are not checked out are empty folders, or none at all. */
async function missingSubmodules(root: string): Promise<string[]> {
  const missing: string[] = [];
  const listed = (await read(root, SUBMODULES_FILE)).matchAll(SUBMODULE_PATH);
  for (const [, folder] of listed) {
    const content = await fs
      .readdir(path.join(root, folder))
      .catch(() => [] as string[]);
    if (content.length === 0) missing.push(folder);
  }
  return missing;
}

async function brokenInDocument(
  root: string,
  document: string,
  inventory: Inventory,
): Promise<BrokenReference[]> {
  const broken: BrokenReference[] = [];
  const folder = path.posix.dirname(document);
  let inFence = false;
  const lines = (await read(root, document)).split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    if (FENCE.test(line)) inFence = !inFence;
    // An example may be about any folder or project.
    if (inFence) continue;
    for (const targets of [
      brokenScripts(line, inventory),
      await brokenLinks(line, folder, inventory),
      await brokenPaths(line, folder, inventory),
    ]) {
      for (const target of targets) {
        broken.push({ document, line: index + 1, target });
      }
    }
  }
  return broken;
}

/**
 * Files, folders and package scripts that the documents name but the repository does not have
 * (#598). A false alarm costs more than a miss, so anything in doubt is left out.
 */
export async function findBrokenReferences(
  root: string,
  git: Pick<IGitProvider, "listTrackedFilesWithBlobHash">,
): Promise<{ documents: number; broken: BrokenReference[] }> {
  const files = [...(await git.listTrackedFilesWithBlobHash(root)).keys()];
  const scripts = new Set<string>();
  for (const file of files) {
    if (path.posix.basename(file) !== MANIFEST) continue;
    scriptsOf(await read(root, file)).forEach((name) => scripts.add(name));
  }
  const inventory = new Inventory(root, files, scripts, [
    ...ignoredPaths(await read(root, IGNORE_FILE)),
    ...(await missingSubmodules(root)),
  ]);

  const depth = (file: string) => file.split("/").length;
  // The documents people open first come first.
  const documents = files
    .filter((file) => DOCUMENT.test(file) && !HISTORY.test(file))
    .sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1));
  const broken: BrokenReference[] = [];
  for (const document of documents) {
    for (const found of await brokenInDocument(root, document, inventory)) {
      broken.push(found);
    }
  }
  return { documents: documents.length, broken };
}

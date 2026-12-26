import fs from "node:fs/promises";
import path from "node:path";
import { UTF8_ENCODING, type IGitProvider } from "@workspace/contracts";

const DOCUMENT = /\.mdx?$/i;
/** Documents that record the past are right to name what no longer exists. */
const HISTORY =
  /(?:^|\/)(?:changelog[^/]*|history[^/]*|(?:adrs?|decisions)\/.*)$/i;
const MANIFEST = "package.json";
const IGNORE_FILE = ".gitignore";
/** Built or installed, so rightly absent from Git. */
const GENERATED = /(?:^|\/)(?:dist|build|out|target|coverage|node_modules)\//;
const FENCE = /^\s*(?:```|~~~)/;
const CODE_SPAN = /`[^`]*`/g;
const LINK = /\]\(<?([^)\s>#?]+)[^)]*\)/g;
/** A URL, an absolute path, or a placeholder such as `<name>`, `{id}` or `*.md`. */
const NOT_A_FILE = /^[a-z][a-z\d+.-]*:|^\/|[<>{}$*]/i;
/** `lib/core/src/index.ts`, `lib/core/`, `lib/a.ts:12`. */
const PATH_SPAN = /`([\w.@-]+(?:\/[\w.@-]+)+\/?)(?::\d+(?:-\d+)?)?`/g;
const FOLDER_OR_FILE = /\/$|\.[a-z][a-z\d]{0,5}$/i;
const SCRIPT = /\b(?:npm|pnpm|yarn) run ([\w:-]+)/g;

export interface BrokenReference {
  document: string;
  /** 1-indexed. */
  line: number;
  /** What the document names, as written. */
  target: string;
}

/** What the repository holds, to look up what its documents name. */
class Inventory {
  private readonly entries: Set<string>;
  private readonly topFolders: Set<string>;

  constructor(
    files: string[],
    private readonly scripts: ReadonlySet<string>,
    private readonly ignored: string[],
  ) {
    this.entries = new Set(files);
    for (const file of files) {
      for (
        let folder = path.posix.dirname(file);
        folder !== "." && !this.entries.has(folder);
        folder = path.posix.dirname(folder)
      ) {
        this.entries.add(folder);
      }
    }
    this.topFolders = new Set(
      files.filter((f) => f.includes("/")).map((f) => f.split("/")[0]),
    );
  }

  hasScript(name: string): boolean {
    // Without a manifest there is nothing to compare with.
    return this.scripts.size === 0 || this.scripts.has(name);
  }

  has(entry: string): boolean {
    const target = path.posix.normalize(entry).replace(/\/$/, "");
    return (
      target === "." ||
      target.startsWith("..") ||
      this.entries.has(target) ||
      GENERATED.test(`${target}/`) ||
      this.ignored.some((i) => `${target}/`.startsWith(`${i}/`))
    );
  }

  /** `test/unit/` in a sentence about one package names a folder of that package. */
  hasAnywhere(entry: string): boolean {
    const tail = `/${entry.replace(/\/$/, "")}`;
    return [...this.entries].some((known) => known.endsWith(tail));
  }

  /** Prose is full of `and/or`; only a path that starts in a real folder is meant as one. */
  startsInRepository(entry: string): boolean {
    return this.topFolders.has(entry.split("/")[0]);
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
    name.replace(/[:-]+$/, ""),
  ).filter((name) => !inventory.hasScript(name));
}

function brokenLinks(
  line: string,
  folder: string,
  inventory: Inventory,
): string[] {
  return Array.from(
    line.replace(CODE_SPAN, "").matchAll(LINK),
    ([, target]) => target,
  ).filter(
    (target) =>
      !NOT_A_FILE.test(target) &&
      !inventory.has(path.posix.join(folder, decode(target))),
  );
}

function brokenPaths(
  line: string,
  folder: string,
  inventory: Inventory,
): string[] {
  return Array.from(line.matchAll(PATH_SPAN), ([, target]) => target).filter(
    (target) =>
      FOLDER_OR_FILE.test(target) &&
      inventory.startsInRepository(target) &&
      !inventory.has(target) &&
      !inventory.has(path.posix.join(folder, target)) &&
      !inventory.hasAnywhere(target),
  );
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

/**
 * Files, folders and package scripts that the documents name but the repository does not have
 * (#598). Only what can be decided without guessing is looked at.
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
  const inventory = new Inventory(
    files,
    scripts,
    ignoredPaths(await read(root, IGNORE_FILE)),
  );

  const depth = (file: string) => file.split("/").length;
  // The documents people open first come first.
  const documents = files
    .filter((file) => DOCUMENT.test(file) && !HISTORY.test(file))
    .sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1));
  const broken: BrokenReference[] = [];
  for (const document of documents) {
    let inFence = false;
    const lines = (await read(root, document)).split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      if (FENCE.test(line)) {
        inFence = !inFence;
        continue;
      }
      const targets = brokenScripts(line, inventory);
      if (!inFence) {
        const folder = path.posix.dirname(document);
        targets.push(
          ...brokenLinks(line, folder, inventory),
          ...brokenPaths(line, folder, inventory),
        );
      }
      for (const target of targets) {
        broken.push({ document, line: index + 1, target });
      }
    }
  }
  return { documents: documents.length, broken };
}

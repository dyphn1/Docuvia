import * as fs from "fs";
import * as path from "path";
import {
  C_EXTENSIONS,
  CPP_EXTENSIONS,
  PYTHON_EXTENSIONS,
} from "@workspace/contracts";
import { resolveWithinRoot } from "../utils/safe-fs.js";

const PYTHON_FILE_EXTENSION = ".py";
const PYTHON_PACKAGE_FILE = "__init__.py";
const WILDCARD_IMPORT_MARKER = "*";
const INCLUDE_DIRS = ["", "include", "src"];
const PYTHON_SOURCE_DIRS = ["", "src"];

const hasExtension = (file: string, extensions: readonly string[]) =>
  extensions.includes(path.posix.extname(file).toLowerCase());

export const isPythonFile = (file: string) =>
  hasExtension(file, PYTHON_EXTENSIONS);
/** `from .api import get` in here lets others import `get` from the package. */
export const isPythonPackageFile = (file: string) =>
  path.posix.basename(file) === PYTHON_PACKAGE_FILE;
const isCFile = (file: string) =>
  hasExtension(file, C_EXTENSIONS) || hasExtension(file, CPP_EXTENSIONS);

/** Languages whose imports do not follow the rules of JavaScript (#678). */
export const hasOwnImportRules = (file: string) =>
  isPythonFile(file) || isCFile(file);

type FileMatch = "exact" | "ignore-case";

/** Finds the project file that a Python import or a C/C++ include names, or null. */
export class LanguageImportPaths {
  /** File names of a folder by their lower case form. */
  private readonly listings = new Map<string, Map<string, string[]>>();
  private readonly realRoot: string | null;

  /** @param declares whether a file itself declares a name, as opposed to importing it. */
  constructor(
    private readonly workspaceRoot: string,
    private readonly declares: (file: string, name: string) => boolean,
  ) {
    this.realRoot = realPath(workspaceRoot);
  }

  public resolve(
    sourceFile: string,
    modulePath: string,
    importedName: string,
  ): string | null {
    return isPythonFile(sourceFile)
      ? this.resolvePython(sourceFile, modulePath, importedName)
      : this.resolveInclude(sourceFile, modulePath.replace(/\\/g, "/"));
  }

  /**
   * The real include paths are in the build system. The nearest match wins, as with a compiler.
   * shortcut: `<time.h>` finds a project file of that name too, as the descriptor has lost the
   * brackets; keep them there once wrong links show up.
   */
  private resolveInclude(sourceFile: string, include: string): string | null {
    if (path.win32.isAbsolute(include) || /^[a-z]:/i.test(include)) return null;
    const dir = path.posix.dirname(sourceFile);
    if (include.startsWith(".")) {
      return this.firstFile([path.posix.join(dir, include)], "ignore-case");
    }
    for (const parent of ancestors(dir)) {
      const found = this.firstFile(
        INCLUDE_DIRS.map((sub) => path.posix.join(parent, sub, include)),
        "ignore-case",
      );
      if (found) return found;
    }
    return null;
  }

  private resolvePython(
    sourceFile: string,
    modulePath: string,
    importedName: string,
  ): string | null {
    const dots = /^\.*/.exec(modulePath)![0].length;
    const target = modulePath.slice(dots).split(".").join("/");
    const dir = path.posix.dirname(sourceFile);
    if (dots > 0) {
      const base = path.posix.join(dir, "../".repeat(dots - 1), target);
      return this.findModule(base, importedName);
    }
    for (const root of ancestors(dir)) {
      // An absolute import never means a neighbour inside of the same package.
      if (this.findFile(path.posix.join(root, PYTHON_PACKAGE_FILE))) continue;
      for (const sub of PYTHON_SOURCE_DIRS) {
        const base = path.posix.join(root, sub, target);
        const found = this.findModule(base, importedName);
        if (found) return found;
      }
    }
    return null;
  }

  /** `from package import name` means what the package declares, or else its module `name`. */
  private findModule(base: string, importedName: string): string | null {
    const own = this.firstFile(moduleFiles(base));
    if (
      importedName === WILDCARD_IMPORT_MARKER ||
      (own && this.declares(own, importedName))
    ) {
      return own;
    }
    return (
      this.firstFile(moduleFiles(path.posix.join(base, importedName))) ?? own
    );
  }

  private firstFile(
    candidates: string[],
    match: FileMatch = "exact",
  ): string | null {
    for (const candidate of candidates) {
      const found = this.findFile(candidate, match);
      if (found) return found;
    }
    return null;
  }

  /**
   * Compares names from the listing: macOS and Windows also open `Config.py` as `config.py`.
   * Python tells these apart on every system, while C compilers there do not.
   */
  private findFile(file: string, match: FileMatch = "exact"): string | null {
    const dir = path.posix.dirname(file);
    const name = path.posix.basename(file);
    const spellings = this.filesIn(dir).get(name.toLowerCase()) ?? [];
    if (spellings.includes(name)) return file;
    return match === "ignore-case" && spellings.length === 1
      ? path.posix.join(dir, spellings[0])
      : null;
  }

  private filesIn(dir: string): Map<string, string[]> {
    let files = this.listings.get(dir);
    if (!files) {
      files = this.readFiles(dir);
      this.listings.set(dir, files);
    }
    return files;
  }

  /** Links are left out, as they can lead out of the project. */
  private readFiles(dir: string): Map<string, string[]> {
    const files = new Map<string, string[]>();
    const full = resolveWithinRoot(this.workspaceRoot, dir);
    if (!full || !this.realRoot) return files;
    const real = realPath(full);
    if (real !== path.join(this.realRoot, dir)) return files;
    for (const entry of entriesOf(real)) {
      if (!entry.isFile()) continue;
      const key = entry.name.toLowerCase();
      files.set(key, [...(files.get(key) ?? []), entry.name]);
    }
    return files;
  }
}

function moduleFiles(base: string): string[] {
  return [
    base + PYTHON_FILE_EXTENSION,
    path.posix.join(base, PYTHON_PACKAGE_FILE),
  ];
}

/** Null for what does not exist, which most candidates do not. */
function realPath(target: string): string | null {
  try {
    return fs.realpathSync.native(target);
  } catch {
    return null;
  }
}

/** Empty for a file, and for a folder that may not be read. */
function entriesOf(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** `a/b` gives `a/b`, `a` and `.`. */
function ancestors(dir: string): string[] {
  const parent = path.posix.dirname(dir);
  return parent === dir ? [dir] : [dir, ...ancestors(parent)];
}

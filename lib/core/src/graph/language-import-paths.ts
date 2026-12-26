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

/** Finds the project file that a Python import or a C/C++ include names, or null. */
export class LanguageImportPaths {
  private readonly listings = new Map<string, ReadonlySet<string>>();

  constructor(private readonly workspaceRoot: string) {}

  public resolve(
    sourceFile: string,
    modulePath: string,
    importedName: string,
  ): string | null {
    return isPythonFile(sourceFile)
      ? this.resolvePython(sourceFile, modulePath, importedName)
      : this.resolveInclude(sourceFile, modulePath);
  }

  /**
   * The real include paths are in the build system. The nearest match wins, as with a compiler.
   * shortcut: `<time.h>` finds a project file of that name too, as the descriptor has lost the
   * brackets; keep them there once wrong links show up.
   */
  private resolveInclude(sourceFile: string, include: string): string | null {
    for (const dir of ancestors(path.posix.dirname(sourceFile))) {
      const found = this.firstFile(
        INCLUDE_DIRS.map((sub) => path.posix.join(dir, sub, include)),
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
      if (this.isFile(path.posix.join(root, PYTHON_PACKAGE_FILE))) continue;
      for (const sub of PYTHON_SOURCE_DIRS) {
        const base = path.posix.join(root, sub, target);
        const found = this.findModule(base, importedName);
        if (found) return found;
      }
    }
    return null;
  }

  /** `from package import name` can name a module of the package or something inside of it. */
  private findModule(base: string, importedName: string): string | null {
    const bases =
      importedName === WILDCARD_IMPORT_MARKER
        ? [base]
        : [path.posix.join(base, importedName), base];
    return this.firstFile(
      bases.flatMap((name) => [
        name + PYTHON_FILE_EXTENSION,
        path.posix.join(name, PYTHON_PACKAGE_FILE),
      ]),
    );
  }

  private firstFile(candidates: string[]): string | null {
    return candidates.find((file) => this.isFile(file)) ?? null;
  }

  /** Compares names from the listing: macOS and Windows also "find" `Config.py` for `config.py`. */
  private isFile(file: string): boolean {
    return this.filesIn(path.posix.dirname(file)).has(
      path.posix.basename(file),
    );
  }

  private filesIn(dir: string): ReadonlySet<string> {
    let files = this.listings.get(dir);
    if (!files) {
      files = this.readFiles(dir);
      this.listings.set(dir, files);
    }
    return files;
  }

  private readFiles(dir: string): ReadonlySet<string> {
    const full = resolveWithinRoot(this.workspaceRoot, dir);
    if (!full) return new Set();
    try {
      return new Set(
        fs
          .readdirSync(full, { withFileTypes: true })
          .filter((entry) => !entry.isDirectory())
          .map((entry) => entry.name),
      );
    } catch {
      // Most candidates are folders that do not exist.
      return new Set();
    }
  }
}

/** `a/b` gives `a/b`, `a` and `.`. */
function ancestors(dir: string): string[] {
  const parent = path.posix.dirname(dir);
  return parent === dir ? [dir] : [dir, ...ancestors(parent)];
}

import fs from "node:fs";
import path from "node:path";
import type { ImportDescriptor } from "./scope-resolver.js";
import type { StoredNames } from "./stored-names.js";
import { memberName } from "./symbol-names.js";

const GO_EXTENSION = ".go";
const RUST_EXTENSION = ".rs";
export const GO_TEST_SUFFIX = "_test.go";
/** How `use a::*` ends as a local name. */
const RUST_GLOB = "::*";

export interface ResolvedCall {
  targetFile: string;
  targetSymbol: string;
}

/** The nearest directory at or above a file that holds a manifest, and the name it declares. */
interface PackageRoot {
  directory: string;
  name: string;
}

type ManifestName = (text: string) => string | undefined;

const join = path.posix.join;
const parent = path.posix.dirname;

/**
 * Finds the file a Go or Rust call through a package or module points at (#625, #627). The search
 * follows the import and the manifests (`go.mod`, `Cargo.toml`), never a name alone, so a result is
 * as certain as an import. When two places fit, nothing is returned; same-named candidates are
 * listed elsewhere.
 *
 * shortcut: a local variable named like an imported package, `#[path]` and `cfg` modules are not
 * seen, and a change to a manifest alone does not re-link; read them when they cause wrong links.
 */
export class PackageCallResolver {
  private readonly symbolsByFile = new Map<string, ReadonlySet<string>>();
  private readonly goFilesByDirectory = new Map<string, Set<string>>();
  private readonly rootsByDirectory = new Map<
    string,
    PackageRoot | undefined
  >();
  private goDirectories: ReadonlyMap<string, readonly string[]> | undefined;
  private rustCrates: ReadonlyMap<string, ReadonlySet<string>> | undefined;

  /** @param importsOf what a parsed file imports; `undefined` for one that is only in the graph. */
  public constructor(
    private readonly workspaceRoot: string,
    private readonly importsOf: (
      file: string,
    ) => readonly ImportDescriptor[] | undefined = () => undefined,
    private readonly storedNames?: StoredNames,
  ) {}

  public static supports(filePath: string): boolean {
    return filePath.endsWith(GO_EXTENSION) || filePath.endsWith(RUST_EXTENSION);
  }

  public register(filePath: string, symbols: ReadonlySet<string>): void {
    if (!PackageCallResolver.supports(filePath)) return;
    this.symbolsByFile.set(filePath, symbols);
    this.goDirectories = undefined;
    this.rustCrates = undefined;
    if (!filePath.endsWith(GO_EXTENSION)) return;
    const directory = parent(filePath);
    const files = this.goFilesByDirectory.get(directory) ?? new Set();
    files.add(filePath);
    this.goFilesByDirectory.set(directory, files);
  }

  /** `receiver` is empty for a plain call of an imported function. */
  public resolve(
    sourceFile: string,
    imports: readonly ImportDescriptor[],
    receiver: string,
    callee: string,
  ): ResolvedCall | null {
    if (sourceFile.endsWith(GO_EXTENSION)) {
      return this.resolveGo(sourceFile, imports, receiver, callee);
    }
    return sourceFile.endsWith(RUST_EXTENSION)
      ? this.resolveRust(sourceFile, imports, receiver, callee)
      : null;
  }

  private resolveGo(
    sourceFile: string,
    imports: readonly ImportDescriptor[],
    receiver: string,
    callee: string,
  ): ResolvedCall | null {
    const imported = imports.find(({ localName }) => localName === receiver);
    if (!imported) return null;
    const directory = this.goPackageDirectory(sourceFile, imported.modulePath);
    if (directory === undefined) return null;
    for (const file of this.goFilesByDirectory.get(directory) ?? []) {
      if (file.endsWith(GO_TEST_SUFFIX)) continue;
      const found = this.at(file, callee);
      if (found) return found;
    }
    return null;
  }

  /** Several checkouts can hold the same module; the caller's own one is meant. */
  private goPackageDirectory(
    sourceFile: string,
    modulePath: string,
  ): string | undefined {
    const directories = this.goPackageDirectories().get(modulePath) ?? [];
    if (directories.length < 2) return directories[0];
    const own = this.goRoot(parent(sourceFile));
    return directories.find((directory) => this.goRoot(directory) === own);
  }

  private goRoot(directory: string): PackageRoot | undefined {
    return this.packageRoot(directory, "go.mod", goModuleName);
  }

  private goPackageDirectories(): ReadonlyMap<string, readonly string[]> {
    if (this.goDirectories) return this.goDirectories;
    const directories = new Map<string, string[]>();
    for (const directory of this.goFilesByDirectory.keys()) {
      const root = this.goRoot(directory);
      if (!root) continue;
      const inside = path.posix.relative(root.directory, directory);
      const name = inside ? `${root.name}/${inside}` : root.name;
      directories.set(name, [...(directories.get(name) ?? []), directory]);
    }
    this.goDirectories = directories;
    return directories;
  }

  private resolveRust(
    sourceFile: string,
    imports: readonly ImportDescriptor[],
    receiver: string,
    callee: string,
  ): ResolvedCall | null {
    if (callee.endsWith(RUST_GLOB)) {
      const module = callee.slice(0, -RUST_GLOB.length).split("::");
      const file = this.rustModuleFile(sourceFile, module);
      return file ? { targetFile: file, targetSymbol: file } : null;
    }
    // `Glob::<u8>::new` is a member of `Glob`; `<T as Trait>::f` needs the type of `T`.
    const [path = ""] = receiver.split(/(?:::)?</, 1);
    if (receiver && !path) return null;
    const target = rustTarget(imports, path, callee);
    if (!target) return this.rustPassedOn(sourceFile, callee, new Set());
    if (/^[A-Z]/.test(target.path.at(-1) ?? "")) {
      return this.rustMember(sourceFile, target.path, target.name);
    }
    const file = this.rustModuleFile(sourceFile, target.path);
    return file ? this.rustExported(file, target.name, new Set()) : null;
  }

  /** `module::Type::name` is declared in the file of the module, or where that takes `Type` from. */
  private rustMember(
    sourceFile: string,
    typePath: readonly string[],
    name: string,
  ): ResolvedCall | null {
    const type = typePath.at(-1)!;
    const file = this.rustModuleFile(sourceFile, typePath.slice(0, -1));
    if (!file) return null;
    const declaration = this.rustExported(file, type, new Set());
    return this.at(declaration?.targetFile ?? file, memberName(type, name));
  }

  /** What `file::name` means to others: declared there, or passed on with `pub use` (#703). */
  private rustExported(
    file: string,
    name: string,
    visited: Set<string>,
  ): ResolvedCall | null {
    return this.at(file, name) ?? this.rustPassedOn(file, name, visited);
  }

  private rustPassedOn(
    file: string,
    name: string,
    visited: Set<string>,
  ): ResolvedCall | null {
    if (visited.has(file)) return null;
    visited.add(file);
    const imports = this.importsOf(file);
    const named = imports?.find(({ localName }) => localName === name);
    if (named) return this.rustNamedImport(file, named, name, visited);
    const origin = imports ? undefined : this.storedNames?.originOf(file, name);
    if (origin) return this.at(origin, name);
    return this.rustThroughGlobs(file, imports, name, visited);
  }

  private rustNamedImport(
    file: string,
    { modulePath }: ImportDescriptor,
    name: string,
    visited: Set<string>,
  ): ResolvedCall | null {
    const path = modulePath.split("::");
    // shortcut: `pub use a::b as c` is not followed, because the graph does not keep `c` (#705).
    if (path.pop() !== name) return null;
    const from = this.rustModuleFile(file, path);
    return from ? this.rustExported(from, name, visited) : null;
  }

  private rustThroughGlobs(
    file: string,
    imports: readonly ImportDescriptor[] | undefined,
    name: string,
    visited: Set<string>,
  ): ResolvedCall | null {
    // Two globs with the same name: which one is meant is unknown.
    const found = new Map<string, ResolvedCall>();
    for (const from of this.rustGlobs(file, imports)) {
      const target = this.rustExported(from, name, visited);
      if (target) found.set(target.targetFile, target);
    }
    const [only, ...others] = found.values();
    return only && others.length === 0 ? only : null;
  }

  private rustGlobs(
    file: string,
    imports: readonly ImportDescriptor[] | undefined,
  ): readonly string[] {
    if (!imports) return this.storedNames?.importedFiles(file) ?? [];
    return imports.flatMap(({ localName, modulePath }) => {
      if (!localName.endsWith(RUST_GLOB)) return [];
      const from = this.rustModuleFile(file, modulePath.split("::"));
      return from ? [from] : [];
    });
  }

  private rustModuleFile(
    sourceFile: string,
    segments: readonly string[],
  ): string | undefined {
    const [first, ...rest] = segments;
    if (!first) return undefined;
    if (rest.length === 0 && isOwnRoot(sourceFile, first)) return sourceFile;
    const own = rustChildDirectory(sourceFile);
    const crate = this.rustCrateSource(first);
    const base = this.rustModuleBase(sourceFile, first);
    if (base === undefined) return this.rustFile(own, segments, crate);
    return this.rustFile(base, rest);
  }

  /** The file of a module below a directory. With `crate`, the first segment may name either a
   *  module here or that crate; if both exist, which one is meant is unknown. */
  private rustFile(
    start: string,
    segments: readonly string[],
    crate?: string | null,
  ): string | undefined {
    if (crate === null) return undefined;
    if (crate !== undefined) {
      return this.rustFile(start, segments.slice(0, 1))
        ? undefined
        : this.rustFile(crate, segments.slice(1));
    }
    let directory = start;
    const remaining = [...segments];
    while (remaining[0] === "super") {
      directory = parent(directory);
      remaining.shift();
    }
    const target = join(directory, ...remaining);
    const candidates =
      remaining.length === 0
        ? [
            join(directory, "lib.rs"),
            join(directory, "main.rs"),
            join(directory, "mod.rs"),
            `${directory}${RUST_EXTENSION}`,
          ]
        : [`${target}${RUST_EXTENSION}`, join(target, "mod.rs")];
    return candidates.find((file) => this.symbolsByFile.has(file));
  }

  /** The directory a path starts from when its first segment is a keyword. */
  private rustModuleBase(
    sourceFile: string,
    first: string,
  ): string | undefined {
    const own = rustChildDirectory(sourceFile);
    if (first === "self") return own;
    if (first === "super") return parent(own);
    if (first !== "crate") return undefined;
    const root = this.rustRoot(parent(sourceFile));
    const source = root && join(root.directory, "src");
    // Tests, examples and extra binaries are crates of their own; `own` has none of their files.
    return source &&
      sourceFile.startsWith(`${source}/`) &&
      !sourceFile.startsWith(`${source}/bin/`)
      ? source
      : own;
  }

  /** Where the source of a crate starts; `null` when several crates have the name. */
  private rustCrateSource(name: string): string | null | undefined {
    const [directory, ...others] = this.rustCrateDirectories().get(name) ?? [];
    if (directory === undefined) return undefined;
    return others.length > 0 ? null : join(directory, "src");
  }

  private rustCrateDirectories(): ReadonlyMap<string, ReadonlySet<string>> {
    if (this.rustCrates) return this.rustCrates;
    const crates = new Map<string, Set<string>>();
    for (const file of this.symbolsByFile.keys()) {
      if (!file.endsWith(RUST_EXTENSION)) continue;
      const root = this.rustRoot(parent(file));
      if (!root) continue;
      const name = root.name.replaceAll("-", "_");
      crates.set(name, (crates.get(name) ?? new Set()).add(root.directory));
    }
    this.rustCrates = crates;
    return crates;
  }

  private rustRoot(directory: string): PackageRoot | undefined {
    return this.packageRoot(directory, "Cargo.toml", rustCrateName);
  }

  private packageRoot(
    directory: string,
    manifest: string,
    nameOf: ManifestName,
  ): PackageRoot | undefined {
    const key = `${manifest}:${directory}`;
    if (this.rootsByDirectory.has(key)) return this.rootsByDirectory.get(key);
    const name = this.readName(join(directory, manifest), nameOf);
    const root = name
      ? { directory, name }
      : directory === "."
        ? undefined
        : this.packageRoot(parent(directory), manifest, nameOf);
    this.rootsByDirectory.set(key, root);
    return root;
  }

  private readName(file: string, nameOf: ManifestName): string | undefined {
    try {
      return nameOf(
        fs.readFileSync(path.join(this.workspaceRoot, file), "utf8"),
      );
    } catch {
      return undefined; // No manifest here.
    }
  }

  /** Whether the file has a function or type of this name, not only a method. */
  public declares(file: string, name: string): boolean {
    return this.at(file, name) !== null;
  }

  private at(file: string, symbol: string): ResolvedCall | null {
    return this.symbolsByFile.get(file)?.has(symbol)
      ? { targetFile: file, targetSymbol: symbol }
      : null;
  }
}

function goModuleName(text: string): string | undefined {
  return /^module\s+"?([^\s"]+)/m.exec(text)?.[1];
}

/** `[lib] name` when it is set, otherwise the package name. */
function rustCrateName(text: string): string | undefined {
  const nameIn = (section: string) =>
    new RegExp(
      `^\\[${section}\\]\\s*$(?:\\r?\\n(?!\\[).*)*?\\r?\\nname\\s*=\\s*"([^"]+)"`,
      "m",
    ).exec(text)?.[1];
  const name = nameIn("package");
  return name && (nameIn("lib") ?? name);
}

/** `self::f`, or `crate::f` in the main file of a binary: the function is in the same file. */
function isOwnRoot(sourceFile: string, first: string): boolean {
  return (
    first === "self" ||
    (first === "crate" && path.posix.basename(sourceFile) === "main.rs")
  );
}

/** Where the child modules of a Rust file live: `a/b.rs` -> `a/b`, `a/mod.rs` -> `a`. */
function rustChildDirectory(file: string): string {
  const name = path.posix.basename(file, RUST_EXTENSION);
  return ["mod", "lib", "main"].includes(name)
    ? parent(file)
    : join(parent(file), name);
}

/** The full path and function name of a call, with the import that starts it written out. */
function rustTarget(
  imports: readonly ImportDescriptor[],
  receiver: string,
  callee: string,
): { path: string[]; name: string } | undefined {
  const [first = "", ...rest] = (receiver || callee).split("::");
  const imported = imports.find(({ localName }) => localName === first);
  if (receiver) {
    const start = (imported?.modulePath ?? first).split("::");
    return { path: [...start, ...rest], name: callee };
  }
  // An imported function is the last segment of its own path.
  const segments = imported?.modulePath.split("::") ?? [];
  const name = segments.pop();
  return name ? { path: segments, name } : undefined;
}

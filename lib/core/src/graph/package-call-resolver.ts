import fs from "node:fs";
import path from "node:path";
import { goPackageOf } from "@workspace/contracts";
import type { ImportDescriptor } from "./scope-resolver.js";
import type { StoredNames } from "./stored-names.js";
import { memberName } from "./symbol-names.js";

const GO_MAIN_PACKAGE = "main";
const GO_EXPORTED = /^\p{Lu}/u;
const GO_VERSION = /\/v\d+$/;
type GoDefinitions = Map<string, ResolvedCall[]>;
interface GoPackage {
  regular: GoDefinitions;
  tests: GoDefinitions;
  importable: boolean;
}

const GO_DOT_IMPORT = ".";
const GO_EXTENSION = ".go";
const RUST_EXTENSION = ".rs";
export const GO_TEST_SUFFIX = "_test.go";
/** How `use a::*` ends as a local name. */
const RUST_GLOB = "::*";
/** Every file or folder in these is a crate. */
const RUST_TARGET_FOLDERS = ["src/bin", "tests", "examples", "benches"];

export interface ResolvedCall {
  targetFile: string;
  targetSymbol: string;
}

/** The nearest directory at or above a file that holds a manifest, and the name it declares. */
interface PackageRoot {
  directory: string;
  name: string;
  /** The files that `path = "…"` in a Cargo.toml names, and which of them is the library. */
  rustRoots: readonly string[];
  rustLibrary?: string;
}

/** The folder in which the modules of a crate start, and its first file when that is known. */
interface RustCrate {
  directory: string;
  /** `null` when several crates start in the folder and this one is not known. */
  file?: string | null;
}

type ReadManifest = (
  text: string,
  directory: string,
) => PackageRoot | undefined;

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
  private readonly goIndex = new Map<
    string,
    { packages: Map<string, GoPackage>; importable: string }
  >();
  private readonly goPackageNames = new Map<string, string>();
  private readonly goVariables = new Map<string, ReadonlySet<string>>();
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
    this.goIndex.delete(directory);
    this.goPackageNames.delete(filePath);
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
      const targets = this.resolveGo(sourceFile, imports, receiver, callee);
      return targets.length === 1 ? targets[0] : null;
    }
    return sourceFile.endsWith(RUST_EXTENSION)
      ? this.resolveRust(sourceFile, imports, receiver, callee)
      : null;
  }

  public resolveGo(
    sourceFile: string,
    imports: readonly ImportDescriptor[],
    receiver: string,
    callee: string,
    scoped = false,
  ): ResolvedCall[] {
    const directories = this.goImports(
      sourceFile,
      imports,
      receiver || GO_DOT_IMPORT,
      callee,
    );
    if (directories.size === 0) {
      return receiver
        ? []
        : this.goDefinitions(parent(sourceFile), callee, sourceFile);
    }
    if (directories.size > 1) return [];
    if (!scoped && this.goDeclaresVariable(sourceFile, receiver || callee))
      return [];
    return this.goDefinitions([...directories][0], callee);
  }

  /** An external package has no declaration here. Its path is only a hint for call statistics. */
  public goBinding(source: string, imp: ImportDescriptor) {
    const directory = this.goPackageDirectory(source, imp.modulePath);
    const localName =
      imp.localName ||
      (directory === undefined
        ? path.posix.basename(imp.modulePath.replace(GO_VERSION, ""))
        : this.goPackageName(directory));
    return {
      localName,
      external:
        directory === undefined &&
        !this.goPackageDirectories().has(imp.modulePath),
    };
  }

  private goImports(
    sourceFile: string,
    imports: readonly ImportDescriptor[],
    receiver: string,
    callee: string,
  ) {
    const directories = new Set<string>();
    if (!GO_EXPORTED.test(callee)) return directories;
    for (const { localName, modulePath } of imports) {
      if (localName && localName !== receiver) continue;
      const directory = this.goPackageDirectory(sourceFile, modulePath);
      if (directory === undefined) continue;
      if (!localName && this.goPackageName(directory) !== receiver) continue;
      if (
        receiver === GO_DOT_IMPORT &&
        !this.goDefinitions(directory, callee).length
      )
        continue;
      directories.add(directory);
    }
    return directories;
  }

  private goDefinitions(
    directory: string,
    callee: string,
    sourceFile = "",
  ): ResolvedCall[] {
    const own = this.at(sourceFile, callee);
    if (own) return [own];
    const name = sourceFile
      ? this.goNameOfFile(sourceFile)
      : this.goPackageName(directory);
    // For a file that could not be read the name is unknown, not different.
    if (!sourceFile && !name) return [];
    const pkg = this.goPackages(directory).packages.get(name);
    if (!pkg) return [];
    const regular = pkg.regular.get(callee) ?? [];
    const tests = pkg.tests.get(callee);
    return tests && sourceFile.endsWith(GO_TEST_SUFFIX)
      ? regular.concat(tests)
      : regular;
  }

  private goPackages(directory: string) {
    const known = this.goIndex.get(directory);
    if (known) return known;
    const packages = new Map<string, GoPackage>();
    for (const file of this.goFilesByDirectory.get(directory) ?? []) {
      this.indexGoFile(packages, file);
    }
    const names = [...packages].filter(
      ([name, pkg]) => name && name !== GO_MAIN_PACKAGE && pkg.importable,
    );
    const index = {
      packages,
      importable: names.length === 1 ? names[0][0] : "",
    };
    this.goIndex.set(directory, index);
    return index;
  }

  private indexGoFile(packages: Map<string, GoPackage>, file: string) {
    const name = this.goNameOfFile(file);
    const pkg = packages.get(name) ?? {
      regular: new Map(),
      tests: new Map(),
      importable: false,
    };
    packages.set(name, pkg);
    if (!file.endsWith(GO_TEST_SUFFIX)) pkg.importable = true;
    const definitions = file.endsWith(GO_TEST_SUFFIX) ? pkg.tests : pkg.regular;
    for (const symbol of this.symbolsByFile.get(file) ?? []) {
      const targets = definitions.get(symbol) ?? [];
      targets.push({ targetFile: file, targetSymbol: symbol });
      definitions.set(symbol, targets);
    }
  }

  private goNameOfFile(file: string): string {
    let name = this.goPackageNames.get(file);
    if (name === undefined) {
      name = goPackageOf(this.readText(file));
      this.goPackageNames.set(file, name);
    }
    return name;
  }

  /** `util := T{}`: from there on, `util.Run()` is not the package. Refused for the whole file. */
  private goDeclaresVariable(sourceFile: string, name: string): boolean {
    let names = this.goVariables.get(sourceFile);
    if (!names) {
      names = goVariableNames(this.readText(sourceFile));
      this.goVariables.set(sourceFile, names);
    }
    return names.has(name);
  }

  /** The name in the `package` line, which can differ from the folder (#711). */
  private goPackageName(directory: string): string {
    return this.goPackages(directory).importable;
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
    return this.packageRoot(directory, "go.mod", readGoModule);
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
    if (first === "crate") {
      const crate = this.rustCrateOf(sourceFile);
      return crate && this.rustFileIn(crate, rest);
    }
    const own = this.rustChildDirectory(sourceFile);
    if (first === "self") return this.rustFile(own, rest);
    if (first === "super") return this.rustFile(parent(own), rest);

    return this.rustNamedModuleFile(own, first, rest);
  }

  /** The name of a module here or of another crate; if both exist, which one is meant is unknown. */
  private rustNamedModuleFile(
    own: string,
    first: string,
    rest: readonly string[],
  ): string | undefined {
    const crate = this.rustCrateNamed(first);
    if (crate === null) return undefined;
    if (!crate) return this.rustFile(own, [first, ...rest]);
    return this.rustFile(own, [first])
      ? undefined
      : this.rustFileIn(crate, rest);
  }

  private rustFileIn(
    { directory, file }: RustCrate,
    segments: readonly string[],
  ): string | undefined {
    return segments.length === 0 && file !== undefined
      ? (file ?? undefined)
      : this.rustFile(directory, segments);
  }

  /** The file of a module below a directory. */
  private rustFile(
    start: string,
    segments: readonly string[],
  ): string | undefined {
    let directory = start;
    const remaining = segments.map((segment) => segment.replace(/^r#/, ""));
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

  /** Where the child modules of a Rust file live: `a/b.rs` -> `a/b`, `a/mod.rs` -> `a`. */
  private rustChildDirectory(file: string): string {
    const name = path.posix.basename(file, RUST_EXTENSION);
    return ["mod", "lib", "main"].includes(name) ||
      this.rustCrateOf(file)?.file === file
      ? parent(file)
      : join(parent(file), name);
  }

  /** The crate a file belongs to. Tests, examples and binaries are crates of their own (#712). */
  private rustCrateOf(sourceFile: string): RustCrate | undefined {
    const root = this.rustRoot(parent(sourceFile));
    if (!root) return undefined;
    const crates = [
      { directory: join(root.directory, "src") },
      ...RUST_TARGET_FOLDERS.map((folder) =>
        this.rustTargetIn(join(root.directory, folder), sourceFile),
      ),
      ...root.rustRoots.map((file) => this.rustCrateFrom(file, sourceFile)),
    ].filter(({ directory }) => sourceFile.startsWith(`${directory}/`));
    // The innermost one; what the manifest names comes last and wins over a folder.
    return crates.reduceRight<RustCrate | undefined>(
      (best, crate) =>
        best && best.directory.length >= crate.directory.length ? best : crate,
      undefined,
    );
  }

  /** `tests/a.rs` is a crate, and so is `tests/b/main.rs` with the files next to it. */
  private rustTargetIn(folder: string, sourceFile: string): RustCrate {
    const [first = "", ...inside] = path.posix
      .relative(folder, sourceFile)
      .split("/");
    if (inside.length === 0) return { directory: folder, file: sourceFile };
    const main = join(folder, first, "main.rs");
    return this.symbolsByFile.has(main)
      ? { directory: join(folder, first), file: main }
      : { directory: folder };
  }

  private rustCrateFrom(rootFile: string, sourceFile?: string): RustCrate {
    const directory = parent(rootFile);
    // A library next to it: the modules belong to that one.
    if (this.symbolsByFile.has(join(directory, "lib.rs"))) return { directory };
    const roots = (this.rustRoot(directory)?.rustRoots ?? []).filter(
      (file) => parent(file) === directory,
    );
    if (sourceFile && roots.includes(sourceFile)) {
      return { directory, file: sourceFile };
    }
    return { directory, file: new Set(roots).size > 1 ? null : rootFile };
  }

  /** Where the source of a crate starts; `null` when several crates have the name. */
  private rustCrateNamed(name: string): RustCrate | null | undefined {
    const [directory, ...others] = this.rustCrateDirectories().get(name) ?? [];
    if (directory === undefined) return undefined;
    if (others.length > 0) return null;
    const library = this.rustRoot(directory)?.rustLibrary;
    return library
      ? { directory: parent(library), file: library }
      : { directory: join(directory, "src") };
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
    return this.packageRoot(directory, "Cargo.toml", readCargoPackage);
  }

  private packageRoot(
    directory: string,
    manifest: string,
    read: ReadManifest,
  ): PackageRoot | undefined {
    const key = `${manifest}:${directory}`;
    if (this.rootsByDirectory.has(key)) return this.rootsByDirectory.get(key);
    const root =
      read(this.readText(join(directory, manifest)), directory) ??
      (directory === "."
        ? undefined
        : this.packageRoot(parent(directory), manifest, read));
    this.rootsByDirectory.set(key, root);
    return root;
  }

  /** Empty when there is no such file. */
  private readText(file: string): string {
    try {
      return fs.readFileSync(path.join(this.workspaceRoot, file), "utf8");
    } catch {
      return "";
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

function readGoModule(
  text: string,
  directory: string,
): PackageRoot | undefined {
  const name = /^module\s+"?([^\s"]+)/m.exec(text)?.[1];
  return name ? { directory, name, rustRoots: [] } : undefined;
}

/** Names bound by `a, b := …`, `var a T`, or a parameter or receiver `(a T, b *T)`. */
function goVariableNames(text: string): ReadonlySet<string> {
  const names = new Set<string>();
  const code = text.replace(/\/\/.*/g, "");
  for (const [, list] of code.matchAll(/(?<![\w, \t])([\w, \t]+):=/g)) {
    for (const name of list.match(/\w+/g) ?? []) names.add(name);
  }
  for (const [, name] of code.matchAll(/\bvar[ \t]+(\w+)/g)) names.add(name);
  for (const [, name] of code.matchAll(/[(,]\s*(\w+)[ \t]+(?=[\w*[.])/g)) {
    names.add(name);
  }
  return names;
}

function readCargoPackage(
  text: string,
  directory: string,
): PackageRoot | undefined {
  // `[package]`, `[lib]`, `[[bin]]`: each header with the lines up to the next one.
  const sections = text.split(/^(?=\[)/m);
  const valueIn = (section: string, key: string) =>
    section.match(
      new RegExp(`^[ \\t]*${key}\\s*=\\s*["']([^"']+)["']`, "m"),
    )?.[1];
  const find = (name: string) =>
    sections.find((section) => section.startsWith(`[${name}]`)) ?? "";
  const packageName = valueIn(find("package"), "name");
  if (!packageName) return undefined;

  const rootIn = (section: string) => {
    const file = valueIn(section, "path");
    return file?.endsWith(RUST_EXTENSION)
      ? // Windows projects can write `src\\lib.rs`.
        join(directory, file.replace(/\\+/g, "/"))
      : undefined;
  };
  return {
    directory,
    // `[lib] name` when it is set, otherwise the package name.
    name: valueIn(find("lib"), "name") ?? packageName,
    rustRoots: sections.flatMap((section) => rootIn(section) ?? []),
    rustLibrary: rootIn(find("lib")),
  };
}

/** `self::f`, or `crate::f` in the main file of a binary: the function is in the same file. */
function isOwnRoot(sourceFile: string, first: string): boolean {
  return (
    first === "self" ||
    (first === "crate" && path.posix.basename(sourceFile) === "main.rs")
  );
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

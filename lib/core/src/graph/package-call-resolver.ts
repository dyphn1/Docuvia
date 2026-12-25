import fs from "node:fs";
import path from "node:path";
import type { ImportDescriptor } from "./scope-resolver.js";

const GO_EXTENSION = ".go";
const RUST_EXTENSION = ".rs";
const GO_TEST_SUFFIX = "_test.go";

export interface ResolvedCall {
  targetFile: string;
  targetSymbol: string;
}

/** The nearest directory at or above a file that holds a manifest, and the name it declares. */
interface PackageRoot {
  directory: string;
  name: string;
}

const join = path.posix.join;
const parent = path.posix.dirname;

/**
 * Finds the file a Go or Rust call through a package or module points at (#625, #627). The search
 * follows the import and the manifests (`go.mod`, `Cargo.toml`), never a name alone, so a result is
 * as certain as an import. Anything else is left to the callers that list same-named candidates.
 */
export class PackageCallResolver {
  private readonly symbolsByFile = new Map<string, ReadonlySet<string>>();
  private readonly goFilesByDirectory = new Map<string, Set<string>>();
  private readonly rootsByDirectory = new Map<
    string,
    PackageRoot | undefined
  >();
  private goDirectories: ReadonlyMap<string, string> | undefined;
  private rustCrates: ReadonlyMap<string, string> | undefined;

  public constructor(private readonly workspaceRoot: string) {}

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
      return this.resolveGo(imports, receiver, callee);
    }
    return sourceFile.endsWith(RUST_EXTENSION)
      ? this.resolveRust(sourceFile, imports, receiver, callee)
      : null;
  }

  private resolveGo(
    imports: readonly ImportDescriptor[],
    receiver: string,
    callee: string,
  ): ResolvedCall | null {
    const imported = imports.find(({ localName }) => localName === receiver);
    if (!imported) return null;
    const directory = this.goPackageDirectories().get(imported.modulePath);
    for (const file of this.goFilesByDirectory.get(directory ?? "") ?? []) {
      if (file.endsWith(GO_TEST_SUFFIX)) continue;
      const found = this.at(file, callee);
      if (found) return found;
    }
    return null;
  }

  private goPackageDirectories(): ReadonlyMap<string, string> {
    if (this.goDirectories) return this.goDirectories;
    const directories = new Map<string, string>();
    for (const directory of this.goFilesByDirectory.keys()) {
      const root = this.packageRoot(directory, "go.mod", /^module\s+(\S+)/m);
      if (!root) continue;
      const inside = path.posix.relative(root.directory, directory);
      directories.set(inside ? `${root.name}/${inside}` : root.name, directory);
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
    const target = rustTarget(imports, receiver, callee);
    if (!target) return null;
    // The path names a module, or a type inside one.
    for (const module of [target.path, target.path.slice(0, -1)]) {
      const file = this.rustModuleFile(sourceFile, module);
      const found = file && this.at(file, target.name);
      if (found) return found;
    }
    return null;
  }

  private rustModuleFile(
    sourceFile: string,
    segments: readonly string[],
  ): string | undefined {
    const [first, ...rest] = segments;
    if (!first) return undefined;
    const base = this.rustModuleBase(sourceFile, first);
    if (base === undefined) return undefined;
    let directory = base.directory;
    const remaining = [...base.leading, ...rest];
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

  /** The directory that the first segment of a path starts from. */
  private rustModuleBase(
    sourceFile: string,
    first: string,
  ): { directory: string; leading: string[] } | undefined {
    const own = rustChildDirectory(sourceFile);
    if (first === "self") return { directory: own, leading: [] };
    if (first === "super") return { directory: parent(own), leading: [] };
    if (first === "crate") {
      const root = this.rustRoot(parent(sourceFile));
      return root && { directory: join(root.directory, "src"), leading: [] };
    }
    const crate = this.rustCrateDirectories().get(first);
    return crate
      ? { directory: join(crate, "src"), leading: [] }
      : { directory: own, leading: [first] };
  }

  private rustCrateDirectories(): ReadonlyMap<string, string> {
    if (this.rustCrates) return this.rustCrates;
    const crates = new Map<string, string>();
    for (const file of this.symbolsByFile.keys()) {
      if (!file.endsWith(RUST_EXTENSION)) continue;
      const root = this.rustRoot(parent(file));
      if (root) crates.set(root.name.replaceAll("-", "_"), root.directory);
    }
    this.rustCrates = crates;
    return crates;
  }

  private rustRoot(directory: string): PackageRoot | undefined {
    return this.packageRoot(
      directory,
      "Cargo.toml",
      /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/ms,
    );
  }

  private packageRoot(
    directory: string,
    manifest: string,
    namePattern: RegExp,
  ): PackageRoot | undefined {
    const key = `${manifest}:${directory}`;
    if (this.rootsByDirectory.has(key)) return this.rootsByDirectory.get(key);
    const name = this.readName(join(directory, manifest), namePattern);
    const root = name
      ? { directory, name }
      : directory === "."
        ? undefined
        : this.packageRoot(parent(directory), manifest, namePattern);
    this.rootsByDirectory.set(key, root);
    return root;
  }

  private readName(file: string, pattern: RegExp): string | undefined {
    try {
      const text = fs.readFileSync(path.join(this.workspaceRoot, file), "utf8");
      return pattern.exec(text)?.[1]?.replaceAll('"', "");
    } catch {
      return undefined; // No manifest here.
    }
  }

  private at(file: string, symbol: string): ResolvedCall | null {
    return this.symbolsByFile.get(file)?.has(symbol)
      ? { targetFile: file, targetSymbol: symbol }
      : null;
  }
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

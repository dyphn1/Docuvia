import path from "node:path";
import {
  LinkTypes,
  NODE_KEY_SYMBOL_SEPARATOR,
  type IGraphStore,
  type ParsedAstFileResult,
} from "@workspace/contracts";
import { isPythonFile } from "./language-import-paths.js";
import { PackageCallResolver } from "./package-call-resolver.js";
import type { ScopeResolver } from "./scope-resolver.js";
import {
  exactName,
  indexSymbolNodes,
  type SymbolNames,
} from "./symbol-names.js";

const PASSES_ON: ReadonlySet<string> = new Set([
  LinkTypes.IMPORTS,
  LinkTypes.DEPENDS_ON,
]);

/**
 * What the graph knows about files that are not parsed now. An update parses only what changed, and
 * a call through `index.ts` or `__init__.py` still has to reach the file that declares the name
 * (#678, #680). Asks for one name at a time, because all names of a large project cost much memory.
 */
export class StoredNames {
  private readonly originsByFile = new Map<string, Map<string, number>>();
  private readonly symbolsByFile = new Map<string, Map<string, number>>();

  constructor(private readonly store: IGraphStore) {}

  public declares(file: string, name: string): boolean {
    return name !== file && this.symbolId(file, name) !== undefined;
  }

  /** The node of a symbol, given as `Type.member` or `name`; undefined when several fit. */
  public symbolId(file: string, name: string): number | undefined {
    const { graph } = this.store;
    if (!graph.getSymbolNodes) return graph.findNodeIdByName(file, name);
    let symbols = this.symbolsByFile.get(file);
    if (!symbols) {
      symbols = indexSymbolNodes(graph.getSymbolNodes(file));
      this.symbolsByFile.set(file, symbols);
    }
    return symbols.get(name);
  }

  /** The file that declares a name which `file` imports or passes on. */
  public originOf(file: string, name: string): string | undefined {
    const id = this.origins(file).get(name);
    if (id === undefined) return undefined;
    return this.store.graph
      .getNodeKeyById?.(id)
      ?.split(NODE_KEY_SYMBOL_SEPARATOR)[0];
  }

  /** The files that `file` imports as a whole, such as `use module::*`. */
  public importedFiles(file: string): string[] {
    return [...this.origins(file)]
      .filter(([name, id]) => this.store.graph.getNodeKeyById?.(id) === name)
      .map(([name]) => name);
  }

  private origins(file: string): Map<string, number> {
    const known = this.originsByFile.get(file);
    if (known) return known;
    const id = this.store.graph.findNodeIdByName(file, file);
    const origins = new Map(
      id === undefined
        ? []
        : this.store.graph
            .getOutgoingRelations(id)
            .filter(({ linkType }) => PASSES_ON.has(linkType))
            .map((target) => [target.name, target.id] as const),
    );
    this.originsByFile.set(file, origins);
    return origins;
  }
}

/**
 * Adds the Go, Rust and Python files of the graph, when one of them is parsed again: a package or
 * module is found by the files it consists of. Names are only looked up in the same language.
 */
export function registerIndexedFiles(
  store: IGraphStore,
  resolver: ScopeResolver,
  parsedResults: ParsedAstFileResult[],
): void {
  const extensions = new Set(
    parsedResults
      .filter(
        ({ file }) => PackageCallResolver.supports(file) || isPythonFile(file),
      )
      .map(({ file }) => path.posix.extname(file)),
  );
  if (extensions.size === 0) return;

  const symbolsByFile = new Map<string, SymbolNames>();
  for (const { name, file, nodeKey } of store.graph.getNamesInFiles([
    ...extensions,
  ])) {
    const symbols = symbolsByFile.get(file) ?? { all: [], exact: [] };
    if (name !== file) {
      const exact = exactName(nodeKey);
      symbols.all.push(name, exact);
      symbols.exact.push(exact);
    }
    symbolsByFile.set(file, symbols);
  }
  for (const [file, symbols] of symbolsByFile) {
    resolver.registerIndexedFile(file, symbols);
  }
}

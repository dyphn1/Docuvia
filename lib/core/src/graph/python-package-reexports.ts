import {
  LinkTypes,
  PYTHON_EXTENSIONS,
  type IGraphStore,
  type ParsedAstFileResult,
} from "@workspace/contracts";
import { isPythonFile, isPythonPackageFile } from "./language-import-paths.js";
import type { ScopeResolver } from "./scope-resolver.js";

/**
 * `requests.get()` is defined in another file than `requests/__init__.py`. When that package file
 * is not parsed now, its stored import links still tell where its names come from (#678).
 */
export function registerIndexedReexports(
  store: IGraphStore,
  resolver: ScopeResolver,
  parsedResults: ParsedAstFileResult[],
): void {
  if (!parsedResults.some(({ file }) => isPythonFile(file))) return;

  const fileOfNode = new Map<number, string>();
  const packageNodes: { id: number; file: string }[] = [];
  const declared = new Map<string, Set<string>>();
  for (const { id, name, file } of store.graph.getNamesInFiles(
    PYTHON_EXTENSIONS,
  )) {
    fileOfNode.set(id, file);
    if (!isPythonPackageFile(file)) continue;
    if (name === file) packageNodes.push({ id, file });
    else declared.set(file, (declared.get(file) ?? new Set()).add(name));
  }
  for (const { id, file } of packageNodes) {
    resolver.registerIndexedFile(file, declared.get(file) ?? new Set());
    const reexports = store.graph
      .getOutgoingRelations(id)
      .filter(({ linkType }) => linkType === LinkTypes.IMPORTS)
      .map(
        (target) => [target.name, fileOfNode.get(target.id) ?? file] as const,
      );
    resolver.registerIndexedReexports(file, new Map(reexports));
  }
}

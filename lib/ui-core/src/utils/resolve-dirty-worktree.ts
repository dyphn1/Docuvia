import {
  DOCUVIA_DIR_NAME,
  docuviaFactory,
  LinkTypes,
  TOKENS,
  type IGraphStore,
} from "@workspace/contracts";

/** Issue #523: files that differ from HEAD (staged, unstaged, untracked, deleted, renamed). */
export interface DirtyWorktree {
  changedFiles: number;
}

/**
 * Workspace-relative paths with uncommitted changes; a rename lists both paths. Docuvia's own data
 * directory is left out. Fails open to an empty list, like `resolveGraphFreshness`.
 */
export async function listDirtyFiles(workspaceRoot: string): Promise<string[]> {
  try {
    if (!docuviaFactory.has(TOKENS.GitProvider)) return [];
    const git = docuviaFactory.resolve(TOKENS.GitProvider);
    const changes = await git.getChangedFilesSince(workspaceRoot);
    const paths = changes.flatMap(({ file, oldFile }) =>
      oldFile === undefined ? [file] : [oldFile, file],
    );
    return [...new Set(paths)].filter(
      (file) => !`/${file}`.includes(`/${DOCUVIA_DIR_NAME}/`),
    );
  } catch {
    return [];
  }
}

/** Every path a node key can name. A key is `<file_path>` or `<file_path>#<symbol>` (STOR-005) and
 *  both parts may contain `#`, so each split is kept. */
function pathsInNodeKey(key: string): string[] {
  const parts = key.split("#");
  return parts.map((_, i) => parts.slice(0, i + 1).join("#"));
}

/** The target plus the nodes whose dependents `impact` also reports for it: a file's symbols, or a
 *  symbol's own file. */
function targetNodeIds(store: IGraphStore, id: number, isFile: boolean) {
  const related = isFile
    ? store.graph.getOutgoingRelations(id)
    : store.graph.getIncomingRelations(id);
  return [
    id,
    ...related
      .filter(({ linkType }) => linkType === LinkTypes.CONTAINS)
      .map((relation) => relation.id),
  ];
}

/**
 * The dirty files that are the target's own file or hold one of its confirmed direct dependents.
 * Dependents are matched by node, not by name; same-named calls and runtime candidates are guesses
 * and do not count.
 */
export function selectRelevantDirtyFiles(
  store: IGraphStore,
  target: string,
  dirtyFiles: readonly string[],
): string[] {
  const node = store.graph.findNodeByName(target);
  if (!node) return [];
  const isFile = node.name === node.filePath;
  const relevant = new Set([node.filePath]);
  for (const targetId of targetNodeIds(store, node.id, isFile)) {
    for (const { id } of store.graph.getIncomingRelations(targetId)) {
      const key = store.graph.getNodeKeyById?.(id);
      if (key) pathsInNodeKey(key).forEach((file) => relevant.add(file));
    }
  }
  return dirtyFiles.filter((file) => relevant.has(file));
}

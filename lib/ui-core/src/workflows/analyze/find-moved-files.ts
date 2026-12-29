import path from "node:path";
import {
  ChangedFileStatuses,
  type ChangedFileEntry,
  type IGraphNodesRepo,
} from "@workspace/contracts";

/** Old path to new path. */
export type Moves = Map<string, string>;

/** The renames that Git reports, and two files that traded their names, which it shows as two
 *  modified ones. */
export function findMoves(
  changes: readonly ChangedFileEntry[],
  hashesBefore: ReadonlyMap<string, string | null>,
  hashesAfter: ReadonlyMap<string, string | null>,
): Moves {
  const moves: Moves = new Map();
  const modified: string[] = [];
  for (const { status, file, oldFile } of changes) {
    if (status === ChangedFileStatuses.RENAMED && oldFile)
      moves.set(oldFile, file);
    else if (status === ChangedFileStatuses.MODIFIED) modified.push(file);
  }
  const byContentAfter = new Map(
    modified.map((file) => [hashesAfter.get(file), file]),
  );
  for (const file of modified) {
    const before = hashesBefore.get(file);
    const target = before ? byContentAfter.get(before) : undefined;
    if (!target || target === file) continue;
    if (hashesBefore.get(target) === hashesAfter.get(file))
      moves.set(file, target);
  }
  return moves;
}

/** What a file declares, or nothing when it declares nothing. */
export type Declarations = ReadonlyMap<string, string>;

export function readDeclarations(
  graph: Pick<IGraphNodesRepo, "getSymbolNodes">,
  files: Iterable<string>,
): Declarations {
  const declarations = new Map<string, string>();
  for (const file of files) {
    const names = (graph.getSymbolNodes?.(file) ?? [])
      .map(({ nodeKey }) => nodeKey.slice(file.length))
      .sort();
    if (names.length > 0)
      declarations.set(file, JSON.stringify([path.extname(file), names]));
  }
  return declarations;
}

/**
 * A short file that was renamed and edited at once is a deleted and an added one for Git. When they
 * declare the same names, and no other pair does, it is the same file.
 */
export function pairByDeclarations(
  deleted: Declarations,
  added: Declarations,
): Moves {
  const filesWith = (declarations: Declarations, wanted: string) =>
    [...declarations].filter(([, names]) => names === wanted);
  const moves: Moves = new Map();
  for (const [file, names] of deleted) {
    const targets = filesWith(added, names);
    if (targets.length === 1 && filesWith(deleted, names).length === 1)
      moves.set(file, targets[0][0]);
  }
  return moves;
}

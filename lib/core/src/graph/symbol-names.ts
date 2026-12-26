import {
  NODE_KEY_SYMBOL_SEPARATOR,
  type ParsedAstFileResult,
} from "@workspace/contracts";

export interface SymbolNames {
  /** Every name, members also without their type: `new` and `Glob.new`. */
  all: string[];
  /** As in the node key: `Glob.new` for a member, `parse` for a function of its own. */
  exact: string[];
}

export function memberName(type: string, name: string): string {
  return `${type}.${name}`;
}

export function symbolNamesOf({ data }: ParsedAstFileResult): SymbolNames {
  const functions = data.functions ?? [];
  const exact = [
    ...functions.map(({ name, containerName }) =>
      containerName ? memberName(containerName, name) : name,
    ),
    ...(data.classes ?? []).map(({ name }) => name),
    ...(data.variables ?? []).map(({ name }) => name),
  ];
  return { exact, all: [...exact, ...functions.map(({ name }) => name)] };
}

/**
 * The nodes of one file by name. A file can have `Glob.new` and `GlobBuilder.new`: `new` alone then
 * means neither of them, and a wrong link is worse than one that only leads to the file.
 */
export function indexSymbolNodes(
  nodes: Iterable<{ id: number; nodeKey: string }>,
): Map<string, number> {
  const ids = new Map<string, number>();
  for (const { id, nodeKey } of nodes) {
    const exact = exactName(nodeKey);
    if (exact && !ids.has(exact)) ids.set(exact, id);
  }
  const members = new Map<string, number | undefined>();
  for (const [exact, id] of ids) {
    const name = exact.slice(exact.lastIndexOf(".") + 1);
    if (name !== exact) members.set(name, members.has(name) ? undefined : id);
  }
  for (const [name, only] of members) {
    if (only !== undefined && !ids.has(name)) ids.set(name, only);
  }
  return ids;
}

/** The part of a node key after the file, without the line that tells overloads apart. */
export function exactName(nodeKey: string): string {
  const start = nodeKey.indexOf(NODE_KEY_SYMBOL_SEPARATOR);
  return start < 0 ? "" : nodeKey.slice(start + 1).replace(/@L\d+(#\d+)?$/, "");
}

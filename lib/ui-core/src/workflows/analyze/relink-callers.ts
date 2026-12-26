import { splitNodeKey, type IGraphStore } from "@workspace/contracts";

/**
 * Remembers who links into the files that an update parses again or removes. Afterwards, the
 * returned function names the files whose links may lead elsewhere now, although they did not
 * change: a function was moved, its file was renamed, or a second method got the same name (#710).
 */
export function rememberCallers(
  store: IGraphStore,
  files: readonly string[],
): () => string[] {
  const links = store.graph
    .getExternalIncomingLinks(files)
    .map(({ sourceNodeId, targetNodeKey }) => ({
      caller: store.graph.getNodeKeyById?.(sourceNodeId),
      target: splitNodeKey(targetNodeKey),
    }));
  const linked = new Set(links.map(({ target }) => target.file));
  const before = new Map(
    [...linked].map((file) => [file, symbolsOf(store, file)]),
  );

  return () => {
    const changed = new Map(
      [...before].map(([file, symbols]) => [
        file,
        changedNames(symbols, symbolsOf(store, file)),
      ]),
    );
    const callers = links.flatMap(({ caller, target }) => {
      const names = changed.get(target.file);
      const isAffected = target.symbol
        ? names?.has(lastName(target.symbol))
        : // The file itself: a name in it that several members had, or a glob import.
          names && names.size > 0;
      return caller && isAffected ? [splitNodeKey(caller).file] : [];
    });
    return [...new Set(callers)];
  };
}

function symbolsOf(store: IGraphStore, file: string): Set<string> {
  const nodes = store.graph.getSymbolNodes?.(file) ?? [];
  return new Set(nodes.map(({ nodeKey }) => splitNodeKey(nodeKey).symbol));
}

/** Members count without their type, because a call often names them that way. */
function changedNames(
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
): Set<string> {
  const gone = [...before].filter((symbol) => !after.has(symbol));
  const added = [...after].filter((symbol) => !before.has(symbol));
  return new Set([...gone, ...added].map(lastName));
}

function lastName(symbol: string): string {
  return symbol.slice(symbol.lastIndexOf(".") + 1);
}

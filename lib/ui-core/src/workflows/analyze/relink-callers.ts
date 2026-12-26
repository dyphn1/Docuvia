import path from "node:path";
import {
  LinkTypes,
  splitNodeKey,
  type IGraphStore,
} from "@workspace/contracts";

/** What a file offers to others: its own symbols, and the names that it takes from other files. */
interface FileNames {
  symbols: ReadonlySet<string>;
  /** Imported or passed-on name -> the node key that it leads to. */
  origins: ReadonlyMap<string, string>;
}

const PYTHON_PACKAGE_FILE = "__init__.py";
const RUST_EXTENSION = ".rs";

/**
 * Remembers what the files offer that an update parses again or removes. Afterwards, the returned
 * function names the files whose calls may lead elsewhere now, although they did not change: a
 * function was added, moved or removed, its file was renamed, a second method got the same name, or
 * a file passes on other names (#710, #715).
 */
export function rememberCallers(
  store: IGraphStore,
  projectId: number,
  files: readonly string[],
  /** Whether a Rust file has or had a `pub use`; asked only when its imports changed. */
  hasPubUse: (file: string) => Promise<boolean>,
): () => Promise<string[]> {
  const before = new Map(files.map((file) => [file, namesOf(store, file)]));

  return async () => {
    const callers = new Set<string>();
    for (const [file, old] of before) {
      const now = namesOf(store, file);
      const changed = changedSymbols(old.symbols, now.symbols);
      const moved = changedOrigins(old.origins, now.origins);
      if (
        moved.length > 0 &&
        (!file.endsWith(RUST_EXTENSION) || (await hasPubUse(file)))
      ) {
        for (const nodeKey of moved) {
          for (const name of namesBehind(store, nodeKey)) changed.add(name);
        }
      }
      const sites = store.callSites.getByTargetFunctions(projectId, [
        ...changed,
      ]);
      for (const caller of sites.keys()) {
        if (mayCall(caller, file)) callers.add(caller);
      }
    }
    return [...callers];
  };
}

function namesOf(store: IGraphStore, file: string): FileNames {
  const { graph } = store;
  const nodes = graph.getSymbolNodes?.(file) ?? [];
  const fileId = graph.findNodeIdByName(file, file);
  const relations =
    fileId === undefined ? [] : graph.getOutgoingRelations(fileId);
  return {
    symbols: new Set(
      nodes.map(({ nodeKey }) => splitNodeKey(nodeKey).symbol).filter(Boolean),
    ),
    origins: new Map(
      relations
        .filter(({ linkType }) => passesOn(file, linkType))
        .map(({ id, name }) => [name, graph.getNodeKeyById?.(id) ?? ""]),
    ),
  };
}

/** `export … from`, and the imports of files that others import from. */
function passesOn(file: string, linkType: string): boolean {
  if (linkType === LinkTypes.DEPENDS_ON) return true;
  return (
    linkType === LinkTypes.IMPORTS &&
    (file.endsWith(RUST_EXTENSION) ||
      path.posix.basename(file) === PYTHON_PACKAGE_FILE)
  );
}

/** Members count without their type, because a call often names them that way. */
function changedSymbols(
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
): Set<string> {
  const gone = [...before].filter((symbol) => !after.has(symbol));
  const added = [...after].filter((symbol) => !before.has(symbol));
  return new Set([...gone, ...added].map(lastName));
}

/** The node keys that a file started or stopped to pass on. */
function changedOrigins(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string[] {
  const differing = (
    from: ReadonlyMap<string, string>,
    to: ReadonlyMap<string, string>,
  ) => [...from].filter(([name, key]) => to.get(name) !== key);
  return [...differing(before, after), ...differing(after, before)].map(
    ([, nodeKey]) => nodeKey,
  );
}

/** A symbol and its members, or everything in a file that is passed on as a whole. */
function namesBehind(store: IGraphStore, nodeKey: string): string[] {
  const { file, symbol } = splitNodeKey(nodeKey);
  const symbols = [...namesOf(store, file).symbols];
  return (
    symbol
      ? [symbol, ...symbols.filter((each) => each.startsWith(`${symbol}.`))]
      : symbols
  ).map(lastName);
}

const SCRIPT = /\.[cm]?[jt]sx?$/;
const C_FAMILY = /\.(c|h|cc|cpp|cxx|hh|hpp|hxx)$/;

/** Calls are only resolved within a language. */
function mayCall(caller: string, file: string): boolean {
  for (const family of [SCRIPT, C_FAMILY]) {
    if (family.test(file)) return family.test(caller);
  }
  return path.posix.extname(caller) === path.posix.extname(file);
}

function lastName(symbol: string): string {
  return symbol.slice(symbol.lastIndexOf(".") + 1);
}

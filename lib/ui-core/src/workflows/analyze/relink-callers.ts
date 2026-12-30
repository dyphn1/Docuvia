import {
  goPackageOf,
  isSameLanguage,
  detectLanguageForFile,
  SUPPORTED_LANGUAGES,
  LinkTypes,
  splitNodeKey,
  type IGraphStore,
} from "@workspace/contracts";

/** What a file offers to others: its own symbols, and the names that it takes from other files. */
interface FileNames {
  symbols: ReadonlySet<string>;
  /** Imported or passed-on name -> the node key that it leads to. */
  origins: ReadonlyMap<string, string>;
  /** Node key -> the files that import it: a name above, or this file as a whole. */
  importers: ReadonlyMap<string, readonly string[]>;
}

const NOTHING: FileNames = {
  symbols: new Set(),
  origins: new Map(),
  importers: new Map(),
};
const PYTHON_EXTENSION = ".py";
const RUST_EXTENSION = ".rs";
const GO_EXTENSION = ".go";

export interface RelinkOptions {
  store: IGraphStore;
  projectId: number;
  /** The last update stopped halfway: what the files offered before is not known any more. */
  isInterrupted: boolean;
  /** The text of a file before and after the change. */
  readVersions: (file: string) => Promise<string[]>;
}

/**
 * Remembers what the files offer that an update parses again or removes. Afterwards, the returned
 * function names the files whose links may lead elsewhere now, although they did not change: a
 * function was added, moved or removed, its file was renamed, a second method got the same name, or
 * a file passes on other names (#710, #715).
 */
export function rememberCallers(
  options: RelinkOptions,
  files: readonly string[],
): () => Promise<string[]> {
  const { store, isInterrupted } = options;
  const before = new Map(
    files.map((file) => [file, isInterrupted ? NOTHING : namesOf(store, file)]),
  );
  return async () => {
    const callers = new Set<string>();
    for (const [file, old] of before) {
      for (const caller of await callersAffectedBy(options, file, old)) {
        callers.add(caller);
      }
    }
    return [...callers];
  };
}

/**
 * In `const v = make(); v.run()`, `make` decides which `run` it is. So a changed function ends what a
 * language server said about the files that call one of that name; a changed file ends it for those
 * that import it or something from it, and
 * for its Go package when more than functions changed. Call it before the update, and the
 * result afterwards.
 * shortcut: a changed field or variable of another Go or Rust package is not followed, as the graph
 * has no nodes for them; store what each answer depends on when that shows up.
 */
export function rememberDeclarations(
  { store, projectId, readVersions, isInterrupted }: RelinkOptions,
  files: readonly string[],
): () => Promise<void> {
  const { graph } = store;
  if (!graph.forgetLspCalls) return async () => {};
  // After an interrupted update the graph may have the new functions already.
  const before = new Map(
    files.map((file) => [
      file,
      isInterrupted ? new Map() : declarationsOf(store, file),
    ]),
  );
  const callers = new Set(files.flatMap((file) => usersOf(store, file)));
  return async () => {
    const names = new Set<string>();
    for (const [file, old] of before) {
      for (const name of changedNames(old, declarationsOf(store, file)))
        names.add(name);
    }
    const sites = store.callSites.getByTargetFunctions(projectId, [...names]);
    for (const file of sites.keys()) callers.add(file);
    const reshaped = await reshapedGoFiles(files, readVersions);
    for (const file of goPackagesOf(store, reshaped)) callers.add(file);
    if (callers.size === 0) return;
    await store.withWriteLock(() => graph.forgetLspCalls?.([...callers]));
  };
}

function changedNames(
  old: ReturnType<typeof declarationsOf>,
  now: ReturnType<typeof declarationsOf>,
): string[] {
  return [...new Set([...old.keys(), ...now.keys()])]
    .filter((nodeKey) => old.get(nodeKey) !== now.get(nodeKey))
    .map((nodeKey) => lastName(splitNodeKey(nodeKey).symbol ?? ""));
}

async function reshapedGoFiles(
  files: readonly string[],
  readVersions: RelinkOptions["readVersions"],
): Promise<string[]> {
  const reshaped = [];
  for (const file of files.filter((each) => each.endsWith(GO_EXTENSION))) {
    const outlines = (await readVersions(file)).map(outsideOfGoFunctions);
    // One version alone: the file is new or gone.
    if (outlines.length !== 2 || outlines[0] !== outlines[1])
      reshaped.push(file);
  }
  return reshaped;
}

/** Node key -> hash of its text. */
function declarationsOf(store: IGraphStore, file: string) {
  const nodes = store.graph.getSymbolNodes?.(file) ?? [];
  return new Map(
    nodes.map(({ nodeKey, contentHash }) => [nodeKey, contentHash]),
  );
}

/** The files that import the file, or a symbol of it. */
function usersOf(store: IGraphStore, file: string): string[] {
  const { graph } = store;
  const id = graph.findNodeIdByName(file, file);
  if (id === undefined) return [];
  const symbols = graph
    .getOutgoingRelations(id)
    .filter(({ linkType }) => linkType === LinkTypes.CONTAINS);
  return [id, ...symbols.map((symbol) => symbol.id)].flatMap((nodeId) =>
    importersOf(store, nodeId),
  );
}

const GO_DECLARATION = /^(func|type|var|const|import)\b/;

/**
 * The types, variables and imports of a Go file, without its functions and comments. Relies on
 * gofmt, which puts the end of a function in column 0. A new declaration in column 0 also ends one,
 * so other text can only make a change look larger than it is.
 */
export function outsideOfGoFunctions(text: string): string {
  const outside: string[] = [];
  let isInFunction = false;
  for (const line of text.split(/\r?\n/)) {
    const code = line.replace(/\/\/.*$/, "").trimEnd();
    if (isInFunction && !GO_DECLARATION.test(code)) {
      // `) int {` ends a signature over several lines, and the body follows.
      isInFunction = !/^[})]/.test(code) || code.endsWith("{");
      continue;
    }
    // Without `{`, `(` or `,` at its end, the function is complete on this line.
    isInFunction = code.startsWith("func ") && /[{(,]$/.test(code);
    if (!code.startsWith("func ") && code !== "") outside.push(code);
  }
  return outside.join("\n");
}

function goPackagesOf(store: IGraphStore, files: readonly string[]): string[] {
  const packages = new Set(files.map(folderOf));
  if (packages.size === 0) return [];
  return store.files
    .getAllHashes()
    .map(({ filePath }) => filePath)
    .filter(
      (file) => file.endsWith(GO_EXTENSION) && packages.has(folderOf(file)),
    );
}

const folderOf = (file: string) => file.slice(0, file.lastIndexOf("/") + 1);

async function callersAffectedBy(
  { store, projectId, readVersions }: RelinkOptions,
  file: string,
  old: FileNames,
): Promise<string[]> {
  const now = namesOf(store, file);
  const changed = changedSymbols(old.symbols, now.symbols);
  const moved = changedOrigins(old.origins, now.origins);
  if (moved.length > 0) {
    const versions = await readVersions(file);
    if (mayPassOn(file, versions)) {
      for (const nodeKey of moved) {
        for (const name of namesBehind(store, nodeKey)) changed.add(name);
      }
      for (const alias of versions.flatMap(aliasesIn)) changed.add(alias);
    }
  }
  // A package clause can change how callers see every sibling, even in a file with no functions.
  if (await packageChanged(file, readVersions)) {
    for (const sibling of goPackagesOf(store, [file])) {
      for (const name of declarationsOf(store, sibling).keys()) {
        changed.add(lastName(splitNodeKey(name).symbol));
      }
    }
  }
  if (changed.size === 0) return [];
  const sites = store.callSites.getByTargetFunctions(projectId, [...changed]);
  const importers = [...moved, ...missingImports(file)].flatMap((nodeKey) => [
    ...(old.importers.get(nodeKey) ?? []),
    ...(now.importers.get(nodeKey) ?? []),
  ]);
  // A collision with foo also invalidates import { foo as run }.
  const aliases = aliasCallers(store, file, changed);
  return [...sites.keys(), ...importers, ...aliases].filter((caller) =>
    isSameLanguage(caller, file),
  );
}

function aliasCallers(
  store: IGraphStore,
  file: string,
  names: ReadonlySet<string>,
) {
  if (!isScript(file)) return [];
  return [...names].flatMap((name) =>
    (store.graph.findTopLevelSymbolsNamed?.(name) ?? []).flatMap(({ id }) =>
      store.graph
        .getIncomingRelations(id)
        .filter((row) => row.linkType === LinkTypes.CALLS)
        .map(
          (row) =>
            splitNodeKey(store.graph.getNodeKeyById?.(row.id) ?? "").file,
        ),
    ),
  );
}

export function isScript(file: string) {
  const language = detectLanguageForFile(file);
  return (
    language === SUPPORTED_LANGUAGES.TYPESCRIPT ||
    language === SUPPORTED_LANGUAGES.JAVASCRIPT
  );
}

/** An import of a name that a file does not have leads to the file. In Rust that is mostly an import
 *  of the module, which many files have, and stays right. */
function missingImports(file: string): string[] {
  return file.endsWith(RUST_EXTENSION) ? [] : [file];
}

/** In Rust a name needs `pub use` to be passed on; elsewhere each import can be. */
function mayPassOn(file: string, versions: readonly string[]): boolean {
  if (!file.endsWith(RUST_EXTENSION)) return true;
  return versions.some((text) => /\bpub(\s*\([^)]*\))?\s+use\b/.test(text));
}

/** The graph keeps `f` of `export { f as g }`, but the calls name `g`. */
function aliasesIn(text: string): string[] {
  return [...text.matchAll(/\bas\s+(\w+)/g)].map(([, alias]) => alias);
}

function namesOf(store: IGraphStore, file: string): FileNames {
  const { graph } = store;
  const nodes = graph.getSymbolNodes?.(file) ?? [];
  const fileId = graph.findNodeIdByName(file, file);
  const relations = (
    fileId === undefined ? [] : graph.getOutgoingRelations(fileId)
  ).filter(({ linkType }) => passesOn(file, linkType));
  const origins = relations.map(({ id, name }) => ({
    id,
    name,
    nodeKey: graph.getNodeKeyById?.(id) ?? "",
  }));
  const imported = [
    ...(fileId === undefined ? [] : [{ id: fileId, nodeKey: file }]),
    ...origins,
  ];
  return {
    symbols: new Set(
      nodes.map(({ nodeKey }) => splitNodeKey(nodeKey).symbol).filter(Boolean),
    ),
    origins: new Map(origins.map(({ name, nodeKey }) => [name, nodeKey])),
    importers: new Map(
      imported.map(({ id, nodeKey }) => [nodeKey, importersOf(store, id)]),
    ),
  };
}

/** The files with an `import` or `export … from` that leads to this node. */
function importersOf(store: IGraphStore, nodeId: number): string[] {
  return store.graph
    .getIncomingRelations(nodeId)
    .filter(
      ({ linkType }) =>
        linkType === LinkTypes.IMPORTS || linkType === LinkTypes.DEPENDS_ON,
    )
    .map(({ name }) => name);
}

/** `export … from`, and in Rust and Python the imports, which others can import from here. */
function passesOn(file: string, linkType: string): boolean {
  if (linkType === LinkTypes.DEPENDS_ON) return true;
  return (
    linkType === LinkTypes.IMPORTS &&
    (file.endsWith(RUST_EXTENSION) || file.endsWith(PYTHON_EXTENSION))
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

function lastName(symbol: string): string {
  return symbol.slice(symbol.lastIndexOf(".") + 1);
}

async function packageChanged(
  file: string,
  readVersions: RelinkOptions["readVersions"],
): Promise<boolean> {
  if (!file.endsWith(GO_EXTENSION)) return false;
  const versions = await readVersions(file);
  const [before, after] = versions.map((text) => goPackageOf(text ?? ""));
  return before !== after;
}

import type { Node } from "web-tree-sitter";
import { LanguageNodeTypes as Nodes } from "@workspace/ast-core";
import {
  GitConstants,
  LinkTypes,
  type ParsedAstFileResult,
  type IGraphStore,
} from "@workspace/contracts";
import { buildQualifiedBaseKey } from "./node-key.js";
import { isCFile, LanguageImportPaths } from "./language-import-paths.js";

const DECLARATION = "declaration";
const LINKAGE = "linkage_specification";
const STORAGE = "storage_class_specifier";
const STATIC = "static";
const DECLARATOR = "declarator";
const REFERENCE = "reference_declarator";
const POINTER = "pointer_declarator";
const HEADER = /\.(?:h|hh|hpp|hxx|cuh)$/i;
export const BARE = "bare";
const PREPROCESSOR = "preproc_";

const C_SOURCE = ".c";
/** Their functions are called by the bare name only from the inside. */
const SCOPES = new Set([
  "namespace_definition",
  "class_specifier",
  "struct_specifier",
]);
const TEMPLATE = "template_declaration";
const FIELD = "field_declaration";
const BODY = "body";
const NAME = "name";

type Binding = {
  name: string;
  definition: boolean;
  external: boolean;
  /** In a class, namespace or template: a bare call in C++ may mean this one. */
  scoped?: true;
};
export type CBindings = { cBindings?: Binding[] };

/** The functions that a file declares or defines, without a look into their bodies. */
export function cBindings(root: Node): Binding[] {
  const bindings = new Map<string, Binding>();
  for (const { node, scoped } of declarations(root, false)) {
    if (node.hasError) continue;
    const found = functionName(node);
    if (!found) continue;
    const binding: Binding = {
      name: found.name,
      definition: node.type === Nodes.FUNCTION_DEFINITION,
      external: !node.namedChildren.some(
        (child) => child?.type === STORAGE && child.text === STATIC,
      ),
      ...(scoped || found.qualified ? { scoped: true } : {}),
    };
    bindings.set(JSON.stringify(binding), binding);
  }
  return [...bindings.values()];
}

const FUNCTION_NODES: ReadonlySet<string> = new Set([
  DECLARATION,
  FIELD,
  Nodes.FUNCTION_DEFINITION,
]);

function* declarations(
  root: Node,
  scoped: boolean,
): Generator<{ node: Node; scoped: boolean }> {
  for (const node of root.namedChildren) {
    if (!node) continue;
    if (FUNCTION_NODES.has(node.type)) yield { node, scoped };
    else {
      const inner = innerScope(node, root);
      if (inner) yield* declarations(inner.node, scoped || inner.scoped);
    }
  }
}

/** Where more declarations of the file are: in an include guard, `extern "C"`, a class or alike. */
function innerScope(node: Node, parent: Node) {
  if (SCOPES.has(node.type)) {
    const body = node.childForFieldName(BODY);
    return body && { node: body, scoped: true };
  }
  if (node.type === TEMPLATE) return { node, scoped: true };
  const isTransparent =
    node.type === LINKAGE ||
    parent.type === LINKAGE ||
    node.type.startsWith(PREPROCESSOR);
  return isTransparent ? { node, scoped: false } : undefined;
}

/** `int **f()` and `int &f()` wrap the declarator of the function. */
function functionDeclarator(node: Node) {
  let inner = node.childForFieldName(DECLARATOR);
  while (inner?.type === POINTER || inner?.type === REFERENCE) {
    inner = inner.childForFieldName(DECLARATOR) ?? inner.firstNamedChild;
  }
  return inner?.type === Nodes.FUNCTION_DECLARATOR ? inner : undefined;
}

function functionName(node: Node) {
  let name = functionDeclarator(node)?.childForFieldName(DECLARATOR);
  const qualified = name?.type === Nodes.QUALIFIED_IDENTIFIER;
  while (name?.type === Nodes.QUALIFIED_IDENTIFIER) {
    name = name.childForFieldName(NAME);
  }
  const isName =
    name?.type === Nodes.IDENTIFIER || name?.type === Nodes.FIELD_IDENTIFIER;
  return name && isName ? { name: name.text, qualified } : undefined;
}

function bindingsOf(result: ParsedAstFileResult): Binding[] {
  const data: ParsedAstFileResult["data"] & CBindings = result.data;
  return data.cBindings ?? [];
}

type Evidence = { hash: string; bindings: Binding[] };
type Index = Map<string, Evidence>;
/** Read only for the files that a change can affect. */
export type FileUse = {
  hash: string;
  /** Called name and the node key of the caller. */
  callers: [string, string][];
  /** Each include as written, and the project file that it led to. */
  includes: [string, string | null][];
};

function parseRecord<T>(raw: string | undefined): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

const loadIndex = (store: IGraphStore, key: string): Index =>
  new Map(parseRecord<[string, Evidence][]>(store.meta.get(key)) ?? []);

const useKey = (key: string, file: string) => `${key}/${file}`;

function saveEvidence(
  store: IGraphStore,
  key: string,
  index: Index,
  uses: ReadonlyMap<string, FileUse>,
) {
  for (const file of loadIndex(store, key).keys()) {
    if (!index.has(file)) store.meta.delete?.(useKey(key, file));
  }
  for (const [file, use] of uses) {
    store.meta.set(useKey(key, file), JSON.stringify(use));
  }
  store.meta.set(key, JSON.stringify([...index]));
}

/** For a graph that takes the place of the one that the record describes. */
export function forgetCBindings(store: IGraphStore, projectId: number): void {
  const key = GitConstants.META_KEY_C_BINDINGS_PREFIX + projectId;
  for (const file of loadIndex(store, key).keys()) {
    store.meta.delete?.(useKey(key, file));
  }
  store.meta.delete?.(key);
}

function changedNames(previous: Binding[], current: Binding[]) {
  const remaining = new Map<string, number>();
  const names = new Set<string>();
  for (const binding of previous) {
    const key = JSON.stringify(binding);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  for (const binding of current) {
    const key = JSON.stringify(binding);
    const count = remaining.get(key);
    if (!count) names.add(binding.name);
    else if (count === 1) remaining.delete(key);
    else remaining.set(key, count - 1);
  }
  for (const binding of previous)
    if (remaining.has(JSON.stringify(binding))) names.add(binding.name);
  return names;
}

/** The files that are still in the graph as they were recorded. */
function unchangedFiles(store: IGraphStore, previous: Index): Index {
  const index: Index = new Map();
  if (previous.size === 0) return index;
  for (const { filePath, contentHash } of store.files.getAllHashes()) {
    const row = previous.get(filePath);
    if (row && row.hash === contentHash) index.set(filePath, row);
  }
  return index;
}

/** The names whose meaning can differ for other files now. */
function updateIndex(
  previous: Index,
  index: Index,
  files: Map<string, ParsedAstFileResult>,
) {
  for (const [file, result] of files) {
    index.set(file, { hash: result.hash, bindings: bindingsOf(result) });
  }
  const names = new Set<string>();
  for (const file of new Set([...previous.keys(), ...index.keys()])) {
    const [before, after] = [previous.get(file), index.get(file)];
    if (before === after) continue;
    for (const name of changedNames(
      before?.bindings ?? [],
      after?.bindings ?? [],
    ))
      names.add(name);
  }
  return names;
}

type LinkChange = {
  source: string;
  linkType: string;
  remove?: string;
  add?: string;
};

/**
 * What an update means for the C and C++ files that it does not parse again: only a changed
 * declaration, or a header that came or went, can lead their calls elsewhere. A graph without this
 * record is analyzed in full before it is updated.
 */
export function refreshCCallers(
  store: IGraphStore,
  workspaceRoot: string,
  projectId: number,
  results: ParsedAstFileResult[],
  complete: boolean,
) {
  const files = new Map(
    results
      .filter(({ file }) => isCFile(file))
      .map((result) => [result.file, result]),
  );
  const key = GitConstants.META_KEY_C_BINDINGS_PREFIX + projectId;
  const previous: Index = complete ? new Map() : loadIndex(store, key);
  const index = unchangedFiles(store, previous);
  const names = updateIndex(previous, index, files);
  const uses = new Map<string, FileUse>();
  const changes: LinkChange[] = [];
  const forget = () => forgetCBindings(store, projectId);
  if (!index.size && !previous.size)
    return { files, index, uses, changes, save: forget };

  if (previous.size > 0) {
    const affected = affectedFiles(store, projectId, names, previous, index);
    const paths = new LanguageImportPaths(workspaceRoot, () => false);
    const visit = {
      names,
      before: indexBindings(previous),
      after: indexBindings(index),
      resolve: (file: string, include: string) =>
        paths.resolve(file, include, include),
    };
    for (const file of affected) {
      const use = files.has(file)
        ? undefined
        : readUse(store, key, file, index);
      const moved = use && collectChanges(file, use, visit, changes);
      if (moved) uses.set(file, moved);
    }
  }
  const save = () => saveEvidence(store, key, index, uses);
  return { files, index, uses, changes, save };
}

function readUse(store: IGraphStore, key: string, file: string, index: Index) {
  const use = parseRecord<FileUse>(store.meta.get(useKey(key, file)));
  return use && use.hash === index.get(file)?.hash ? use : undefined;
}

/** The files that call a changed name, or all when a header came or went, as any can include it. */
function affectedFiles(
  store: IGraphStore,
  projectId: number,
  names: Set<string>,
  previous: Index,
  index: Index,
): Iterable<string> {
  const cameOrWent = (from: Index, to: Index) =>
    [...from.keys()].some((file) => HEADER.test(file) && !to.has(file));
  if (cameOrWent(previous, index) || cameOrWent(index, previous))
    return index.keys();
  return store.callSites.getByTargetFunctions(projectId, [...names]).keys();
}

/** Returns the new record of the file when its includes lead elsewhere. */
function collectChanges(
  file: string,
  use: FileUse,
  visit: {
    names: Set<string>;
    before: ReturnType<typeof indexBindings>;
    after: ReturnType<typeof indexBindings>;
    resolve: (file: string, include: string) => string | null;
  },
  changes: LinkChange[],
): FileUse | undefined {
  const includes = use.includes.map(
    ([include]): FileUse["includes"][number] => [
      include,
      visit.resolve(file, include),
    ],
  );
  const movedIncludes = includes.flatMap(([, now], i) => {
    const old = use.includes[i][1];
    return now === old
      ? []
      : [{ remove: old ?? undefined, add: now ?? undefined }];
  });
  for (const moved of movedIncludes)
    changes.push({ source: file, linkType: LinkTypes.IMPORTS, ...moved });

  const hasMoved = movedIncludes.length > 0;
  for (const [name, source] of use.callers) {
    if (!hasMoved && !visit.names.has(name)) continue;
    const remove = headerTarget(visit.before, file, use.includes, name);
    const add = headerTarget(visit.after, file, includes, name);
    if (remove === add) continue;
    changes.push({
      source,
      linkType: LinkTypes.CALLS,
      remove: remove && buildQualifiedBaseKey(remove, name),
      add: add && buildQualifiedBaseKey(add, name),
    });
  }
  return hasMoved ? { ...use, includes } : undefined;
}

export function applyLinkChanges(
  store: IGraphStore,
  changes: readonly LinkChange[],
): void {
  const idOf = (nodeKey: string | undefined) =>
    nodeKey === undefined
      ? undefined
      : store.graph.findNodeIdByNodeKey(nodeKey);
  // All removals first: a name called twice has two changes, and a removal takes both links.
  for (const { source, linkType, remove } of changes) {
    const [sourceNodeId, id] = [idOf(source), idOf(remove)];
    if (sourceNodeId !== undefined && id !== undefined)
      store.graph.deleteLink?.(sourceNodeId, id, linkType);
  }
  for (const { source, linkType, add } of changes) {
    const [sourceNodeId, targetNodeId] = [idOf(source), idOf(add)];
    if (sourceNodeId === undefined || targetNodeId === undefined) continue;
    if (sourceNodeId !== targetNodeId)
      store.graph.insertLink({ sourceNodeId, targetNodeId, linkType });
  }
}

function bareNames(result: ParsedAstFileResult) {
  return new Set(
    result.data.calls
      .filter((call) => call.calleeKind === BARE)
      .map((call) => call.targetFunction),
  );
}

/** What a header has of a function: a prototype for others, its body, or both for two platforms. */
interface Offer {
  isDeclared: boolean;
  hasBody: boolean;
}

function offersOf(bindings: readonly Binding[]): Map<string, Offer> {
  const offers = new Map<string, Offer>();
  for (const { name, definition, external, scoped } of bindings) {
    if (scoped || (!definition && !external)) continue;
    const known = offers.get(name);
    offers.set(name, {
      isDeclared: known?.isDeclared || !definition,
      hasBody: known?.hasBody || definition,
    });
  }
  return offers;
}

function indexBindings(files: Index) {
  /** Null: more than one, so nobody can tell which. */
  const definitions = new Map<string, string | null>();
  const headers = new Map<string, Map<string, Offer>>();
  const scoped = new Set<string>();
  for (const [file, { bindings }] of files) {
    if (HEADER.test(file)) headers.set(file, offersOf(bindings));
    for (const binding of bindings) {
      if (binding.scoped) scoped.add(binding.name);
      // Nobody else can call a static function, so it does not compete either.
      else if (binding.definition && binding.external)
        definitions.set(
          binding.name,
          definitions.has(binding.name) ? null : file,
        );
    }
  }
  return { definitions, headers, scoped };
}

function headerTarget(
  index: ReturnType<typeof indexBindings>,
  caller: string,
  includes: FileUse["includes"],
  name: string,
): string | undefined {
  if (!caller.endsWith(C_SOURCE) && index.scoped.has(name)) return undefined;
  const headers = [...new Set(includes.map(([, header]) => header ?? ""))];
  const offer = (header: string) => index.headers.get(header)?.get(name);
  if (headers.some((header) => offer(header)?.isDeclared)) {
    const definition = index.definitions.get(name);
    if (definition !== undefined) return definition ?? undefined;
  }
  const bodies = headers.filter((header) => offer(header)?.hasBody);
  return bodies.length === 1 ? bodies[0] : undefined;
}

/** For each parsed file: called name -> the file with its definition. Starts the record of the file,
 *  to which the persister adds the callers. */
export function headerTargets(
  {
    files,
    index,
    uses,
  }: Pick<ReturnType<typeof refreshCCallers>, "files" | "index" | "uses">,
  resolve: (file: string, include: string) => string | null,
) {
  const bindings = indexBindings(index);
  const targets = new Map<string, Map<string, string>>();
  for (const [file, result] of files) {
    const includes = result.data.imports.map(
      ({ modulePath }): FileUse["includes"][number] => [
        modulePath,
        resolve(file, modulePath),
      ],
    );
    uses.set(file, { hash: result.hash, callers: [], includes });
    const visible = new Map<string, string>();
    for (const name of bareNames(result)) {
      const target = headerTarget(bindings, file, includes, name);
      if (target) visible.set(name, target);
    }
    targets.set(file, visible);
  }
  return targets;
}

import type { Node } from "web-tree-sitter";
import { LanguageNodeTypes as Nodes } from "@workspace/ast-core";
import {
  GitConstants,
  LinkTypes,
  type ParsedAstFileResult,
  type IGraphStore,
} from "@workspace/contracts";
import { buildQualifiedBaseKey } from "./node-key.js";
import { isCFile } from "./language-import-paths.js";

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

type Binding = { name: string; definition: boolean; external: boolean };
export type CBindings = { cBindings?: Binding[] };

// Only file-scope declarations, including those inside extern "C" and include guards.
export function cBindings(root: Node): Binding[] {
  const bindings: Binding[] = [];
  for (const node of fileScope(root)) {
    if (node.hasError) continue;
    const name = functionName(node);
    if (!name) continue;
    bindings.push({
      name: name.text,
      definition: node.type === Nodes.FUNCTION_DEFINITION,
      external: !node.namedChildren.some(
        (child) => child?.type === STORAGE && child.text === STATIC,
      ),
    });
  }
  return bindings;
}

function* fileScope(root: Node): Generator<Node> {
  // Do not traverse function bodies to find declarations we would discard.
  for (const node of root.namedChildren) {
    if (!node) continue;
    if (node.type === DECLARATION || node.type === Nodes.FUNCTION_DEFINITION)
      yield node;
    else if (
      node.type === LINKAGE ||
      node.type.startsWith(PREPROCESSOR) ||
      root.type === LINKAGE
    )
      yield* fileScope(node);
  }
}

function functionName(node: Node) {
  let fn = node.childForFieldName(DECLARATOR);
  while (fn && (fn.type === POINTER || fn.type === REFERENCE)) {
    fn = fn.childForFieldName(DECLARATOR) ?? fn.firstNamedChild;
  }
  if (fn?.type !== Nodes.FUNCTION_DECLARATOR) return;
  const name = fn.childForFieldName(DECLARATOR);
  return name?.type === Nodes.IDENTIFIER ? name : undefined;
}

function bindingsOf(result: ParsedAstFileResult): Binding[] {
  const data: ParsedAstFileResult["data"] & CBindings = result.data;
  return data.cBindings ?? [];
}

type Evidence = {
  hash: string;
  bindings: Binding[];
  // The call-site table stores positions, but not the projected caller node.
  callers?: [string, string][];
};
type Index = Map<string, Evidence>;

function loadIndex(raw: string | undefined): Index {
  if (!raw) return new Map();
  try {
    const rows: [string, Evidence][] = JSON.parse(raw);
    if (
      Array.isArray(rows) &&
      rows.every(
        ([file, row]) =>
          typeof file === "string" &&
          typeof row.hash === "string" &&
          Array.isArray(row.bindings) &&
          row.bindings.every(
            (binding) =>
              typeof binding.name === "string" &&
              typeof binding.definition === "boolean" &&
              typeof binding.external === "boolean",
          ),
      )
    )
      return new Map(rows);
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof TypeError))
      throw error;
  }
  return new Map();
}

function loadCallers(raw: string | undefined, hash: string) {
  if (!raw) return;
  try {
    const row: Evidence = JSON.parse(raw);
    if (
      row.hash === hash &&
      Array.isArray(row.callers) &&
      row.callers.every(
        (pair) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          pair.every((value) => typeof value === "string"),
      )
    )
      return row.callers;
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof TypeError))
      throw error;
  }
  return undefined;
}

function saveEvidence(
  store: IGraphStore,
  key: string,
  index: Index,
  previous: Index,
) {
  const rows: [string, Evidence][] = [];
  for (const [file, { hash, bindings, callers }] of index) {
    rows.push([file, { hash, bindings }]);
    if (callers && previous.get(file)?.callers !== callers)
      store.meta.set(key + "/" + file, JSON.stringify({ hash, callers }));
  }
  for (const file of previous.keys()) {
    if (!index.has(file)) store.meta.delete?.(key + "/" + file);
  }
  store.meta.set(key, JSON.stringify(rows));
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

function trackedEvidence(store: IGraphStore, key: string, complete: boolean) {
  const previous = complete
    ? new Map<string, Evidence>()
    : loadIndex(store.meta.get(key));
  const index: Index = new Map();
  for (const { filePath, contentHash } of complete
    ? []
    : store.files.getAllHashes()) {
    if (!contentHash || !isCFile(filePath)) continue;
    const cached = previous.get(filePath);
    if (cached?.hash === contentHash) index.set(filePath, cached);
  }
  return { index, previous };
}

function updateIndex(
  previous: Index,
  index: Index,
  files: Map<string, ParsedAstFileResult>,
) {
  const names = new Set<string>();
  for (const [file, { bindings }] of previous) {
    if (!index.has(file))
      for (const binding of bindings) names.add(binding.name);
  }
  for (const [file, result] of files) {
    const bindings = bindingsOf(result);
    for (const name of changedNames(index.get(file)?.bindings ?? [], bindings))
      names.add(name);
    index.set(file, { hash: result.hash, bindings, callers: [] });
  }
  return names;
}

/** Only changed bindings can invalidate another file's calls. Incoming links to
 * unchanged symbols are already reattached by node key in persistLocked. A graph without this
 * evidence is analyzed in full before it is updated. */
export function refreshCCallers(
  store: IGraphStore,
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
  const { index, previous } = trackedEvidence(store, key, complete);
  const names = updateIndex(previous, index, files);
  const changes: CallChange[] = [];
  if (!index.size && !previous.size)
    return { files, index, changes, save: undefined };
  if (!complete && names.size) {
    const before = indexBindings(previous);
    const after = indexBindings(index);
    for (const file of store.callSites
      .getByTargetFunctions(projectId, [...names])
      .keys()) {
      const row = index.get(file);
      if (!row) continue;
      row.callers ??= loadCallers(store.meta.get(key + "/" + file), row.hash);
      collectChanges(store, file, names, row, before, after, changes);
    }
  }
  const save = () => saveEvidence(store, key, index, previous);
  return { files, index, changes, save };
}

type CallChange = { source: string; remove?: string; add?: string };

function collectChanges(
  store: IGraphStore,
  file: string,
  names: Set<string>,
  evidence: Evidence | undefined,
  before: ReturnType<typeof indexBindings>,
  after: ReturnType<typeof indexBindings>,
  changes: CallChange[],
) {
  if (!evidence?.callers?.length) return;
  const id = store.graph.findNodeIdByNodeKey(file);
  if (id === undefined) return;
  const headers = store.graph
    .getOutgoingRelations(id)
    .filter((link) => link.linkType === LinkTypes.IMPORTS)
    .map((link) => link.name);
  for (const [name, source] of evidence.callers) {
    if (!names.has(name)) continue;
    const remove = headerTarget(before, headers, name);
    const add = headerTarget(after, headers, name);
    if (remove !== add)
      changes.push({
        source,
        remove: remove && buildQualifiedBaseKey(remove, name),
        add: add && buildQualifiedBaseKey(add, name),
      });
  }
}

export function applyCallChanges(store: IGraphStore, changes: CallChange[]) {
  for (const { source, remove, add } of changes) {
    const sourceNodeId = store.graph.findNodeIdByNodeKey(source);
    if (sourceNodeId === undefined) continue;
    if (remove) {
      const id = store.graph.findNodeIdByNodeKey(remove);
      if (id !== undefined) store.graph.deleteCallLink?.(sourceNodeId, id);
    }
    if (add) {
      const targetNodeId = store.graph.findNodeIdByNodeKey(add);
      if (targetNodeId !== undefined && sourceNodeId !== targetNodeId)
        store.graph.insertLink({
          sourceNodeId,
          targetNodeId,
          linkType: LinkTypes.CALLS,
        });
    }
  }
}

function bareNames(result: ParsedAstFileResult) {
  return new Set(
    result.data.calls
      .filter((call) => call.calleeKind === BARE)
      .map((call) => call.targetFunction),
  );
}

function indexBindings(files: Index) {
  const definitions = new Map<string, string | null>();
  const headers = new Map<string, Set<string>>();
  for (const [file, result] of files) {
    for (const binding of result.bindings) {
      if (binding.definition) {
        definitions.set(
          binding.name,
          binding.external && !definitions.has(binding.name) ? file : null,
        );
      } else if (binding.external && HEADER.test(file)) {
        const names = headers.get(file) ?? new Set<string>();
        names.add(binding.name);
        headers.set(file, names);
      }
    }
  }
  return { definitions, headers };
}

function headerTarget(
  index: ReturnType<typeof indexBindings>,
  headers: string[],
  name: string,
) {
  const target = index.definitions.get(name);
  if (target && headers.some((header) => index.headers.get(header)?.has(name)))
    return target;
  return undefined;
}

export function headerTargets(
  files: Map<string, ParsedAstFileResult>,
  index: Index,
  resolve: (file: string, include: string) => string | null,
) {
  const bindings = indexBindings(index);
  const targets = new Map<string, Map<string, string>>();
  for (const [file, result] of files) {
    const visible = new Map<string, string>();
    const called = bareNames(result);
    if (!called.size) continue;
    const headers = result.data.imports
      .map((imp) => resolve(file, imp.modulePath))
      .filter((header): header is string => header !== null);
    for (const name of called) {
      const target = headerTarget(bindings, headers, name);
      if (target) visible.set(name, target);
    }
    targets.set(file, visible);
  }
  return targets;
}

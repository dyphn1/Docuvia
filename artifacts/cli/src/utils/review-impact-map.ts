import type { BlastRadiusEntry } from "@workspace/contracts";
import type { ReviewResult } from "@workspace/ui-core";
import { REVIEW_MARKDOWN as TEXT } from "../constants/review-markdown.js";

/** More than this and the map no longer fits on a screen. */
const MAX_MAP_NODES = 12;
const MAX_MAP_EDGES = 20;
/** One level ("lib") says nothing, so a map that is still too large there is trimmed instead. */
const MIN_FOLDER_DEPTH = 2;
const MAX_FOLDER_DEPTH = 6;

/** Linked by name only, so it is a possible dependent, not a confirmed one. */
export const isGuess = (entry: BlastRadiusEntry) =>
  entry.edgeSource !== undefined;

export interface MapEdge {
  from: string;
  to: string;
  guess: boolean;
  dependents: Set<string>;
}

interface FullMap {
  changed: Set<string>;
  nodes: Set<string>;
  edges: Map<string, MapEdge>;
}

function buildMap(
  affected: ReviewResult["affectedNodes"],
  group: (file: string) => string,
): FullMap {
  const map: FullMap = {
    changed: new Set(affected.map(({ file }) => group(file))),
    nodes: new Set(affected.map(({ file }) => group(file))),
    edges: new Map(),
  };
  for (const { file, impactedBy } of affected) {
    for (const entry of impactedBy) {
      const [from, to, guess] = [
        group(file),
        group(entry.name),
        isGuess(entry),
      ];
      if (from === to) continue;
      map.nodes.add(to);
      const key = JSON.stringify([from, to, guess]);
      const edge = map.edges.get(key) ?? {
        from,
        to,
        guess,
        dependents: new Set<string>(),
      };
      edge.dependents.add(entry.name);
      map.edges.set(key, edge);
    }
  }
  return map;
}

/** Files when they fit, otherwise the most detailed folder level that does. */
function readableMap(affected: ReviewResult["affectedNodes"]): {
  map: FullMap;
  grouped: boolean;
} {
  const files = buildMap(affected, (file) => file);
  if (files.nodes.size <= MAX_MAP_NODES) return { map: files, grouped: false };
  const atDepth = (depth: number) =>
    buildMap(
      affected,
      (file) =>
        file.split("/").slice(0, -1).slice(0, depth).join("/") || TEXT.ROOT,
    );
  let map = atDepth(MIN_FOLDER_DEPTH);
  for (let depth = MIN_FOLDER_DEPTH + 1; depth <= MAX_FOLDER_DEPTH; depth++) {
    const deeper = atDepth(depth);
    if (deeper.nodes.size > MAX_MAP_NODES) break;
    map = deeper;
  }
  return { map, grouped: true };
}

/** The strongest arrows that fit, and the names they connect. */
function strongestEdges(edges: MapEdge[]): {
  shown: MapEdge[];
  names: string[];
} {
  const names = new Set<string>();
  const shown: MapEdge[] = [];
  for (const edge of edges) {
    const added = [edge.from, edge.to].filter((name) => !names.has(name));
    if (
      shown.length === MAX_MAP_EDGES ||
      names.size + added.length > MAX_MAP_NODES
    ) {
      continue;
    }
    added.forEach((name) => names.add(name));
    shown.push(edge);
  }
  return { shown, names: [...names] };
}

/** What a reader can take in at once: which places changed, and which places that reaches. */
export interface ImpactMap {
  /** The names are folders, because the files did not fit. */
  grouped: boolean;
  /** Names that contain a change. */
  changed: Set<string>;
  /** Names that have an arrow, in the order of the strongest ones. */
  names: string[];
  edges: MapEdge[];
  /** Arrows left out because the map would be too large. */
  omitted: number;
}

export function impactMap(affected: ReviewResult["affectedNodes"]): ImpactMap {
  const { map, grouped } = readableMap(affected);
  const all = [...map.edges.values()].sort(
    (a, b) => b.dependents.size - a.dependents.size,
  );
  const { shown, names } = strongestEdges(all);
  return {
    grouped,
    changed: map.changed,
    names,
    edges: shown,
    omitted: all.length - shown.length,
  };
}

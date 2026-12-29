import {
  CURRENT_NODE_KEY_FORMAT_VERSION,
  detectLanguageForFile,
  GitConstants,
  SUPPORTED_LANGUAGES,
} from "@workspace/contracts";
import type { IGraphStore } from "@workspace/contracts";

/** GRPH-006's migration guard: true when the graph's stamped `node_key` format version is
 *  missing (pre-Slice graph, or a graph that predates this stamp entirely) or older than what
 *  this codebase currently produces -- an incremental delta re-parse on top of that graph would
 *  silently mix old-flat and new-qualified `node_key` formats in the same project, which
 *  `findNodeIdByNodeKey` cross-file resolution can't tell apart. Callers must force a full
 *  re-ingestion instead of a delta when this is true. */
export function isNodeKeyFormatStale(store: IGraphStore): boolean {
  const stamped = store.meta.get(GitConstants.META_KEY_NODE_KEY_FORMAT_VERSION);
  return stamped !== CURRENT_NODE_KEY_FORMAT_VERSION;
}

/** True for a graph with C or C++ files from an older version or from a snapshot: what the files
 *  declare is not recorded, so an update would leave the calls between them half old (#766). */
export function lacksCBindings(store: IGraphStore, projectId: number): boolean {
  const key = GitConstants.META_KEY_C_BINDINGS_PREFIX + projectId;
  if (store.meta.get(key) !== undefined) return false;
  return store.files.getAllHashes().some(({ filePath }) => {
    const language = detectLanguageForFile(filePath);
    return (
      language === SUPPORTED_LANGUAGES.C || language === SUPPORTED_LANGUAGES.CPP
    );
  });
}

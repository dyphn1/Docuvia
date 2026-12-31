import { GitConstants, type IGraphStore } from "@workspace/contracts";

/** The script files of the graph whose calls may be incomplete after a large change (#815). */
export function readUnprovenFiles(store: IGraphStore): string[] {
  const stored = store.meta.get(GitConstants.META_KEY_CALLS_NOT_PROVEN);
  if (!stored) return [];
  const files: unknown = JSON.parse(stored);
  if (!Array.isArray(files)) return [];
  const tracked = new Set(
    store.files.getAllHashes().map(({ filePath }) => filePath),
  );
  return files.filter((file: string) => tracked.has(file));
}

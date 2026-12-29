import type { L3AnchorRange } from "../interfaces/graph-store.interfaces.js";

/** The region of a decision of which only the file is known. */
export function wholeFile(path: string): L3AnchorRange {
  return { path, startRow: 0, endRow: Number.MAX_SAFE_INTEGER };
}

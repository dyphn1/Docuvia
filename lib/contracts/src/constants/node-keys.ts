/**
 * `node_key` conventions shared across `lib/core` (Tier A's AST persister, `analyze`'s
 * ingestion guard) and `lib/ui-core` (the `node_key` format stamp written/read by
 * `stamp-full-ingestion-for-tier-b.ts` and `node-key-format-guard.ts`). Per Virtual Contracts
 * §8, a value both the Domain Core and the Orchestration layer need lives in contracts rather
 * than being exported from `lib/core`.
 */

/** Format-version stamp this codebase currently produces (GRPH-006) — read/written by the
 *  `analyze` ingestion guard (`node-key-format-guard.ts`) to detect a pre-qualified-key graph
 *  before an incremental delta re-parse would otherwise silently mix the two formats. */
export const CURRENT_NODE_KEY_FORMAT_VERSION = "2";

/** Separates a source file path from the symbol name in a symbol node key (`<file>#<symbol>`). */
export const NODE_KEY_SYMBOL_SEPARATOR = "#";

/** The file and the symbol of a node key; the symbol is empty for the file itself. The line that
 *  tells overloads apart (`@L12`) is left out. */
export function splitNodeKey(nodeKey: string): {
  file: string;
  symbol: string;
} {
  const end = nodeKey.indexOf(NODE_KEY_SYMBOL_SEPARATOR);
  if (end < 0) return { file: nodeKey, symbol: "" };
  return {
    file: nodeKey.slice(0, end),
    symbol: nodeKey.slice(end + 1).replace(/@L\d+(#\d+)?$/, ""),
  };
}

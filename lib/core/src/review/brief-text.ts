import type { DecisionEvidence, FileSides } from "@workspace/contracts";

/** Keeps one careless pattern from filling the brief. */
const MAX_QUOTED_LINES = 5;

/** Lines of one side of `sides` that match, quoted with their position. */
export function quoteLines(
  sides: FileSides,
  side: DecisionEvidence["side"],
  matches: (line: string, index: number) => boolean,
  limit = MAX_QUOTED_LINES,
): DecisionEvidence[] {
  const quoted: DecisionEvidence[] = [];
  for (const [index, line] of (sides[side] ?? "").split(/\r?\n/).entries()) {
    if (quoted.length === limit) break;
    if (matches(line, index)) {
      quoted.push({
        file: sides.file,
        line: index + 1,
        side,
        text: line.trim(),
      });
    }
  }
  return quoted;
}

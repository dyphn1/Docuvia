import {
  DecisionKinds,
  type DecisionItem,
  type FileSides,
} from "@workspace/contracts";
import { quoteLines } from "./brief-text.js";
import { DecisionBriefMessages as Messages } from "./decision-brief-messages.js";
import type { NamedDecision } from "./request.js";

const DESTRUCTIVE =
  /\b(?:drop\s+(?:table|column|database|schema)|truncate|delete\s+from|update\s+\S+\s+set|rename\s+(?:to|column))\b/i;
const COMMENT_LINE = /^\s*(?:--|\/\/|\/?\*|#)/;

const isStatement = (line: string) =>
  line.trim() !== "" && !COMMENT_LINE.test(line);

/** The content without comments, blank lines and indentation, so that those are not an edit. */
function statements(content: string): string {
  return content
    .split(/\r?\n/)
    .filter(isStatement)
    .map((line) => line.trim())
    .join("\n");
}

function decision(
  question: string,
  affected: string,
  evidence: DecisionItem["evidence"],
): NamedDecision[] {
  return [
    {
      kind: DecisionKinds.MIGRATION,
      // Requests speak of a migration, hardly ever of its file name.
      names: ["migration"],
      question,
      affected,
      evidence,
      outdated: [],
    },
  ];
}

function migrationDecision(sides: FileSides): NamedDecision[] {
  const { file, base, head } = sides;
  if (head === undefined) {
    return decision(
      Messages.removeMigration(file),
      Messages.APPLIED_MIGRATION_AFFECTED,
      quoteLines(sides, "base", isStatement, 1),
    );
  }
  if (base === undefined) {
    const destructive = quoteLines(
      sides,
      "head",
      (line) => isStatement(line) && DESTRUCTIVE.test(line),
    );
    return destructive.length > 0
      ? decision(
          Messages.destructiveMigration(file),
          Messages.DESTRUCTIVE_MIGRATION_AFFECTED,
          destructive,
        )
      : decision(
          Messages.addMigration(file),
          Messages.MIGRATION_AFFECTED,
          quoteLines(sides, "head", isStatement, 1),
        );
  }
  if (statements(base) === statements(head)) return [];
  const newLines = (side: "base" | "head", other: string) => {
    const known = new Set(other.split(/\r?\n/));
    return quoteLines(
      sides,
      side,
      (line) => isStatement(line) && !known.has(line),
    );
  };
  return decision(
    Messages.editMigration(file),
    Messages.APPLIED_MIGRATION_AFFECTED,
    [...newLines("base", head), ...newLines("head", base)],
  );
}

/** What a changed migration does to databases that already exist. */
export function migrationDecisions(migrations: FileSides[]): NamedDecision[] {
  return migrations.flatMap(migrationDecision);
}

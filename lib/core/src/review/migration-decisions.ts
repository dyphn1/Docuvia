import {
  DecisionKinds,
  type DecisionItem,
  type FileSides,
} from "@workspace/contracts";
import { quoteLines } from "./brief-text.js";
import { DecisionBriefMessages as Messages } from "./decision-brief-messages.js";

const DESTRUCTIVE =
  /\b(?:drop\s+(?:table|column|database|schema)|truncate|delete\s+from|update\s+\S+\s+set|rename\s+(?:to|column))\b/i;
const COMMENT_LINE = /^\s*(?:--|\/\/|\/?\*|#)/;

const isStatement = (line: string) =>
  line.trim() !== "" && !COMMENT_LINE.test(line);

/** The content without comment lines and spacing, so that a reworded comment is not an edit. */
function statements(content: string): string {
  return content
    .split(/\r?\n/)
    .filter(isStatement)
    .join(" ")
    .replace(/\s+/g, " ");
}

function decision(
  question: string,
  affected: string,
  evidence: DecisionItem["evidence"],
): DecisionItem[] {
  return [
    {
      kind: DecisionKinds.MIGRATION,
      question,
      affected,
      evidence,
      outdated: [],
    },
  ];
}

function migrationDecision(sides: FileSides): DecisionItem[] {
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
  const previous = new Set(base.split(/\r?\n/));
  return decision(
    Messages.editMigration(file),
    Messages.APPLIED_MIGRATION_AFFECTED,
    quoteLines(
      sides,
      "head",
      (line) => isStatement(line) && !previous.has(line),
    ),
  );
}

/** What a changed migration does to databases that already exist. */
export function migrationDecisions(migrations: FileSides[]): DecisionItem[] {
  return migrations.flatMap(migrationDecision);
}

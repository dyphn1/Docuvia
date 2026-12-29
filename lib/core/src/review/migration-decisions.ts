import {
  DecisionKinds,
  type DecisionItem,
  type FileSides,
} from "@workspace/contracts";
import { quoteLines } from "./brief-text.js";
import { DecisionBriefMessages as Messages } from "./decision-brief-messages.js";
import type { NamedDecision } from "./request.js";

const DESTRUCTIVE =
  /\b(?:drop\s+(?:table|column|database|schema)|truncate|delete\s+from|update\s+\S+\s+set|rename\s+(?:to|column))\b/gi;
const COMMENT_LINE = /^\s*(?:--|\/\/|\/?\*|#)/;

/** A string or a comment of SQL. Not a string that is run as SQL, a string over several statements,
 *  which is rather a quote that was read wrongly, or a comment that MySQL runs. */
const SQL_TEXT =
  /(?<!\b(?:exec|execute|immediate|from|format|sp_executesql)[\s(]*N?)'(?:[^';\n]|'')*'|--[^\n]*|^[ \t]*#[^\n]*|\/\*(?!!)[\s\S]*?\*\//gim;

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

/** `content` with blanks for what is not run, so that every position stays the same. Other
 *  languages have their SQL in strings, so only comment lines go there. */
function withoutText(file: string, content: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, " ");
  return file.toLowerCase().endsWith(".sql")
    ? content.replace(SQL_TEXT, blank)
    : content.replace(/^.*$/gm, (line) =>
        COMMENT_LINE.test(line) ? blank(line) : line,
      );
}

/** The statements that destroy data, which can go over several lines, each at its first line. */
function destructiveStatements(sides: FileSides, head: string) {
  const lines = head.split("\n");
  const lineOf = (index: number) => head.slice(0, index).split("\n").length - 1;
  const textAt = new Map<number, string>();
  for (const { 0: match, index } of withoutText(sides.file, head).matchAll(
    DESTRUCTIVE,
  )) {
    const first = lineOf(index);
    if (textAt.has(first)) continue;
    const statement = lines.slice(first, lineOf(index + match.length) + 1);
    textAt.set(first, statement.map((line) => line.trim()).join(" "));
  }
  return quoteLines(sides, "head", (_line, index) => textAt.has(index)).map(
    (quoted) => ({ ...quoted, text: textAt.get(quoted.line - 1)! }),
  );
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
    const destructive = destructiveStatements(sides, head);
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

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

/** What can hide SQL or look like it, each read as one piece, so that a quote inside a comment opens
 *  no string: a body in `$$`, names in quotes, strings and comments. MySQL runs a `/*!` comment.
 *  Strings and names end with their line at the latest, so that a quote that was taken for the start
 *  of one cannot hide the statements below it; the price is a string over two lines that counts. */
const sqlPieces = (string: string) =>
  new RegExp(
    [
      String.raw`(?<tag>\$[^\s$]*\$)(?<body>[\s\S]*?)\k<tag>`,
      String.raw`(?<name>"[^"\n]*"|\[[^\]\n]*\])|(?<tick>${"`"}[^${"`"}\n]*${"`"})`,
      `(?<string>${string})`,
      String.raw`(?<!\d)--[^\n]*|--(?=\s)[^\n]*|^[ \t]*#[^\n]*|\/\*(?!!)[\s\S]*?\*\/`,
    ].join("|"),
    "gm",
  );
/** Only MySQL reads a backslash before a quote as part of the string. */
const SQL_DIALECTS = [
  sqlPieces(String.raw`'(?:[^'\n]|'')*'`),
  sqlPieces(String.raw`'(?:[^'\\\n]|\\.|'')*'`),
];
/** SQL that runs a string. */
const RUNS_STRINGS = /\b(?:exec|execute|prepare|sp_executesql)\b/i;

const blank = (text: string) => text.replace(/[^\n]/g, " ");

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

/** `sql` with blanks for comments and strings, so that every position stays the same. */
function withoutText(sql: string, pieces: RegExp): string {
  const keepsStrings = RUNS_STRINGS.test(sql);
  return sql.replace(pieces, (piece, ...rest) => {
    const { tag, body, name, tick, string } = rest.at(-1) as Record<
      string,
      string | undefined
    >;
    if (tag !== undefined) return tag + withoutText(body ?? "", pieces) + tag;
    return name || tick || (string && keepsStrings) ? piece : blank(piece);
  });
}

/** What of a migration can run, once per way to read it. Where these differ, a deletion in any of
 *  them counts. Other languages have their SQL in strings, so only comment lines go there. */
function runnableTexts(file: string, content: string): string[] {
  return file.toLowerCase().endsWith(".sql")
    ? SQL_DIALECTS.map((pieces) => withoutText(content, pieces))
    : [
        content.replace(/^.*$/gm, (line) =>
          COMMENT_LINE.test(line) ? blank(line) : line,
        ),
      ];
}

/** The statements that destroy data, which can go over several lines, each at its first line. */
function destructiveStatements(sides: FileSides, head: string) {
  const lines = head.split("\n");
  const newlinesIn = (text: string) => text.split("\n").length - 1;
  const textAt = new Map<number, string>();
  for (const text of runnableTexts(sides.file, head)) {
    let line = 0;
    let position = 0;
    for (const { 0: match, index } of text.matchAll(DESTRUCTIVE)) {
      line += newlinesIn(text.slice(position, index));
      position = index;
      const statement = lines.slice(line, line + newlinesIn(match) + 1);
      textAt.set(line, statement.map((each) => each.trim()).join(" "));
    }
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

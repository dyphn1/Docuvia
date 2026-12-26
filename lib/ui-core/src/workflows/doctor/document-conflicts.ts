import fs from "node:fs/promises";
import { UTF8_ENCODING } from "@workspace/contracts";
import { resolveExistingPathWithinWorkspace } from "../../utils/is-path-within-workspace.js";

export const ConflictKinds = {
  /** The repository itself shows which statement is right. */
  CODE: "code",
  /** Only a person can say which statement is wanted. */
  PERSON: "person",
} as const;

export type ConflictKind = (typeof ConflictKinds)[keyof typeof ConflictKinds];

/** The words of one statement and where they stand. */
export interface ConflictQuote {
  file: string;
  /** 1-indexed. */
  line: number;
  text: string;
}

/** Two statements that cannot both hold (#599). */
export interface DocumentConflict {
  /** The question a reader is left with. */
  topic: string;
  kind: ConflictKind;
  a: ConflictQuote;
  b: ConflictQuote;
  /** Why both cannot hold. */
  note?: string;
}

export interface CheckedConflicts {
  /** Both quotes stand in the files, at the lines given here. */
  confirmed: DocumentConflict[];
  /** Left out, because at least one quote is not in its file. */
  dropped: DocumentConflict[];
}

const squeeze = (text: string) => text.replace(/\s+/g, " ").trim();

/** Finds quotes in the files of one workspace. */
class QuoteChecker {
  private readonly files = new Map<string, Promise<string[]>>();

  constructor(private readonly root: string) {}

  /** The quote with its real line, or nothing when no single line of the file contains it. */
  async locate(quote: ConflictQuote): Promise<ConflictQuote | undefined> {
    const wanted = squeeze(quote.text);
    if (wanted === "") return undefined;
    const lines = await this.lines(quote.file);
    // Agents miscount lines more often than they misquote, so the words decide, nearest line first.
    let line: number | undefined;
    for (const [index, content] of lines.entries()) {
      if (!content.includes(wanted)) continue;
      const distance = Math.abs(index + 1 - quote.line);
      if (line === undefined || distance < Math.abs(line - quote.line)) {
        line = index + 1;
      }
    }
    return line === undefined ? undefined : { ...quote, line };
  }

  private lines(file: string): Promise<string[]> {
    let lines = this.files.get(file);
    if (!lines) {
      lines = this.read(file);
      this.files.set(file, lines);
    }
    return lines;
  }

  private async read(file: string): Promise<string[]> {
    const target = resolveExistingPathWithinWorkspace(file, this.root);
    if (target.status !== "ok") return [];
    try {
      const content = await fs.readFile(target.resolvedPath, UTF8_ENCODING);
      return content.split(/\r?\n/).map(squeeze);
    } catch {
      return [];
    }
  }
}

/** Keeps only the conflicts whose two quotes really stand in the files. */
export async function checkConflicts(
  root: string,
  conflicts: DocumentConflict[],
): Promise<CheckedConflicts> {
  const checker = new QuoteChecker(root);
  const result: CheckedConflicts = { confirmed: [], dropped: [] };
  for (const conflict of conflicts) {
    const [a, b] = await Promise.all([
      checker.locate(conflict.a),
      checker.locate(conflict.b),
    ]);
    // The same line twice is not two statements.
    const isPair = a && b && (a.file !== b.file || a.line !== b.line);
    if (isPair) result.confirmed.push({ ...conflict, a, b });
    else result.dropped.push(conflict);
  }
  return result;
}

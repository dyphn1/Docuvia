import {
  DecisionKinds,
  type DecisionItem,
  type FileSides,
} from "@workspace/contracts";
import { quoteLines } from "./brief-text.js";
import { DecisionBriefMessages as Messages } from "./decision-brief-messages.js";

/** A quoted flag, alone or as a parser declares it: `"--out="`, `"-o, --out <file>"`. */
const FLAG_LITERAL =
  /["'`](?:-\w,\s*)?(--[a-z][a-z0-9-]*)(?:=|[= ][<[][^"'`]*)?["'`]/g;
const COMMAND_FILE = /(?:^|\/)commands\/([^/]+)\.[cm]?[jt]sx?$/;

function flagsIn(content: string | undefined): string[] {
  return Array.from((content ?? "").matchAll(FLAG_LITERAL), ([, flag]) => flag);
}

function mentions(flag: string): (line: string) => boolean {
  const whole = new RegExp(`${flag}(?![\\w-])`);
  return (line) => whole.test(line);
}

function removedFlags(
  sources: FileSides[],
  documents: FileSides[],
  unverified: string[],
): DecisionItem[] {
  const kept = new Set(sources.flatMap(({ head }) => flagsIn(head)));
  const removed = new Set(
    sources
      .flatMap(({ base }) => flagsIn(base))
      .filter((flag) => !kept.has(flag)),
  );
  return [...removed].sort().flatMap((flag) => {
    const isMention = mentions(flag);
    // A flag nobody documented may just be an argument passed to another program.
    if (!documents.some(({ base }) => base?.split("\n").some(isMention))) {
      unverified.push(Messages.undocumentedFlag(flag));
      return [];
    }
    return [
      {
        kind: DecisionKinds.CLI_REMOVAL,
        question: Messages.removeFlag(flag),
        affected: Messages.cliAffected(flag),
        evidence: sources
          .flatMap((source) =>
            quoteLines(source, "base", (line) => flagsIn(line).includes(flag)),
          )
          .slice(0, 1),
        outdated: documents.flatMap((document) =>
          quoteLines(document, "head", isMention),
        ),
      },
    ];
  });
}

function removedCommandFiles(sources: FileSides[]): DecisionItem[] {
  return sources.flatMap((source) => {
    const command = COMMAND_FILE.exec(source.file)?.[1];
    if (!command || source.head !== undefined) return [];
    return [
      {
        kind: DecisionKinds.CLI_REMOVAL,
        question: Messages.removeCommand(command),
        affected: Messages.cliAffected(command),
        evidence: quoteLines(source, "base", () => true, 1),
        outdated: [],
      },
    ];
  });
}

/** Commands and flags that users could call before the change and cannot call after it. */
export function cliDecisions(
  sources: FileSides[],
  documents: FileSides[],
  unverified: string[],
): DecisionItem[] {
  return [
    ...removedCommandFiles(sources),
    ...removedFlags(sources, documents, unverified),
  ];
}

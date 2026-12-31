import {
  DecisionKinds,
  type DecisionBriefInput,
  type FileSides,
} from "@workspace/contracts";
import { quoteLines } from "./brief-text.js";
import { DecisionBriefMessages as Messages } from "./decision-brief-messages.js";
import type { NamedDecision } from "./request.js";

/** A quoted flag, alone or as a parser declares it: `"--out="`, `"-o, --out <file>"`. */
const FLAG_LITERAL =
  /["'`](?:-\w,\s*)?(--[a-z][a-z0-9-]*)(?:=|[= ][<[][^"'`]*)?["'`]/g;
/** A quoted word, alone or as a parser declares a command: `"sync"`, `"sync <target>"`. */
const COMMAND_LITERAL = /["'`]([a-z][a-z0-9:-]*)(?:\s+[<[][^"'`]*)?["'`]/g;

function commandsIn(content: string | undefined): string[] {
  return Array.from(
    (content ?? "").matchAll(COMMAND_LITERAL),
    ([, word]) => word,
  );
}

function flagsIn(content: string | undefined): string[] {
  return Array.from((content ?? "").matchAll(FLAG_LITERAL), ([, flag]) => flag);
}

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function mentions(flag: string): (line: string) => boolean {
  const whole = new RegExp(`${flag}(?![\\w-])`);
  return (line) => whole.test(line);
}

const SHORT_FLAG = /^-\w$/;
const BARE = "alone";
const VALUE = "with a value";

/** What a quoted flag accepts. The name of the value does not count, and `[file]` is optional. */
function usesOf(literal: string, flag: string): string[] {
  const at = literal.indexOf(flag);
  const value = literal.slice(at + flag.length, -1);
  const uses = /-\w/.exec(literal.slice(1, at))?.slice() ?? [];
  if (value === "=") return [...uses, "="];
  if (value === "") return [...uses, BARE];
  return [...uses, VALUE, ...(value[1] === "[" ? [BARE] : [])];
}

/** The ways each flag can be used. The parser can lose one while a message keeps the name. */
function flagUses(sources: FileSides[], side: "base" | "head") {
  const literals = new Map<string, string[]>();
  for (const source of sources) {
    for (const [literal, flag] of (source[side] ?? "").matchAll(FLAG_LITERAL))
      literals.set(flag, [...(literals.get(flag) ?? []), literal]);
  }
  return new Map(
    Array.from(literals, ([flag, found]) => {
      const uses = found.map((literal) => usesOf(literal, flag));
      // Next to a declaration with a value, the name alone is only a message.
      const isDeclared = uses.some((use) => use.includes(VALUE));
      const counted = uses.filter((use) => !isDeclared || use.join() !== BARE);
      return [flag, new Set(counted.flat())];
    }),
  );
}

/** `-o` alone means many programs, so the line has to name this one, when its name is known. */
function mentionsShort(
  shorts: string[],
  executables: string[],
): (line: string) => boolean {
  const names = shorts.map(
    (short) => new RegExp(`(?<![\\w-])${short}(?![\\w-])`),
  );
  const programs = executables.map(
    (each) => new RegExp(`(?<![\\w-])${escapeRegExp(each)}(?![\\w-])`),
  );
  return (line) =>
    names.some((name) => name.test(line)) &&
    (programs.length === 0 || programs.some((each) => each.test(line)));
}

function removedFlags(
  sources: FileSides[],
  documents: FileSides[],
  unverified: string[],
  executables: string[],
): NamedDecision[] {
  const kept = new Set(sources.flatMap(({ head }) => flagsIn(head)));
  const before = flagUses(sources, "base");
  const after = flagUses(sources, "head");
  const changed = [...before].flatMap(([flag, uses]) =>
    [...uses].some((use) => !after.get(flag)?.has(use)) ? [flag] : [],
  );
  const removed = new Set(changed.filter((flag) => !kept.has(flag)));
  const lostShorts = (flag: string) =>
    [...(before.get(flag) ?? [])].filter(
      (use) => SHORT_FLAG.test(use) && !after.get(flag)?.has(use),
    );
  const isMentionOf = (flag: string) => {
    const long = mentions(flag);
    const short = mentionsShort(lostShorts(flag), executables);
    return (line: string) => long(line) || short(line);
  };
  for (const flag of changed) {
    if (
      kept.has(flag) &&
      documents.some(({ base }) => base?.split("\n").some(isMentionOf(flag)))
    ) {
      unverified.push(Messages.retainedFlag(flag, lostShorts(flag)));
    }
  }
  return [...removed].sort().flatMap((flag) => {
    const isMention = isMentionOf(flag);
    // A flag nobody documented may just be an argument passed to another program.
    if (!documents.some(({ base }) => base?.split("\n").some(isMention))) {
      unverified.push(Messages.undocumentedFlag(flag));
      return [];
    }
    return [
      {
        kind: DecisionKinds.CLI_REMOVAL,
        names: [flag],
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

/**
 * Commands a document shows as `<executable> <command>` whose name is gone from the source. The
 * name counts, not the file that implements it: files get renamed without users noticing.
 */
function removedCommands(
  sources: FileSides[],
  documents: FileSides[],
  executables: string[],
): NamedDecision[] {
  const kept = new Set(sources.flatMap(({ head }) => commandsIn(head)));
  const removed = new Set(
    sources
      .flatMap(({ base }) => commandsIn(base))
      .filter((command) => !kept.has(command)),
  );
  return [...removed].sort().flatMap((command) => {
    const call = new RegExp(
      `(?:^|[^\\w-])(?:${executables.map(escapeRegExp).join("|")})\\s+${command}(?![\\w-])`,
    );
    const isCall = (line: string) => call.test(line);
    if (!documents.some(({ base }) => base?.split("\n").some(isCall)))
      return [];
    return [
      {
        kind: DecisionKinds.CLI_REMOVAL,
        names: [command],
        question: Messages.removeCommand(command),
        affected: Messages.cliAffected(command),
        evidence: sources
          .flatMap((source) =>
            quoteLines(source, "base", (line) =>
              commandsIn(line).includes(command),
            ),
          )
          .slice(0, 1),
        outdated: documents.flatMap((document) =>
          quoteLines(document, "head", isCall),
        ),
      },
    ];
  });
}

/** Commands and flags that users could call before the change and cannot call after it. */
export function cliDecisions(
  { commandSources, documents, executables }: DecisionBriefInput,
  unverified: string[],
): NamedDecision[] {
  return [
    ...(executables.length > 0
      ? removedCommands(commandSources, documents, executables)
      : []),
    ...removedFlags(commandSources, documents, unverified, executables),
  ];
}

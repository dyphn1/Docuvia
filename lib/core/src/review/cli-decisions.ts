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

/** How each flag can be written: `-o`, `--out=`, `--out <>`, or only `--out`. The name of the value
 *  does not count. A message can keep the name after the parser lost one of them. */
function flagForms(sources: FileSides[], side: "base" | "head") {
  const forms = new Map<string, Set<string>>();
  for (const source of sources) {
    for (const [literal, flag] of (source[side] ?? "").matchAll(FLAG_LITERAL)) {
      const at = literal.indexOf(flag);
      const value = literal.slice(at + flag.length, -1);
      const known = forms.get(flag) ?? new Set();
      forms.set(flag, known);
      known.add(/^[= ]./.test(value) ? `${value[0]}<>` : value);
      const alias = /-\w/.exec(literal.slice(1, at));
      if (alias) known.add(alias[0]);
    }
  }
  return forms;
}

/** The bare name is often only a message, so it counts while no other form with a value is left. */
function lostForm(before: Set<string>, after: Set<string> | undefined) {
  if (!after) return true;
  return [...before].some(
    (form) => !after.has(form) && (form !== "" || !after.has(" <>")),
  );
}

function removedFlags(
  sources: FileSides[],
  documents: FileSides[],
  unverified: string[],
): NamedDecision[] {
  const kept = new Set(sources.flatMap(({ head }) => flagsIn(head)));
  const before = flagForms(sources, "base");
  const after = flagForms(sources, "head");
  const changed = [...before].flatMap(([flag, forms]) =>
    lostForm(forms, after.get(flag)) ? [flag] : [],
  );
  const removed = new Set(changed.filter((flag) => !kept.has(flag)));
  for (const flag of changed) {
    if (
      kept.has(flag) &&
      documents.some(({ base }) => base?.split("\n").some(mentions(flag)))
    ) {
      unverified.push(Messages.retainedFlag(flag));
    }
  }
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
    ...removedFlags(commandSources, documents, unverified),
  ];
}

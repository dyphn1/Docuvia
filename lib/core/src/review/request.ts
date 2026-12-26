import type { DecisionItem } from "@workspace/contracts";

/** A decision together with what a request would have to name to announce it. */
export type NamedDecision = DecisionItem & { names: string[] };

const CHECKLIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+(\S.*)$/;

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The whole name, in any case: "zod" is not in "zodiac" or "@org/zod". A path-like name also has to
 * end there, because "example.com/lib/v2" is another module than "example.com/lib".
 */
function mentions(request: string, name: string): boolean {
  const goesOn = /[/.]/.test(name) ? "[-./]" : "-";
  return new RegExp(
    `(?<![A-Za-z0-9_-]|@[\\w.-]{1,100}/)${escapeRegExp(name)}(?![A-Za-z0-9_]|${goesOn}[A-Za-z0-9])`,
    "i",
  ).test(request);
}

/** Drops the internal names, and says which of them the request leaves out. */
export function compareWithRequest(
  decisions: NamedDecision[],
  request: string | undefined,
): DecisionItem[] {
  return decisions.map(({ names, ...decision }) => {
    if (request === undefined) return decision;
    const unmentioned = [...new Set(names)].filter(
      (name) => !mentions(request, name),
    );
    return { ...decision, unmentioned };
  });
}

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/** The lines outside of code blocks. A block ends at a fence of its own kind, at least as long. */
function proseLines(text: string): string[] {
  let open: string | undefined;
  return text.split(/\r?\n/).map((line) => {
    const [, fence, rest] = FENCE.exec(line) ?? [];
    if (open !== undefined) {
      if (fence?.startsWith(open) && rest.trim() === "") open = undefined;
      return "";
    }
    open = fence;
    return fence ? "" : line;
  });
}

/** The checklist of a request, with the lines an item is wrapped onto. */
export function checklistOf(request: string): string[] {
  const items: string[] = [];
  let inItem = false;
  for (const line of proseLines(request)) {
    const item = CHECKLIST_ITEM.exec(line)?.[1];
    if (item) {
      items.push(item.trim());
      inItem = true;
    } else if (inItem && /^\s+(?![-*+]\s|\d+[.)]\s)\S/.test(line)) {
      items.push(`${items.pop()} ${line.trim()}`);
    } else {
      inItem = false;
    }
  }
  return items;
}

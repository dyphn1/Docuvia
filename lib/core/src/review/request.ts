import type { DecisionItem } from "@workspace/contracts";

/** A decision together with what a request would have to name to announce it. */
export type NamedDecision = DecisionItem & { names: string[] };

const CHECKLIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+(\S.*)$/;

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The name as a whole word, so that "zod" is not found in "zodiac" and "--out" not in "--output". */
function mentions(request: string, name: string): boolean {
  return new RegExp(
    `(?<![A-Za-z0-9_-])${escapeRegExp(name)}(?![A-Za-z0-9_]|-[A-Za-z0-9])`,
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

/** The checklist of a request, outside of code blocks. */
export function checklistOf(request: string): string[] {
  let inFence = false;
  return request.split(/\r?\n/).flatMap((line) => {
    if (/^\s*(?:```|~~~)/.test(line)) inFence = !inFence;
    const item = inFence ? undefined : CHECKLIST_ITEM.exec(line)?.[1];
    return item ? [item.trim()] : [];
  });
}

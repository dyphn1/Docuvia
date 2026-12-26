/** Spells out control characters, so that quoted text cannot steer the terminal it is printed in. */
export function visibleText(text: string): string {
  return text.replace(/[\p{Cc}]/gu, (c) =>
    c === "\t" || c === "\n"
      ? c
      : `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}

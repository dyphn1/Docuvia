import path from "node:path";

/** Languages that call each other share one entry. */
const FAMILIES = [
  /\.[cm]?[jt]sx?$/i,
  /\.(c|h|cc|cpp|cxx|hh|hpp|hxx)$/i,
] as const;

/** Whether code in one file can name something in the other. */
export function isSameLanguage(file: string, other: string): boolean {
  const family = FAMILIES.find((each) => each.test(file));
  if (family) return family.test(other);
  return path.posix.extname(file) === path.posix.extname(other);
}

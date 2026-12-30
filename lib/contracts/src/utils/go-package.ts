/** Read piece by piece: in one expression, comments can be divided in so many ways that a file
 *  without a `package` line takes minutes. */
const SPACE_OR_COMMENT = /\s+|\/\/[^\n]*|\/\*[^]*?\*\//y;
const KEYWORD = /package(?![\p{L}\p{Nd}_])/uy;
const NAME = /[\p{L}_][\p{L}\p{Nd}_]*/uy;

/** The name in the `package` line of a Go file, or `""` when it has none. */
export function goPackageOf(text: string): string {
  let position = 0;
  const read = (pattern: RegExp): string => {
    pattern.lastIndex = position;
    const found = pattern.exec(text)?.[0] ?? "";
    position += found.length;
    return found;
  };
  const skip = () => {
    while (read(SPACE_OR_COMMENT));
  };
  skip();
  if (!read(KEYWORD)) return "";
  skip();
  return read(NAME);
}

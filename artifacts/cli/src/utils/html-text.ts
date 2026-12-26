/** ASCII only, so that a Windows shell that redirects the page to a file cannot garble it. */
export function html(text: string): string {
  return text.replace(
    /[&<>"']|[^\t\n\x20-\x7e]/gu,
    (c) => `&#${c.codePointAt(0)};`,
  );
}

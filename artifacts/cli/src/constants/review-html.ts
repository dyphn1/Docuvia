const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** Text of `docuvia review --format=html` that the pull-request comment does not share. */
export const REVIEW_HTML = {
  TITLE: "Docuvia review",
  CHANGED: "Changed",
  AFFECTED: "Affected",
  LEGEND:
    "An arrow leads to a file that was found in the code to depend on the change; a faint one marked “possible” is only a guess.",
  LEGEND_FOLDERS:
    "Files are grouped by folder. An arrow leads to files that were found in the code to depend on the change; a faint one marked “possible” is only a guess. Effects inside one folder are not drawn; the full list is below.",
  ONLY_POSSIBLE: " (only possible)",
  NO_DRAWING:
    "The map could not be drawn; the lists below hold the same facts.",
  dependents: (n: number, guess: boolean) =>
    guess ? `${n} possible` : count(n, "dependent", "dependents"),
  mapAlt: (boxes: number, arrows: number) =>
    `Impact map with ${count(boxes, "place", "places")} and ${count(arrows, "arrow", "arrows")}; the lists below hold the same information.`,
  summary: (
    baseRef: string | null,
    files: number,
    decisions: number,
    riskLevel: string,
  ) =>
    `${baseRef ? `Compared with ${baseRef}: ` : ""}${count(files, "changed file", "changed files")}, ${count(decisions, "decision", "decisions")} for you. Risk level: ${riskLevel}.`,
  dependentsOf: (file: string, dependents: number) =>
    `${file}: ${count(dependents, "dependent", "dependents")}`,
} as const;

export const REVIEW_HTML_STYLE = `
:root { color-scheme: light dark; --line: #8886; --note: light-dark(#57606a, #9aa4b0); }
body { font: 16px/1.55 system-ui, sans-serif; max-width: 72rem; margin: 2rem auto; padding: 0 1rem; }
h1 { font-size: 1.5rem; margin-bottom: 0; }
h2 { font-size: 1.2rem; margin-top: 2.2rem; border-bottom: 1px solid var(--line); padding-bottom: .3rem; }
h3 { font-size: 1rem; margin: 0; }
ol > li { margin-bottom: 1.4rem; }
code { font: .87em ui-monospace, Consolas, monospace; overflow-wrap: anywhere; }
dt { margin-top: .5rem; color: var(--note); }
dd { margin: 0; padding: .35rem .6rem; border-left: 3px solid var(--line); white-space: pre-wrap; }
.note { color: var(--note); }
.map { overflow-x: auto; }
.map img { max-width: 100%; height: auto; }
details { margin: .5rem 0; }
summary { cursor: pointer; overflow-wrap: anywhere; }
`;

/** Text of `docuvia review --format=markdown`. */
export const REVIEW_MARKDOWN = {
  DECISIONS: "What you need to decide",
  NO_DECISIONS:
    "Nothing found that needs a decision. Checked: supported runtime versions, runtime dependencies, removed commands and flags, and database migrations.",
  BEFORE: "Before:",
  AFTER: "After:",
  OUTDATED: "Still says otherwise:",
  IMPACT: "What it can affect",
  NO_IMPACT: "The graph has no dependents for the changed files.",
  MAP_LEGEND:
    "Thick border: changed file. Solid arrow: confirmed dependent. Dotted arrow: only a possible one.",
  MAP_LEGEND_FOLDERS:
    "Files are grouped by folder. Thick border: contains changed files. Solid arrow: confirmed dependents. Dotted arrow: only possible ones. Effects inside one folder are not drawn; the full list is below.",
  INSIDE_ONE_FOLDER:
    "Every dependent is in the same folder as the change; the full list is below.",
  ROOT: "(root)",
  UNVERIFIED: "Not verified",
  STATIC_ONLY:
    "Effects through shared state, configuration or stored data are not in the map.",
  TRUNCATED: "The rest was cut because it is too long.",
  more: (count: number) => `… and ${count} more`,
  moreArrows: (count: number) => `… and ${count} smaller arrows not drawn`,
  files: (count: number) => (count === 1 ? "1 file" : `${count} files`),
  unconfirmed: (count: number) =>
    `${count} dependents are only possible ones and do not count towards the risk level.`,
  dependents: (riskLevel: string) => `Dependents (risk level: ${riskLevel})`,
  changedFiles: (count: number) => `Changed files (${count})`,
} as const;

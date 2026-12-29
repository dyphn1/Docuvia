import { UI_MESSAGES } from "./ui-messages.js";

/** Text of `docuvia review --format=markdown`. */
export const REVIEW_MARKDOWN = {
  DECISIONS: "What you need to decide",
  NO_DECISIONS: UI_MESSAGES.REVIEW_NO_DECISIONS,
  BEFORE: "Before:",
  AFTER: "After:",
  OUTDATED: "Still says otherwise:",
  NOT_IN_REQUEST: UI_MESSAGES.REVIEW_NOT_IN_REQUEST,
  ASKED: UI_MESSAGES.REVIEW_ASKED_HEADER,
  ASKED_NOTE: UI_MESSAGES.REVIEW_ASKED_NOTE,
  IMPACT: "What it can affect",
  confirmed: (count: number) =>
    `The risk level comes from ${count} confirmed dependent${count === 1 ? "" : "s"}.`,
  LARGE_DIFF:
    "More than 10 files changed, so the risk level is at least MEDIUM.",
  NO_IMPACT:
    "No dependents found for the changed files. That does not prove there are none.",
  MAP_LEGEND:
    "Thick border: changed file. Solid arrow: dependent found in the code. Dotted arrow: only a possible one.",
  MAP_LEGEND_FOLDERS:
    "Files are grouped by folder. Thick border: contains changed files. Solid arrow: dependents found in the code. Dotted arrow: only possible ones. Effects inside one folder are not drawn; the full list is below.",
  INSIDE_ONE_FOLDER:
    "Every dependent is in the same folder as the change; the full list is below.",
  ROOT: "(root)",
  UNVERIFIED: "Not verified",
  STATIC_ONLY:
    "Effects through shared state, configuration, stored data or computed file paths are not in the map.",
  TRUNCATED: "The rest was cut because it is too long.",
  more: (count: number) => `… and ${count} more`,
  moreArrows: (count: number) => `… and ${count} smaller arrows not drawn`,
  files: (count: number) => (count === 1 ? "1 file" : `${count} files`),
  unconfirmed: (count: number) =>
    `${count} dependents are only possible ones and do not count towards the risk level.`,
  dependents: (riskLevel: string) => `Dependents (risk level: ${riskLevel})`,
  changedFiles: (count: number) => `Changed files (${count})`,
} as const;

/** Progress/result messages for the `review` workflow. */
export const REVIEW_MESSAGES = {
  DETECTING_CHANGES: "Detecting changes...",
  DB_NOT_FOUND: 'Local database not found. Please run "docuvia init".',
  HEAD_REQUIRES_BASE_REF:
    "Committed-range review requires a base ref when --head is supplied.",
  HEAD_MUST_MATCH_CHECKED_OUT_HEAD:
    "The --head ref must resolve to the checked-out HEAD commit.",
  BASE_NOT_FOUND: (baseRef: string) =>
    `Git does not know "${baseRef}", so there is nothing to compare with. Check the name, and run "git fetch" if it is new on the remote.`,
} as const;

/** Structured-log event names appended to `review.log` by the `review` workflow. */
export const REVIEW_EVENTS = {
  START: "review.start",
  ERROR: "review.error",
  SUMMARY: "review.summary",
} as const;

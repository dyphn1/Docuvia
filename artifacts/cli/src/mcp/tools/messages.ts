/**
 * Trimmed to the messages the registered tools actually use (per the migration plan's step 9).
 * Old Docuvia's file also carried messages for `context`/`analyze`/`extract`/`clean`/`sync`
 * tools that don't exist in this milestone. Port the rest in alongside each tool as it's rebuilt.
 * Each tool's `withErrorHandling` wrapper prefixes the tool-specific string before `e.message`,
 * so the MCP consumer gets a diagnosable payload without a stack trace.
 */
export const MCP_TOOL_MESSAGES = {
  ERROR_INITIALIZING: "Error initializing Docuvia",
  ERROR_QUERYING: "Error querying Docuvia knowledge graph",
  ERROR_ANALYZING_IMPACT: "Error analyzing impact",
  ERROR_APPLYING_DECISION: "Error applying decision",
  ERROR_GETTING_STATUS: "Error getting Docuvia status",
  ERROR_DETECTING_CHANGES: "Error detecting changes",
  WORKSPACE_ROOT_MISSING: (variable: string, folder: string) =>
    `${variable} names a folder that does not exist: ${folder}`,

  /** Issue #190 -- behavioral tool descriptions. Each description answers three questions for
   *  the calling agent: when to use this tool next to Grep/Glob, what it returns, and how to
   *  read the result's confidence signals. Agent invocation rate is driven almost entirely by
   *  these strings, so they are worded as usage instructions, not feature blurbs. */
  QUERY_TOOL_DESCRIPTION:
    "Look up recorded decisions (why code is the way it is), modules and callers/callees in the local graph. Find code with Grep/Glob/Read as usual; use this for what text search does not show. Read match_type in the response: exact = confirmed symbol/file; keyword/neighbor = lower confidence, cross-check before relying on it. An empty result means unknown (not zero) — run docuvia_status; if Tier B coverage is incomplete, results may be partial.",
  IMPACT_TOOL_DESCRIPTION:
    "Compute the blast radius of a file or symbol: every module that depends on it upstream/downstream, with a risk level (low/medium/high/critical) and any recorded rationale ('why') per dependent. Call this BEFORE editing or deleting a symbol/file so you know who breaks. Returns null when the target isn't in the graph (unknown target, not confirmed-isolated); a non-null but empty blast radius with an incomplete-coverage note may also be incomplete rather than truly dependency-free. A targetUndefined field means nothing defines the target any more but the listed files still call it; a matchedName field means there was no exact match and the answer is for that other name. A graphFreshness field means the graph was built from an older commit than HEAD: the answer is a lower bound until 'docuvia analyze' runs. A dirtyWorktree field means files have uncommitted changes. With included: true the answer covers them; otherwise the graph may not include them and relevantFiles names the ones that make this answer a lower bound.",
  IGNORE_UNCOMMITTED_DESCRIPTION:
    "Leave uncommitted changes out of the answer and compare the graph with HEAD only.",
  STATUS_TOOL_DESCRIPTION:
    "Report knowledge-graph health: project/module/decision counts and Tier B (LSP cross-file) processing coverage. Call this when graph results look empty, stale, or suspiciously low-confidence — if Tier B coverage is below 100%, structural answers may be incomplete until 'docuvia analyze --escalate-to-lsp --full' runs.",
  DETECT_CHANGES_TOOL_DESCRIPTION:
    "Review the workspace against a git ref: what a person has to decide about the change (brief.decisions, with quoted lines), what was not verified (brief.unverified), which files changed, what depends on them, and a risk level. Use it after finishing edits (or with baseRef set to your merge base). Pass the decisions and the unverified items on to the person; do not decide for them, and do not present unverified items as safe.",

  /** Next-step guidance appended as a second content block — agents choose their next action from
   *  tool output content, so each read-path result steers toward the next Docuvia call
   *  (issue #190's invocation-rate lever). */
  QUERY_NEXT_STEP_HINT:
    "Next steps: before editing any file or symbol above, call docuvia_impact on it to see who depends on it.",
  IMPACT_NOT_FOUND_HINT:
    "The target was not found in the knowledge graph — this means unknown, not isolated. Verify the exact name with docuvia_query first; if it exists there but not here, the graph is likely stale or Tier B coverage is incomplete (see docuvia_status).",
  IMPACT_EMPTY_HINT:
    "No dependents found. If Tier B coverage below 100% is reported above, treat this as possibly incomplete — runtime/computed imports are invisible to static analysis — and cross-check with Grep before deleting.",
  REVIEW_NEXT_STEP_HINT:
    "Next steps: tell the person what brief.decisions asks and what brief.unverified could not check; inspect the affected nodes above before committing; call docuvia_impact on any node you're about to change further.",
} as const;

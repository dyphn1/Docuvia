import type {
  DecisionBrief,
  DecisionBriefInput,
  IDecisionBriefService,
} from "@workspace/contracts";
import { cliDecisions } from "./cli-decisions.js";
import { coverageGaps } from "./coverage-gaps.js";
import { DecisionBriefMessages as Messages } from "./decision-brief-messages.js";
import { manifestDecisions } from "./manifest-decisions.js";
import { migrationDecisions } from "./migration-decisions.js";
import { nativeManifestDecisions } from "./native-manifest-decisions.js";
import { workflowDecisions } from "./workflow-decisions.js";
import { checklistOf, compareWithRequest } from "./request.js";

function versionGaps({
  headSha,
  graphSha,
}: DecisionBrief["versions"]): string[] {
  if (headSha === null) return [Messages.UNCOMMITTED];
  if (graphSha === null) return [Messages.UNKNOWN_GRAPH];
  return headSha === graphSha
    ? []
    : [Messages.graphMismatch(graphSha, headSha)];
}

/**
 * Turns the changed files of a review into the questions a person has to answer (#593, #594).
 * Every statement quotes its source, and what could not be checked is listed, not left out.
 */
export class DecisionBriefService implements IDecisionBriefService {
  buildBrief(input: DecisionBriefInput): DecisionBrief {
    const { versions, manifests, nativeManifests, documents, skipped } = input;
    const unverified = versionGaps(versions);
    if (skipped.commandSources) unverified.push(Messages.COMMANDS_NOT_CHECKED);
    if (skipped.documents) unverified.push(Messages.DOCUMENTS_LIMITED);
    const decisions = [
      ...manifestDecisions(manifests, documents, unverified),
      ...nativeManifestDecisions(nativeManifests, documents, unverified),
      ...cliDecisions(input, unverified),
      ...workflowDecisions(input.workflows ?? [], unverified),
      ...migrationDecisions(input.migrations),
    ];
    unverified.push(...coverageGaps(input.changes));
    return {
      versions,
      decisions: compareWithRequest(decisions, input.request),
      unverified: [...new Set(unverified)],
      ...(input.request === undefined
        ? {}
        : { asked: checklistOf(input.request) }),
    };
  }
}

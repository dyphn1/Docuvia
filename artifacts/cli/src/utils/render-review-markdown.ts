import type {
  BlastRadiusEntry,
  DecisionEvidence,
  DecisionItem,
} from "@workspace/contracts";
import type { ReviewResult } from "@workspace/ui-core";
import { REVIEW_MARKDOWN as TEXT } from "../constants/review-markdown.js";

const MAX_MAP_FILES = 6;
const MAX_MAP_DEPENDENTS = 5;
const MAX_LISTED = 50;
const MAX_CODE_LENGTH = 160;
/** GitHub rejects a comment above 65,536 characters; the caller adds a little of its own. */
const MAX_LENGTH = 60_000;

/** Everything quoted comes from the pull request, so none of it may act as markup or a mention. */
function plain(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/[\\`*_[\]<>|~#&]/g, (c) => `&#${c.charCodeAt(0)};`)
    .replace(/@/g, "@\u200b");
}

function code(text: string): string {
  const line = text.replace(/\s+/g, " ").replace(/`/g, "'");
  return `\`${line.length > MAX_CODE_LENGTH ? `${line.slice(0, MAX_CODE_LENGTH)}…` : line}\``;
}

/** Mermaid reads `#<code>;` as a character, which keeps any file name inside its label. */
function label(text: string): string {
  return text.replace(/[^\w./ -]/gu, (c) => `#${c.codePointAt(0)};`);
}

/** Link to the quoted line, when the environment says where the repository is hosted. */
function location(
  { file, line, side }: DecisionEvidence,
  versions: ReviewResult["brief"]["versions"],
): string {
  const place = code(`${file}:${line}`);
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repository } =
    process.env;
  const sha = side === "base" ? versions.baseSha : versions.headSha;
  if (!server || !repository || !sha) return place;
  const path = file.split("/").map(encodeURIComponent).join("/");
  return `[${place}](${server}/${repository}/blob/${sha}/${path}#L${line})`;
}

function details(summary: string, lines: string[]): string {
  const hidden = lines.length - MAX_LISTED;
  const shown = lines.slice(0, MAX_LISTED);
  if (hidden > 0) shown.push(TEXT.more(hidden));
  return `<details><summary>${summary}</summary>\n\n${shown.join("\n")}\n\n</details>`;
}

function renderDecision(
  decision: DecisionItem,
  index: number,
  versions: ReviewResult["brief"]["versions"],
): string {
  const quote = (evidence: DecisionEvidence, note: string) =>
    `- ${note} ${location(evidence, versions)}: ${code(evidence.text)}`;
  return [
    `#### ${index + 1}. ${plain(decision.question)}`,
    "",
    plain(decision.affected),
    "",
    ...decision.evidence.map((e) =>
      quote(e, e.side === "base" ? TEXT.BEFORE : TEXT.AFTER),
    ),
    ...decision.outdated.map((e) => quote(e, TEXT.OUTDATED)),
  ].join("\n");
}

const isGuess = (entry: BlastRadiusEntry) => entry.edgeSource !== undefined;

/** The changed files with the most dependents. Solid arrows are confirmed, dotted ones are not. */
function renderMap(affected: ReviewResult["affectedNodes"]): string {
  const ranked = [...affected].sort(
    (a, b) => b.impactedBy.length - a.impactedBy.length,
  );
  const ids = new Map<string, string>();
  const lines: string[] = ["flowchart LR"];
  const node = (name: string) => {
    let id = ids.get(name);
    if (!id) {
      id = `n${ids.size}`;
      ids.set(name, id);
      lines.push(`  ${id}["${label(name)}"]`);
    }
    return id;
  };
  for (const { file, impactedBy } of ranked.slice(0, MAX_MAP_FILES)) {
    const source = node(file);
    lines.push(`  style ${source} stroke-width:3px`);
    const shown = [...impactedBy]
      .sort((a, b) => Number(isGuess(a)) - Number(isGuess(b)))
      .slice(0, MAX_MAP_DEPENDENTS);
    for (const entry of shown) {
      lines.push(
        `  ${source} ${isGuess(entry) ? "-.->" : "-->"} ${node(entry.name)}`,
      );
    }
    const hidden = impactedBy.length - shown.length;
    if (hidden > 0) {
      lines.push(`  ${source} --- ${source}m(["${TEXT.more(hidden)}"])`);
    }
  }
  const omitted = ranked.length - MAX_MAP_FILES;
  return [
    TEXT.MAP_LEGEND,
    "",
    "```mermaid",
    ...lines,
    "```",
    ...(omitted > 0 ? ["", TEXT.moreFiles(omitted)] : []),
  ].join("\n");
}

function renderUnverified(result: ReviewResult): string {
  const lines = [...result.brief.unverified];
  if (result.unconfirmedCount > 0) {
    lines.push(TEXT.unconfirmed(result.unconfirmedCount));
  }
  lines.push(TEXT.STATIC_ONLY);
  return lines.map((line) => `- ${plain(line)}`).join("\n");
}

/** `review --format=markdown`: what to decide first, then the impact, the gaps, and the details. */
export function renderReviewMarkdown(result: ReviewResult): string {
  const { brief, affectedNodes, filesChanged } = result;
  const dependents = affectedNodes.map(({ file, impactedBy }) => {
    const names = impactedBy
      .slice(0, MAX_MAP_DEPENDENTS)
      .map((entry) => code(entry.name) + (isGuess(entry) ? " (?)" : ""));
    return `- ${code(file)} (${impactedBy.length}): ${names.join(", ")}`;
  });
  const body = [
    `### ${TEXT.DECISIONS}`,
    brief.decisions.length > 0
      ? brief.decisions
          .map((decision, i) => renderDecision(decision, i, brief.versions))
          .join("\n\n")
      : TEXT.NO_DECISIONS,
    `### ${TEXT.IMPACT}`,
    affectedNodes.length > 0 ? renderMap(affectedNodes) : TEXT.NO_IMPACT,
    `### ${TEXT.UNVERIFIED}`,
    renderUnverified(result),
    ...(dependents.length > 0
      ? [details(TEXT.dependents(result.riskLevel), dependents)]
      : []),
    details(
      TEXT.changedFiles(filesChanged.length),
      filesChanged.map(({ file, status }) => `- ${code(file)} (${status})`),
    ),
  ].join("\n\n");
  return body.length > MAX_LENGTH
    ? `${body.slice(0, MAX_LENGTH)}\n\n${TEXT.TRUNCATED}`
    : body;
}

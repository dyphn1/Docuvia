import type { DecisionEvidence, DecisionItem } from "@workspace/contracts";
import type { ReviewResult } from "@workspace/ui-core";
import { REVIEW_MARKDOWN as TEXT } from "../constants/review-markdown.js";
import { impactMap, isGuess } from "./review-impact-map.js";

const MAX_LISTED_DEPENDENTS = 5;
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
    ...(decision.unmentioned?.length
      ? [`**${inert(TEXT.NOT_IN_REQUEST(decision.unmentioned))}**`, ""]
      : []),
    ...decision.evidence.map((e) =>
      quote(e, e.side === "base" ? TEXT.BEFORE : TEXT.AFTER),
    ),
    ...decision.outdated.map((e) => quote(e, TEXT.OUTDATED)),
  ].join("\n");
}

/** Solid arrows are dependents found in the code, dotted ones are only possible. */
function renderMap(affected: ReviewResult["affectedNodes"]): string {
  const { grouped, changed, names, edges, omitted } = impactMap(affected);
  if (names.length === 0) return TEXT.INSIDE_ONE_FOLDER;
  const id = (name: string) => `n${names.indexOf(name)}`;
  const lines = [
    "flowchart LR",
    ...names.map((name) => `  ${id(name)}["${label(name)}"]`),
    ...names
      .filter((name) => changed.has(name))
      .map((name) => `  style ${id(name)} stroke-width:3px`),
    ...edges.map(({ from, to, guess, dependents }) => {
      const count = grouped ? `|"${TEXT.files(dependents.size)}"|` : "";
      return `  ${id(from)} ${guess ? "-.->" : "-->"}${count} ${id(to)}`;
    }),
  ];
  return [
    grouped ? TEXT.MAP_LEGEND_FOLDERS : TEXT.MAP_LEGEND,
    "",
    "```mermaid",
    ...lines,
    "```",
    ...(omitted > 0 ? ["", TEXT.moreArrows(omitted)] : []),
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

/** Like `plain`, and GitHub does not turn an address in it into a link either. */
function inert(text: string): string {
  return plain(text).replace(/:(?=\/\/)|www(?=\.)/gi, "$&\u200b");
}

function renderAsked(asked: string[] | undefined): string[] {
  if (!asked?.length) return [];
  return [
    `### ${TEXT.ASKED}`,
    TEXT.ASKED_NOTE,
    asked.map((item) => `- ${inert(item)}`).join("\n"),
  ];
}

/** `review --format=markdown`: what to decide first, then the impact, the gaps, and the details. */
export function renderReviewMarkdown(result: ReviewResult): string {
  const { brief, affectedNodes, filesChanged } = result;
  const dependents = affectedNodes.map(({ file, impactedBy }) => {
    const names = impactedBy
      .slice(0, MAX_LISTED_DEPENDENTS)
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
    ...renderAsked(brief.asked),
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

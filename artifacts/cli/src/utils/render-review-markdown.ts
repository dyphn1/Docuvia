import type {
  BlastRadiusEntry,
  DecisionEvidence,
  DecisionItem,
} from "@workspace/contracts";
import type { ReviewResult } from "@workspace/ui-core";
import { REVIEW_MARKDOWN as TEXT } from "../constants/review-markdown.js";

/** More than this and the map no longer fits on a screen. */
const MAX_MAP_NODES = 12;
const MAX_MAP_EDGES = 20;
/** One level ("lib") says nothing, so a map that is still too large there is trimmed instead. */
const MIN_FOLDER_DEPTH = 2;
const MAX_FOLDER_DEPTH = 6;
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

const isGuess = (entry: BlastRadiusEntry) => entry.edgeSource !== undefined;

interface MapEdge {
  from: string;
  to: string;
  guess: boolean;
  dependents: Set<string>;
}

interface ImpactMap {
  changed: Set<string>;
  nodes: Set<string>;
  edges: Map<string, MapEdge>;
}

function buildMap(
  affected: ReviewResult["affectedNodes"],
  group: (file: string) => string,
): ImpactMap {
  const map: ImpactMap = {
    changed: new Set(affected.map(({ file }) => group(file))),
    nodes: new Set(affected.map(({ file }) => group(file))),
    edges: new Map(),
  };
  for (const { file, impactedBy } of affected) {
    for (const entry of impactedBy) {
      const [from, to, guess] = [
        group(file),
        group(entry.name),
        isGuess(entry),
      ];
      if (from === to) continue;
      map.nodes.add(to);
      const key = JSON.stringify([from, to, guess]);
      const edge = map.edges.get(key) ?? {
        from,
        to,
        guess,
        dependents: new Set<string>(),
      };
      edge.dependents.add(entry.name);
      map.edges.set(key, edge);
    }
  }
  return map;
}

/** Files when they fit, otherwise the most detailed folder level that does. */
function readableMap(affected: ReviewResult["affectedNodes"]): {
  map: ImpactMap;
  grouped: boolean;
} {
  const files = buildMap(affected, (file) => file);
  if (files.nodes.size <= MAX_MAP_NODES) return { map: files, grouped: false };
  const atDepth = (depth: number) =>
    buildMap(
      affected,
      (file) =>
        file.split("/").slice(0, -1).slice(0, depth).join("/") || TEXT.ROOT,
    );
  let map = atDepth(MIN_FOLDER_DEPTH);
  for (let depth = MIN_FOLDER_DEPTH + 1; depth <= MAX_FOLDER_DEPTH; depth++) {
    const deeper = atDepth(depth);
    if (deeper.nodes.size > MAX_MAP_NODES) break;
    map = deeper;
  }
  return { map, grouped: true };
}

/** The strongest arrows that fit, and the names they connect. */
function strongestEdges(edges: MapEdge[]): {
  shown: MapEdge[];
  names: string[];
} {
  const names = new Set<string>();
  const shown: MapEdge[] = [];
  for (const edge of edges) {
    const added = [edge.from, edge.to].filter((name) => !names.has(name));
    if (
      shown.length === MAX_MAP_EDGES ||
      names.size + added.length > MAX_MAP_NODES
    ) {
      continue;
    }
    added.forEach((name) => names.add(name));
    shown.push(edge);
  }
  return { shown, names: [...names] };
}

/** Solid arrows are confirmed dependents, dotted ones are only possible. */
function renderMap(affected: ReviewResult["affectedNodes"]): string {
  const { map, grouped } = readableMap(affected);
  const edges = [...map.edges.values()].sort(
    (a, b) => b.dependents.size - a.dependents.size,
  );
  const { shown, names } = strongestEdges(edges);
  if (names.length === 0) return TEXT.INSIDE_ONE_FOLDER;
  const id = (name: string) => `n${names.indexOf(name)}`;
  const lines = [
    "flowchart LR",
    ...names.map((name) => `  ${id(name)}["${label(name)}"]`),
    ...names
      .filter((name) => map.changed.has(name))
      .map((name) => `  style ${id(name)} stroke-width:3px`),
    ...shown.map(({ from, to, guess, dependents }) => {
      const count = grouped ? `|"${TEXT.files(dependents.size)}"|` : "";
      return `  ${id(from)} ${guess ? "-.->" : "-->"}${count} ${id(to)}`;
    }),
  ];
  const omitted = edges.length - shown.length;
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

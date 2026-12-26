import type { DecisionEvidence, DecisionItem } from "@workspace/contracts";
import type { ReviewResult } from "@workspace/ui-core";
import { REVIEW_MARKDOWN as TEXT } from "../constants/review-markdown.js";
import {
  REVIEW_HTML as PAGE,
  REVIEW_HTML_STYLE,
} from "../constants/review-html.js";
import { impactMap, isGuess, type ImpactMap } from "./review-impact-map.js";

/** What fits on a box; the lists hold the full paths. */
const MAX_LABEL = 40;
/** The renderer wants commits, in SHA-1 form only. The page does not show them. */
const UNUSED_SHA = "0".repeat(40);

/** ASCII only, so that a Windows shell that redirects the page to a file cannot garble it. */
function html(text: string): string {
  return text.replace(
    /[&<>"']|[^\t\n\x20-\x7e]/gu,
    (c) => `&#${c.codePointAt(0)};`,
  );
}

/** The end of a path says more than its start. The renderer drops control characters, which would
 *  make two names look the same, so they are spelled out. */
function label(text: string): string {
  const visible = text.replace(
    /[\p{Cc}\p{Cs}]/gu,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  const letters = [...visible];
  return letters.length > MAX_LABEL
    ? `…${letters.slice(1 - MAX_LABEL).join("")}`
    : visible;
}

/** Our own map in, PR Lens's document out: the only place that knows its format. */
async function drawMap({ changed, names, edges }: ImpactMap): Promise<string> {
  const { render } = await import("@coldtea/pr-lens-renderer");
  const { parseGraphDoc } = await import("@coldtea/pr-lens-schema");
  const id = (name: string) => `n${names.indexOf(name)}`;
  const doc = parseGraphDoc({
    schemaVersion: "0.3.1",
    kind: "graph",
    title: TEXT.IMPACT,
    lenses: ["architecture"],
    provenance: {
      repo: { owner: "local", name: "repository" },
      base: { sha: UNUSED_SHA },
      head: { sha: UNUSED_SHA },
    },
    // Two columns whatever the size of the change, so the text stays readable.
    lanes: [
      { id: "changed", label: PAGE.CHANGED },
      { id: "affected", label: PAGE.AFFECTED },
    ],
    nodes: names.map((name) => ({
      id: id(name),
      label: label(name),
      kind: "module",
      delta: changed.has(name) ? "modified" : "unchanged",
      lane: changed.has(name) ? "changed" : "affected",
    })),
    edges: edges.map(({ from, to, guess, dependents }, i) => ({
      id: `e${i}`,
      from: id(from),
      to: id(to),
      kind: "dependency",
      delta: "unchanged",
      emphasis: guess ? "muted" : "normal",
      label: PAGE.dependents(dependents.size, guess),
    })),
  });
  const image = (theme: "light" | "dark") =>
    `data:image/svg+xml;base64,${Buffer.from(
      render(doc, { lens: "architecture", theme }).svg,
    ).toString("base64")}`;
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${image("dark")}"><img src="${image("light")}" alt="${html(PAGE.mapAlt(names.length, edges.length))}"></picture>`;
}

async function renderImpact({ affectedNodes }: ReviewResult): Promise<string> {
  if (affectedNodes.length === 0) return `<p>${html(TEXT.NO_IMPACT)}</p>`;
  const map = impactMap(affectedNodes);
  if (map.names.length === 0) return `<p>${html(TEXT.INSIDE_ONE_FOLDER)}</p>`;
  let drawing: string;
  try {
    drawing = await drawMap(map);
  } catch {
    // The decisions matter more than the picture, and the lists hold the same facts.
    return `<p>${html(PAGE.NO_DRAWING)}</p>`;
  }
  return [
    `<p class="note">${html(map.grouped ? PAGE.LEGEND_FOLDERS : PAGE.LEGEND)}</p>`,
    `<div class="map">${drawing}</div>`,
    ...(map.omitted > 0
      ? [`<p class="note">${html(TEXT.moreArrows(map.omitted))}</p>`]
      : []),
  ].join("\n");
}

function renderDecision(decision: DecisionItem): string {
  const quote = (evidence: DecisionEvidence, note: string) =>
    `<dt>${html(note)} <code>${html(`${evidence.file}:${evidence.line}`)}</code></dt><dd><code>${html(evidence.text.trim())}</code></dd>`;
  return [
    `<li><h3>${html(decision.question)}</h3>`,
    ...(decision.unmentioned?.length
      ? [
          `<p><strong>${html(TEXT.NOT_IN_REQUEST(decision.unmentioned))}</strong></p>`,
        ]
      : []),
    `<p>${html(decision.affected)}</p>`,
    "<dl>",
    ...decision.evidence.map((e) =>
      quote(e, e.side === "base" ? TEXT.BEFORE : TEXT.AFTER),
    ),
    ...decision.outdated.map((e) => quote(e, TEXT.OUTDATED)),
    "</dl></li>",
  ].join("\n");
}

function details(summary: string, items: string[]): string {
  return `<details><summary>${html(summary)}</summary><ul>${items
    .map((item) => `<li>${item}</li>`)
    .join("\n")}</ul></details>`;
}

function renderAsked(asked: string[] | undefined): string {
  if (!asked?.length) return "";
  return `<h2>${html(TEXT.ASKED)}</h2>
<p class="note">${html(TEXT.ASKED_NOTE)}</p>
<ul>${asked.map((item) => `<li>${html(item)}</li>`).join("\n")}</ul>
`;
}

/** `review --format=html`: the same brief as the pull-request comment, as one page that works offline. */
export async function renderReviewHtml(result: ReviewResult): Promise<string> {
  const { brief, affectedNodes, filesChanged, unconfirmedCount } = result;
  const unverified = [
    ...brief.unverified,
    ...(unconfirmedCount > 0 ? [TEXT.unconfirmed(unconfirmedCount)] : []),
    TEXT.STATIC_ONLY,
  ];
  const code = (text: string) => `<code>${html(text)}</code>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${html(PAGE.TITLE)}</title>
<style>${REVIEW_HTML_STYLE}</style>
</head>
<body>
<h1>${html(PAGE.TITLE)}</h1>
<p class="note">${html(PAGE.summary(result.baseRef, filesChanged.length, brief.decisions.length, result.riskLevel))}</p>
<h2>${html(TEXT.DECISIONS)}</h2>
${
  brief.decisions.length > 0
    ? `<ol>${brief.decisions.map(renderDecision).join("\n")}</ol>`
    : `<p>${html(TEXT.NO_DECISIONS)}</p>`
}
${renderAsked(brief.asked)}<h2>${html(TEXT.IMPACT)}</h2>
${await renderImpact(result)}
<h2>${html(TEXT.UNVERIFIED)}</h2>
<ul>${unverified.map((gap) => `<li>${html(gap)}</li>`).join("\n")}</ul>
${affectedNodes
  .filter(({ impactedBy }) => impactedBy.length > 0)
  .map(({ file, impactedBy }) =>
    details(
      PAGE.dependentsOf(file, impactedBy.length),
      impactedBy.map(
        (entry) =>
          code(entry.name) + (isGuess(entry) ? html(PAGE.ONLY_POSSIBLE) : ""),
      ),
    ),
  )
  .join("\n")}
${details(
  TEXT.changedFiles(filesChanged.length),
  filesChanged.map(({ file, status }) => `${code(file)} (${html(status)})`),
)}
</body>
</html>`;
}

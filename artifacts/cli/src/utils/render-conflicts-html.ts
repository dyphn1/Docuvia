import {
  ConflictKinds,
  type CheckedConflicts,
  type ConflictQuote,
  type DocumentConflict,
} from "@workspace/ui-core";
import {
  CONFLICTS_HTML as TEXT,
  CONFLICTS_HTML_SCRIPT,
  CONFLICTS_HTML_STYLE,
} from "../constants/conflicts-html.js";
import { REVIEW_HTML_STYLE } from "../constants/review-html.js";
import { html } from "./html-text.js";

/** JSON that cannot end its script element, and stays ASCII like the rest of the page. */
function inlineJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&]|[^\x20-\x7e]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

function renderSide(name: string, value: string, quote: ConflictQuote): string {
  return `<label><input type="radio" name="${name}" value="${value}"> ${html(TEXT.RIGHT)}
<blockquote>${html(quote.text)}</blockquote>
<code>${html(`${quote.file}:${quote.line}`)}</code></label>`;
}

function renderConflict(conflict: DocumentConflict, index: number): string {
  const name = `choice${index}`;
  const others = Object.entries(TEXT.OTHERS).map(
    ([value, text]) =>
      `<label><input type="radio" name="${name}" value="${value}"> ${html(text)}</label>`,
  );
  return `<fieldset>
<legend>${index + 1}. ${html(conflict.topic)}</legend>
<p class="note">${html(conflict.kind === ConflictKinds.PERSON ? TEXT.PERSON : TEXT.CODE)}${conflict.note ? `. ${html(conflict.note)}` : ""}</p>
<div class="pair">
${renderSide(name, "a", conflict.a)}
${renderSide(name, "b", conflict.b)}
</div>
<div class="others">${others.join("\n")}</div>
<label>${html(TEXT.COMMENT)} <input type="text" name="comment${index}"></label>
</fieldset>`;
}

function renderDropped(dropped: DocumentConflict[]): string {
  if (dropped.length === 0) return "";
  const items = dropped.map(
    ({ topic, a, b }) =>
      `<li>${html(topic)}: <code>${html(`${a.file}:${a.line}`)}</code>, <code>${html(`${b.file}:${b.line}`)}</code></li>`,
  );
  return `<details><summary>${html(TEXT.dropped(dropped.length))}</summary><ul>${items.join("\n")}</ul></details>`;
}

/** One page that works offline: both statements side by side, and the answers as text to copy. */
export function renderConflictsHtml({
  confirmed,
  dropped,
}: CheckedConflicts): string {
  // What only a person can settle comes first.
  const conflicts = [
    ...confirmed.filter(({ kind }) => kind === ConflictKinds.PERSON),
    ...confirmed.filter(({ kind }) => kind !== ConflictKinds.PERSON),
  ];
  const data = {
    conflicts,
    others: TEXT.OTHERS,
    open: TEXT.OPEN,
    fileName: TEXT.FILE_NAME,
  };
  const body =
    conflicts.length === 0
      ? `<p>${html(TEXT.NONE)}</p>`
      : `<p class="note">${html(TEXT.summary(conflicts.length))}</p>
<form autocomplete="off">
${conflicts.map(renderConflict).join("\n")}
</form>
<h2>${html(TEXT.RESULT)}</h2>
<p class="note">${html(TEXT.RESULT_NOTE)}</p>
<textarea id="result" readonly aria-label="${html(TEXT.RESULT)}"></textarea>
<p><button type="button" id="download">${html(TEXT.DOWNLOAD)}</button></p>
<script type="application/json" id="data">${inlineJson(data)}</script>
<script>${CONFLICTS_HTML_SCRIPT}</script>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${html(TEXT.TITLE)}</title>
<style>${REVIEW_HTML_STYLE}${CONFLICTS_HTML_STYLE}</style>
</head>
<body>
<h1>${html(TEXT.TITLE)}</h1>
${body}
${renderDropped(dropped)}
</body>
</html>`;
}

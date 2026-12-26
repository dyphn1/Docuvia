import vm from "node:vm";
import { describe, expect, it } from "vitest";
import type { DocumentConflict } from "@workspace/ui-core";
import { CONFLICTS_HTML_SCRIPT } from "../../../src/constants/conflicts-html.js";
import { renderConflictsHtml } from "../../../src/utils/render-conflicts-html.js";

const EVIL = `</script><img src=x onerror="alert('1')">`;

const conflict = (over: Partial<DocumentConflict> = {}): DocumentConflict => ({
  topic: "When to ask?",
  kind: "person",
  a: { file: "README.md", line: 2, text: "Ask before every step." },
  b: { file: "docs/a.md", line: 1, text: "Ask once, 之後不要再問。" },
  ...over,
});

/** Runs the page's own script against a stand-in for the few elements it uses. */
function answersOf(
  page: string,
  chosen: Record<string, string>,
  restored: Record<string, string> = {},
): string {
  const [, json] = page.match(/id="data">([^<]*)<\/script>/)!;
  const result = { value: "" };
  const elements = new Proxy(
    {},
    { get: (_target, name: string) => ({ value: chosen[name] ?? "" }) },
  );
  const byId: Record<string, unknown> = {
    data: { textContent: json },
    result,
    download: { addEventListener: () => undefined },
  };
  const listeners: Record<string, () => void> = {};
  vm.runInNewContext(CONFLICTS_HTML_SCRIPT, {
    addEventListener: (event: string, listener: () => void) => {
      listeners[event] = listener;
    },
    document: {
      getElementById: (id: string) => byId[id],
      querySelector: () => ({ elements, addEventListener: () => undefined }),
    },
  });
  // A browser puts earlier choices back after the script ran, without an input event.
  Object.assign(chosen, restored);
  listeners.pageshow();
  return result.value;
}

describe("renderConflictsHtml()", () => {
  it("[happy] shows both statements with their place, those for a person first", () => {
    const page = renderConflictsHtml({
      confirmed: [
        conflict({ topic: "Which Node?", kind: "code" }),
        conflict({ note: "One of them wastes time" }),
      ],
      dropped: [],
    });
    expect(page.indexOf("1. When to ask?")).toBeGreaterThan(-1);
    expect(page.indexOf("2. Which Node?")).toBeGreaterThan(
      page.indexOf("1. When to ask?"),
    );
    expect(page).toContain("<blockquote>Ask before every step.</blockquote>");
    expect(page).toContain("<code>docs/a.md:1</code>");
    expect(page).toContain("Only a person can decide. One of them wastes time");
    expect(page).toContain("whether they contradict each other was not");
  });

  it("[state-diff] turns the choices into text that names the winning line", () => {
    const page = renderConflictsHtml({
      confirmed: [conflict(), conflict({ topic: "Second" }), conflict()],
      dropped: [],
    });
    const answers = answersOf(page, {
      choice0: "b",
      comment0: " only while planning ",
      choice1: "none",
    });
    expect(answers).toContain(
      "## 1. When to ask?\nRight: docs/a.md:1\n- README.md:2: `Ask before every step.`\n- docs/a.md:1: `Ask once, 之後不要再問。`\nComment: only while planning",
    );
    expect(answers).toContain("## 2. Second\nNot a contradiction");
    expect(answers).toContain("## 3. When to ask?\nnot answered yet");
  });

  it("[state-diff] follows choices that the browser restores", () => {
    const page = renderConflictsHtml({ confirmed: [conflict()], dropped: [] });
    expect(answersOf(page, {}, { choice0: "a" })).toContain(
      "Right: README.md:2",
    );
  });

  it("[invalid-input] keeps quoted text from acting as markup or script", () => {
    const quote = { file: EVIL, line: 1, text: EVIL };
    const evil = conflict({ topic: EVIL, note: EVIL, a: quote, b: quote });
    const page = renderConflictsHtml({ confirmed: [evil], dropped: [evil] });
    expect(page).not.toContain("<img");
    expect(page.match(/<\/script>/g)).toHaveLength(2);
    const answers = answersOf(page, { comment0: "<b>`x`</b>" });
    // The quote stays readable inside a code span; everywhere else no tag survives.
    expect(answers).toContain(`\`${EVIL}\``);
    expect(answers.replace(/`[^`]*`/g, "")).not.toMatch(/<\w|<\//);
  });

  it("[error-handling] says what was left out, and does not claim there is no contradiction", () => {
    const page = renderConflictsHtml({ confirmed: [], dropped: [conflict()] });
    expect(page).toContain("That does not prove there is none.");
    expect(page).toContain("1 report was left out");
    expect(page).not.toContain("<form");
  });

  it("[boundary] is plain ASCII, so a Windows redirect cannot garble it", () => {
    const page = renderConflictsHtml({ confirmed: [conflict()], dropped: [] });
    expect(page).toMatch(/^[\t\n\x20-\x7e]+$/);
  });
});

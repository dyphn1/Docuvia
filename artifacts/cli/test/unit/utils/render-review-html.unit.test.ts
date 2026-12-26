import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReviewResult } from "@workspace/ui-core";
import { renderReviewHtml } from "../../../src/utils/render-review-html.js";

const EVIL = `<img src=x onerror="alert('1')">&`;

function review(overrides: Partial<ReviewResult> = {}): ReviewResult {
  return {
    baseRef: "main",
    filesChanged: [{ file: "src/a.ts", status: "modified" }],
    affectedNodes: [],
    riskLevel: "LOW",
    unconfirmedCount: 0,
    analysis: "",
    brief: {
      versions: { baseSha: null, headSha: null, graphSha: null },
      decisions: [],
      unverified: [],
    },
    ...overrides,
  };
}

/** The drawing for a light page, decoded. */
function drawing(page: string): string {
  const [, data] = page.match(/ src="data:image\/svg\+xml;base64,([^"]+)"/)!;
  return Buffer.from(data, "base64").toString();
}

const module = (name: string) => ({ name, type: "module" });

describe("renderReviewHtml()", () => {
  afterEach(() => vi.doUnmock("@coldtea/pr-lens-renderer"));

  it("[error-handling] still shows everything else when the map cannot be drawn", async () => {
    vi.doMock("@coldtea/pr-lens-renderer", () => ({
      render: () => {
        throw new Error("no layout");
      },
    }));
    const page = await renderReviewHtml(
      review({
        affectedNodes: [{ file: "a.ts", impactedBy: [module("b.ts")] }],
      }),
    );
    expect(page).toContain("The map could not be drawn");
    expect(page).toContain("a.ts: 1 dependent<");
  });

  it("[boundary] draws for SHA-256 commits and keeps control characters visible", async () => {
    const page = await renderReviewHtml(
      review({
        affectedNodes: [
          { file: "a.ts", impactedBy: [module("x\u0001.ts"), module("x.ts")] },
        ],
        brief: {
          versions: {
            baseSha: "a".repeat(64),
            headSha: "b".repeat(64),
            graphSha: null,
          },
          decisions: [],
          unverified: [],
        },
      }),
    );
    expect(drawing(page)).toContain("x\\u0001.ts");
  });

  it("[happy] puts the decision with its quoted lines before the map and the gaps", async () => {
    const page = await renderReviewHtml(
      review({
        affectedNodes: [{ file: "src/a.ts", impactedBy: [module("src/b.ts")] }],
        brief: {
          versions: { baseSha: "a".repeat(40), headSha: null, graphSha: null },
          decisions: [
            {
              kind: "migration",
              question: "Drop the table?",
              affected: "Every user",
              evidence: [
                { file: "x.sql", line: 7, side: "base", text: "KEEP" },
                { file: "x.sql", line: 8, side: "head", text: "DROP" },
              ],
              outdated: [],
            },
          ],
          unverified: ["Not looked for: permission rules."],
        },
      }),
    );
    const order = [
      "Compared with main: 1 changed file, 1 decision for you. Risk level: LOW.",
      "Drop the table?",
      "Before: <code>x.sql:7</code>",
      "After: <code>x.sql:8</code>",
      "<picture>",
      "Not looked for: permission rules.",
      "src/a.ts: 1 dependent<",
    ].map((text) => page.indexOf(text));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("[happy] marks a possible dependent in the map and in the list", async () => {
    const page = await renderReviewHtml(
      review({
        unconfirmedCount: 1,
        affectedNodes: [
          {
            file: "src/a.ts",
            impactedBy: [
              { ...module("src/guess.ts"), edgeSource: "lsp-fallback" },
              module("src/real.ts"),
            ],
          },
        ],
      }),
    );
    expect(drawing(page)).toContain("1 possible");
    expect(page).toContain("<code>src/guess.ts</code> (only possible)");
    expect(page).toContain("<code>src/real.ts</code></li>");
    expect(page).toContain("1 dependents are only possible ones");
  });

  it("[state-diff] says nothing about a request when there was none", async () => {
    expect(await renderReviewHtml(review())).not.toMatch(/request|asked for/i);
  });

  it("[error-handling] says so when no dependent was found, without a drawing", async () => {
    const page = await renderReviewHtml(review());
    expect(page).toContain("That does not prove there are none.");
    expect(page).not.toContain("<picture>");
  });

  it("[invalid-input] keeps text from the change from acting as markup", async () => {
    const page = await renderReviewHtml(
      review({
        baseRef: EVIL,
        filesChanged: [{ file: EVIL, status: "modified" }],
        affectedNodes: [{ file: EVIL, impactedBy: [module(`b/${EVIL}`)] }],
        brief: {
          versions: { baseSha: null, headSha: null, graphSha: null },
          decisions: [
            {
              kind: "migration",
              question: EVIL,
              affected: EVIL,
              evidence: [{ file: EVIL, line: 1, side: "head", text: EVIL }],
              outdated: [{ file: EVIL, line: 1, side: "head", text: EVIL }],
              unmentioned: [EVIL],
            },
          ],
          unverified: [EVIL],
          asked: [EVIL],
        },
      }),
    );
    expect(page).not.toContain("<img src=x");
    expect(page).toContain("The request does not mention: &#60;img");
    expect(page).toContain("What was asked for");
    expect(drawing(page)).not.toContain("<img");
  });

  it("[boundary] is plain ASCII, so a Windows redirect cannot garble it", async () => {
    const page = await renderReviewHtml(
      review({
        affectedNodes: [
          { file: "文件/說明.ts", impactedBy: [module("é/😀.ts")] },
        ],
      }),
    );
    expect(page).toMatch(/^[\t\n\x20-\x7e]+$/);
    expect(page).toContain("&#25991;&#20214;/");
    expect(page).toContain("&#128512;.ts");
    expect(drawing(page)).toContain("文件/說明.ts");
  });

  it("[stress] draws a large change with long paths", async () => {
    const page = await renderReviewHtml(
      review({
        affectedNodes: Array.from({ length: 300 }, (_, i) => ({
          file: `pkg${i}/${"deep/".repeat(40)}f.ts`,
          impactedBy: [module(`other${i}/${"x".repeat(200)}/g.ts`)],
        })),
      }),
    );
    expect(drawing(page)).toMatch(/^<svg /);
    expect(page).toMatch(/and \d+ smaller arrows not drawn/);
  });
});

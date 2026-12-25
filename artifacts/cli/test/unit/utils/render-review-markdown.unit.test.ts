import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReviewResult } from "@workspace/ui-core";
import { renderReviewMarkdown } from "../../../src/utils/render-review-markdown.js";

function result(overrides: Partial<ReviewResult> = {}): ReviewResult {
  return {
    baseRef: "main",
    filesChanged: [{ file: "src/a.ts", status: "modified" }],
    affectedNodes: [],
    riskLevel: "LOW",
    unconfirmedCount: 0,
    analysis: "",
    brief: {
      versions: { baseSha: "b1", headSha: "h1", graphSha: "h1" },
      decisions: [],
      unverified: [],
    },
    ...overrides,
  };
}

function withDecision(file: string, text: string): ReviewResult {
  const base = result();
  return {
    ...base,
    brief: {
      ...base.brief,
      decisions: [
        {
          kind: "migration",
          question: "Drop <img src=x> for @someone?",
          affected: "All [users](http://evil)",
          evidence: [{ file, line: 7, side: "head", text }],
          outdated: [],
        },
      ],
    },
  };
}

describe("renderReviewMarkdown()", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("[happy] says plainly that nothing needs a decision, and what was checked", () => {
    const markdown = renderReviewMarkdown(result());
    expect(markdown).toMatch(/^### What you need to decide\n\nNothing found/);
    expect(markdown).toContain("no dependents for the changed files");
  });

  it("[happy] links the quoted line at the reviewed commit", () => {
    vi.stubEnv("GITHUB_SERVER_URL", "https://github.com");
    vi.stubEnv("GITHUB_REPOSITORY", "o/r");
    expect(renderReviewMarkdown(withDecision("a dir/x.sql", "DROP"))).toContain(
      "[`a dir/x.sql:7`](https://github.com/o/r/blob/h1/a%20dir/x.sql#L7): `DROP`",
    );
  });

  it("[error-handling] quotes without a link when the reviewed commit is unknown", () => {
    vi.stubEnv("GITHUB_SERVER_URL", "https://github.com");
    vi.stubEnv("GITHUB_REPOSITORY", "o/r");
    const review = withDecision("x.sql", "DROP");
    review.brief.versions.headSha = null;
    const markdown = renderReviewMarkdown(review);
    expect(markdown).toContain("- After: `x.sql:7`: `DROP`");
    expect(markdown).not.toContain("/blob/");
  });

  it("[invalid-input] keeps text from the pull request from acting as markup or a mention", () => {
    const markdown = renderReviewMarkdown(
      withDecision("x.sql", "a ` ![x](http://evil)\n# title"),
    );
    expect(markdown).not.toContain("<img");
    expect(markdown).not.toContain("@someone");
    expect(markdown).not.toContain("[users](");
    expect(markdown).toContain("`a ' ![x](http://evil) # title`");
  });

  it("[happy] draws confirmed and possible dependents differently, confirmed first", () => {
    const markdown = renderReviewMarkdown(
      result({
        unconfirmedCount: 1,
        affectedNodes: [
          {
            file: "src/a.ts",
            impactedBy: [
              {
                name: "src/guess.ts",
                type: "module",
                edgeSource: "lsp-fallback",
              },
              { name: "src/real.ts", type: "module" },
            ],
          },
        ],
      }),
    );
    expect(markdown).toContain('n1["src/real.ts"]\n  n0 --> n1');
    expect(markdown).toContain('n2["src/guess.ts"]\n  n0 -.-> n2');
    expect(markdown).toContain("1 dependents are only possible ones");
  });

  it("[boundary] encodes special file names and caps a large map", () => {
    const markdown = renderReviewMarkdown(
      result({
        affectedNodes: Array.from({ length: 9 }, (_, i) => ({
          file: `src/[id]"${i}".ts`,
          impactedBy: Array.from({ length: 8 }, (_, j) => ({
            name: `d${j}.ts`,
            type: "module",
          })),
        })),
      }),
    );
    const map = markdown.split("```mermaid")[1].split("```")[0];
    expect(map).toContain('n0["src/#91;id#93;#34;0#34;.ts"]');
    expect(map).toContain("… and 3 more");
    expect(markdown).toContain("… and 3 more changed files");
    expect(map.split("\n").length).toBeLessThan(80);
  });

  it("[boundary] stays below the comment size limit", () => {
    const base = result();
    const [decision] = withDecision("x.sql", "y".repeat(500)).brief.decisions;
    const markdown = renderReviewMarkdown({
      ...base,
      brief: { ...base.brief, decisions: Array(2000).fill(decision) },
    });
    expect(markdown.length).toBeLessThan(65_000);
    expect(markdown).toContain("cut because it is too long");
  });
});

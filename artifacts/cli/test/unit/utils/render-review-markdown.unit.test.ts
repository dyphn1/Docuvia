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
    const review = result();
    review.brief.unverified = ["Not looked for: changed permission rules."];
    const markdown = renderReviewMarkdown(review);
    expect(markdown).toMatch(/^### What you need to decide\n\nNothing found/);
    expect(markdown).toContain("package.json, go.mod and Cargo.toml");
    expect(markdown).toContain("That does not prove there are none.");
    expect(markdown).toContain("Not looked for: changed permission");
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

  it("[invalid-input] shows the request as text: what it leaves out, and its checklist", () => {
    const review = withDecision("x.sql", "DROP");
    review.brief.decisions[0].unmentioned = ["migration", "<b>@me</b>"];
    review.brief.asked = [
      "Keep [old](http://evil) data for @you, see https://x.y or www.x.y",
      ...Array.from({ length: 60 }, (_, i) => `point ${i}`),
    ];
    const markdown = renderReviewMarkdown(review);
    expect(markdown).toContain("**The request does not mention: migration, ");
    expect(markdown).toContain("### What was asked for");
    expect(markdown).toContain("was not checked; please confirm");
    expect(markdown).not.toMatch(/<b>|@me|@you|\]\(http:\/\/evil/);
    const asked = markdown.split("### ").find((x) => x.startsWith("What was"));
    expect(asked).not.toMatch(/:\/\/|www\./);
    expect(markdown).toContain("- point 59");
  });

  it("[happy] says nothing about a request when there was none, or it names everything", () => {
    const review = withDecision("x.sql", "DROP");
    const before = renderReviewMarkdown(review);
    expect(before).not.toMatch(/request|asked for/i);
    review.brief.decisions[0].unmentioned = [];
    review.brief.asked = [];
    expect(renderReviewMarkdown(review)).toBe(before);
  });

  it("[happy] draws confirmed and possible dependents differently", () => {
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
    expect(markdown).toMatch(/n(\d)\["src\/real\.ts"\][^]*n0 --> n\1/);
    expect(markdown).toMatch(/n(\d)\["src\/guess\.ts"\][^]*n0 -\.-> n\1/);
    expect(markdown).toContain("1 dependents are only possible ones");
  });

  const mapOf = (affectedNodes: ReviewResult["affectedNodes"]) =>
    renderReviewMarkdown(result({ affectedNodes }));
  const module = (name: string) => ({ name, type: "module" });

  it("[boundary] encodes special file names", () => {
    expect(
      mapOf([{ file: 'src/[id]"0".ts', impactedBy: [module("a.ts")] }]),
    ).toContain('n0["src/#91;id#93;#34;0#34;.ts"]');
  });

  it("[boundary] groups a large map by the most detailed folder level that fits", () => {
    const markdown = mapOf(
      Array.from({ length: 9 }, (_, i) => ({
        file: `lib/core/src/a/f${i}.ts`,
        impactedBy: [
          ...Array.from({ length: 8 }, (_, j) => module(`app/cli/x/d${j}.ts`)),
          module(`lib/core/src/a/inside${i}.ts`),
        ],
      })),
    );
    const map = markdown.split("```mermaid\n")[1].split("```")[0];
    expect(map).toBe(
      [
        "flowchart LR",
        '  n0["lib/core/src/a"]',
        '  n1["app/cli/x"]',
        "  style n0 stroke-width:3px",
        '  n0 -->|"8 files"| n1',
        "",
      ].join("\n"),
    );
  });

  it("[boundary] trims a map that is too wide instead of collapsing it to one level", () => {
    const markdown = mapOf([
      {
        file: "lib/core/a.ts",
        impactedBy: Array.from({ length: 15 }, (_, i) =>
          Array.from({ length: i + 1 }, (_, j) => module(`lib/p${i}/f${j}.ts`)),
        ).flat(),
      },
    ]);
    const map = markdown.split("```mermaid\n")[1].split("```")[0];
    expect(map.match(/^ {2}n\d+\[/gm)).toHaveLength(12);
    expect(map).toContain('"lib/p14"');
    expect(map).not.toContain('"lib/p0"');
    expect(markdown).toContain("… and 4 smaller arrows not drawn");
  });

  it("[boundary] says so when a large change only affects its own folder", () => {
    const markdown = mapOf(
      Array.from({ length: 13 }, (_, i) => ({
        file: `src/f${i}.ts`,
        impactedBy: [module(`src/g${i}.ts`)],
      })),
    );
    expect(markdown).toContain("in the same folder as the change");
    expect(markdown).not.toContain("```mermaid");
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

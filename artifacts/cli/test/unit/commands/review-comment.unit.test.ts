import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const BOT = "github-actions[bot]";
const READER = "reader";

interface Comment {
  id: number;
  body: string;
  user: { login: string };
}

const comment = (id: number, body: string, login = BOT): Comment => ({
  id,
  body,
  user: { login },
});

/** Runs the script of the workflow step against these comments. */
async function post(comments: Comment[], exit = "0") {
  const workflow = readFileSync(
    new URL("../../../../../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const script = workflow
    .split("name: Post knowledge-graph review to PR")[1]
    .split("script: |")[1];
  const issues = {
    listComments: vi.fn(),
    createComment: vi.fn(),
    updateComment: vi.fn(),
  };
  const paginate = vi.fn(async () => comments);
  await runInNewContext(`(async () => {${script}})()`, {
    github: { rest: { issues }, paginate },
    context: { repo: { owner: "org", repo: "project" }, issue: { number: 1 } },
    process: { env: { REVIEW_EXIT: exit } },
    require: () => ({ existsSync: () => true, readFileSync: () => "report" }),
  });
  return { ...issues, paginate };
}

/** What the step writes on a pull request that has no comment yet. */
async function firstComment(): Promise<string> {
  const { createComment } = await post([]);
  return createComment.mock.calls[0][0].body;
}

describe("the review comment on a pull request", () => {
  it("[happy] creates one comment, then updates it", async () => {
    const body = await firstComment();
    expect(body).toMatch(/^<!-- .* -->\n/);

    const { createComment, updateComment } = await post([comment(2, body)]);
    expect(createComment).not.toHaveBeenCalled();
    expect(updateComment).toHaveBeenCalledWith({
      owner: "org",
      repo: "project",
      comment_id: 2,
      body,
    });
  });

  it("[invalid-input] leaves a copy of the marker by somebody else alone", async () => {
    const copy = comment(1, await firstComment(), READER);
    const { createComment, updateComment } = await post([copy]);
    expect(updateComment).not.toHaveBeenCalled();
    expect(createComment).toHaveBeenCalledTimes(1);
  });

  it("[error-handling] a failed review replaces the earlier report", async () => {
    const earlier = comment(2, await firstComment());
    const { createComment, updateComment } = await post([earlier], "1");
    expect(createComment).not.toHaveBeenCalled();
    expect(updateComment.mock.calls[0][0].body).toContain("could not complete");
  });

  it("[boundary] reads every page, and passes over other reports of the bot", async () => {
    const others = Array.from({ length: 100 }, (_, i) =>
      comment(i + 10, "another report"),
    );
    const { listComments, paginate, updateComment } = await post([
      ...others,
      comment(2, await firstComment()),
    ]);
    expect(paginate).toHaveBeenCalledWith(
      listComments,
      expect.objectContaining({ issue_number: 1, per_page: 100 }),
    );
    expect(updateComment.mock.calls[0][0].comment_id).toBe(2);
  });
});

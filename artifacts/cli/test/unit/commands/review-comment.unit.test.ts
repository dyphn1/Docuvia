import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

it("updates only the bot's marked review on a later page, including on failure", async () => {
  const workflow = readFileSync(
    new URL("../../../../../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const script = workflow
    .split("name: Post knowledge-graph review to PR")[1]
    .split("script: |")[1];
  const comments: { id: number; body: string; user: { login: string } }[] = [];
  const bot = { login: "github-actions[bot]" };
  const issues = {
    listComments: vi.fn(),
    createComment: vi.fn(({ body }) =>
      comments.push({ id: 2, body, user: bot }),
    ),
    updateComment: vi.fn(),
  };
  const github = {
    rest: { issues },
    paginate: vi.fn(async () => [...comments]),
  };
  const post = (exit: string) =>
    runInNewContext(`(async () => {${script}})()`, {
      github,
      context: {
        repo: { owner: "org", repo: "project" },
        issue: { number: 1 },
      },
      process: { env: { REVIEW_EXIT: exit } },
      require: () => ({ existsSync: () => true, readFileSync: () => "report" }),
    });
  await post("0");
  expect(github.paginate).toHaveBeenCalledWith(issues.listComments, {
    owner: "org",
    repo: "project",
    issue_number: 1,
    per_page: 100,
  });
  const marked = comments[0].body;
  for (let id = 3; id <= 100; id++) {
    comments.unshift({ id, body: "another report", user: bot });
  }
  comments.unshift({
    id: 1,
    body: marked,
    user: { login: "reader" },
  });
  await post("1");
  expect(issues.createComment).toHaveBeenCalledTimes(1);
  expect(marked).toMatch(/^<!-- .* -->/);
  expect(issues.updateComment).toHaveBeenCalledWith(
    expect.objectContaining({
      comment_id: 2,
      body: expect.stringContaining("could not complete"),
    }),
  );
});

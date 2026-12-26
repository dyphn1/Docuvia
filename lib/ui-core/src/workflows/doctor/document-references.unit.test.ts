import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findBrokenReferences } from "./document-references.js";

describe("findBrokenReferences()", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "doc-refs-"));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  async function check(files: Record<string, string>) {
    for (const [file, content] of Object.entries(files)) {
      const target = path.join(root, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
    const { broken } = await findBrokenReferences(root, {
      listTrackedFilesWithBlobHash: async () =>
        new Map(Object.keys(files).map((file) => [file, "hash"])),
    });
    return broken.map((b) => `${b.document}:${b.line} ${b.target}`);
  }

  const repo = {
    "package.json": JSON.stringify({
      scripts: { test: "x", "test:unit": "x" },
    }),
    "lib/core/src/a.ts": "",
    "docs/guide.md": "",
  };

  it("[happy] names the line of every missing file, folder, link and script", async () => {
    expect(
      await check({
        ...repo,
        "README.md":
          "See `lib/core/src/gone.ts` and `lib/old/`.\n\n[guide](docs/missing.md#top)\r\nRun `pnpm run test:smoke`.",
      }),
    ).toEqual([
      "README.md:1 lib/core/src/gone.ts",
      "README.md:1 lib/old/",
      "README.md:3 docs/missing.md",
      "README.md:4 test:smoke",
    ]);
  });

  it("[happy] accepts what exists, from the root, the document's folder or a package", async () => {
    expect(
      await check({
        ...repo,
        "lib/core/test/unit/b.ts": "",
        "test/x.ts": "",
        "docs/other.md":
          "`lib/core/src/a.ts:12` `lib/core/` [g](guide.md) [r](../package.json) `test/unit/` `npm run test:unit`",
      }),
    ).toEqual([]);
  });

  it("[boundary] leaves alone what is not meant as a file of this repository", async () => {
    expect(
      await check({
        ...repo,
        ".gitignore": "# local\nlib/plans/\n*.log\n",
        "README.md": [
          "and/or `application/json` `origin/main` `lib/<name>/x.ts` `lib/*.ts`",
          "[site](https://x.y/z.md) [top](#top) [mail](mailto:a@b.c) `[a](b.md)`",
          "`lib/core/dist/cli.js` `lib/plans/p.md` [up](../outside.md)",
          "```",
          "`lib/example.ts` [x](example.md)",
          "```",
        ].join("\n"),
      }),
    ).toEqual([]);
  });

  it("[boundary] does not hold history against the present", async () => {
    const text = "`lib/gone.ts`";
    expect(
      await check({
        ...repo,
        "CHANGELOG.md": text,
        "docs/adr/0001.md": text,
        "docs/adrenaline.md": text,
      }),
    ).toEqual(["docs/adrenaline.md:1 lib/gone.ts"]);
  });

  it("[error-handling] survives a broken manifest, a bad escape and a deleted document", async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root);
    const broken = await check({
      "package.json": "{",
      "README.md": "[x](%E0%A4%A.md) `npm run anything`",
    });
    expect(broken).toEqual(["README.md:1 %E0%A4%A.md"]);
    fs.rmSync(path.join(root, "README.md"));
    expect(
      await findBrokenReferences(root, {
        listTrackedFilesWithBlobHash: async () => new Map([["README.md", "h"]]),
      }),
    ).toEqual({ documents: 1, broken: [] });
  });
});

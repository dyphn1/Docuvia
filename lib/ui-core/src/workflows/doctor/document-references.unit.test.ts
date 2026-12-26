import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  describeReferences,
  findBrokenReferences,
  saveFullList,
} from "./document-references.js";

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
        "ci/archive/2025/plan.md": text,
        "bench/results/run-1/report.md": text,
        "docs/archived.md": text,
      }),
    ).toEqual([
      "docs/adrenaline.md:1 lib/gone.ts",
      "docs/archived.md:1 lib/gone.ts",
    ]);
  });

  it("[invalid-input] stays silent when the notation leaves room for doubt", async () => {
    expect(
      await check({
        ...repo,
        "package.json": JSON.stringify({ scripts: { "lint.fix": "x" } }),
        "two words.md": "",
        "pic(1).png": "",
        "README.md": [
          "[a](<two words.md#top>) ![b](pic(1).png) [route](docs/start)",
          "Use `npm run lint.fix`.",
          "```",
          "cd other && npm run demo",
          "```",
        ].join("\n"),
      }),
    ).toEqual([]);
  });

  it("[state-diff] looks at the disk, so a new file counts before it is committed", async () => {
    const files = { ...repo, "README.md": "[n](new.md) `lib/new.ts`" };
    expect(await check(files)).toHaveLength(2);
    fs.writeFileSync(path.join(root, "new.md"), "");
    fs.writeFileSync(path.join(root, "lib/new.ts"), "");
    expect(await check(files)).toEqual([]);
  });

  it("[boundary] cannot judge a submodule that is not checked out", async () => {
    fs.mkdirSync(path.join(root, "vendor/engine"), { recursive: true });
    expect(
      await check({
        ...repo,
        ".gitmodules": '[submodule "e"]\n\tpath = vendor/engine\n\turl = x\n',
        "vendor/own.go": "",
        "README.md": "`vendor/engine/main.go` `vendor/gone.go`",
      }),
    ).toEqual(["README.md:1 vendor/gone.go"]);
  });

  it("[stress] stays quick on hostile lines and many missing names", async () => {
    const files: Record<string, string> = {
      ...repo,
      "README.md": [
        "](x".repeat(50_000),
        "](<".repeat(50_000),
        "[x](a.md) ".repeat(130_000),
        ...Array.from({ length: 2_000 }, (_, i) => `\`lib/gone${i}.go\``),
      ].join("\n"),
    };
    const started = performance.now();
    expect(await check(files)).toHaveLength(132_000);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("[invalid-input] knows the pages a documentation site makes from Markdown", async () => {
    expect(
      await check({
        ...repo,
        "book/src/install.md": "",
        "book/src/more/README.md": "",
        "book/src/index.md":
          "[a](./install.html#x) [b](more/index.html) [c](gone.html)",
      }),
    ).toEqual(["book/src/index.md:1 gone.html"]);
  });

  it("[invalid-input] leaves out what a sentence does not claim to exist", async () => {
    expect(
      await check({
        ...repo,
        "README.md": [
          "If `lib/local.md` exists, read it first.",
          "The report is written to `lib/report.md`.",
          "Create `lib/new/thing.ts` and add a test.",
          "The plugin lives in `.tool/plugins/x.js`.",
          "<!-- see `lib/hidden.md`",
          "`lib/hidden2.md` --> `lib/gone.md` <!-- `lib/x.md` -->",
          "In the other project, npm run generate. Here: `npm run gone`",
        ].join("\n"),
        ".tool/settings.json": "",
        "lib/testdata/input.md": "[x](missing.md)",
        "test/fixtures/a.md": "[x](missing.md)",
      }),
    ).toEqual(["README.md:6 lib/gone.md", "README.md:7 gone"]);
  });

  it("[boundary] reads script flags, and templates that GitHub shows at the root", async () => {
    expect(
      await check({
        ...repo,
        ".github/PULL_REQUEST_TEMPLATE.md":
          "[g](docs/guide.md) `npm run -s test` `npm run --silent gone`",
      }),
    ).toEqual([".github/PULL_REQUEST_TEMPLATE.md:1 gone"]);
  });

  it.each([
    "`lib/old.ts` was removed in 2.0.",
    "Renamed from `lib/old.ts`.",
    "`lib/old.ts` no longer exists.",
    "The retired `lib/old.ts` did this.",
    "`lib/old.ts` 已移除。",
    "不再使用 `lib/old.ts`。",
  ])("[invalid-input] accepts a sentence about the past: %s", async (text) => {
    expect(await check({ ...repo, "README.md": text })).toEqual([]);
  });

  it("[boundary] names a missing folder once instead of each file in it", () => {
    const at = (line: number, target: string, document = "a.md") => ({
      document,
      line,
      target,
    });
    expect(
      describeReferences([
        at(1, "docs/old/a.md"),
        at(2, "docs/old/b.md"),
        at(2, "lib/x.ts"),
        at(9, "docs/old/c.md"),
        at(4, "docs/old/a.md", "b.md"),
        at(5, "lib/x.ts", "b.md"),
        at(6, "lib/x.ts", "b.md"),
      ]),
    ).toEqual([
      "a.md:1 docs/old/ (3 files)",
      "a.md:2 lib/x.ts",
      "b.md:4 docs/old/a.md",
      "b.md:5 lib/x.ts",
    ]);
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

describe("saveFullList()", () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "doc-list-"));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("[state-diff] writes every entry to a file and replaces an older list", async () => {
    fs.mkdirSync(path.join(root, ".docuvia"));
    await saveFullList(root, ["old.md:1 x"]);
    const file = await saveFullList(root, ["a.md:1 x", "b.md:2 y"]);
    expect(file).toBe(".docuvia/logs/document-references.txt");
    expect(fs.readFileSync(path.join(root, file as string), "utf8")).toBe(
      "a.md:1 x\nb.md:2 y\n",
    );
  });

  it("[error-handling] creates nothing in a project without Docuvia, and names no file", async () => {
    expect(await saveFullList(root, ["a.md:1 x"])).toBeUndefined();
    expect(fs.readdirSync(root)).toEqual([]);
  });
});

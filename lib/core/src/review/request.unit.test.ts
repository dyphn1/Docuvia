import { describe, expect, it } from "vitest";
import type { DecisionBriefInput } from "@workspace/contracts";
import { DecisionBriefService } from "./decision-brief.service.js";
import { checklistOf } from "./request.js";

const json = (extra: object) => JSON.stringify({ name: "tool", ...extra });

/** One change of every kind that raises a decision. */
const EVERYTHING: DecisionBriefInput = {
  versions: { baseSha: "b", headSha: "h", graphSha: "h" },
  changes: [],
  manifests: [
    {
      file: "package.json",
      base: json({ engines: { node: ">=20" }, bin: { oldtool: "x" } }),
      head: json({
        engines: { node: ">=22" },
        dependencies: { zod: "^4.0.0", "@scope/draw": "1.0.0" },
      }),
    },
  ],
  nativeManifests: [
    {
      file: "go.mod",
      base: "module x\n\ngo 1.21\n",
      head: "module x\n\ngo 1.23\n\nrequire example.com/lib v1.2.0\n",
    },
  ],
  migrations: [{ file: "migrations/1.sql", head: "CREATE TABLE a(b int);" }],
  commandSources: [{ file: "cli.ts", base: '"--out="', head: "" }],
  executables: ["tool"],
  documents: [{ file: "README.md", base: "Use --out", head: "" }],
  skipped: { commandSources: false, documents: false },
};

function unmentioned(request?: string) {
  const { decisions } = new DecisionBriefService().buildBrief({
    ...EVERYTHING,
    request,
  });
  return decisions.map((decision) => decision.unmentioned);
}

describe("comparing a change with its request (#655)", () => {
  it("[happy] names what every kind of decision is about when the request does not", () => {
    expect(unmentioned("Make it faster.")).toEqual([
      ["node"],
      ["oldtool"],
      ["zod", "@scope/draw"],
      ["Go"],
      ["example.com/lib"],
      ["--out"],
      ["migration"],
    ]);
  });

  it("[happy] is silent about what the request does name", () => {
    const request =
      "需要 Node.js 22 和 Go 1.23，新增 `zod`、@scope/draw、example.com/lib，拿掉 oldtool 與 --out=，加一個 Migration。";
    expect(unmentioned(request)).toEqual(Array(7).fill([]));
  });

  it("[boundary] wants the whole name", () => {
    const wanted = [
      "zod",
      "--out",
      "oldtool",
      "@scope/draw",
      "example.com/lib",
    ];
    for (const request of [
      "zodiac, --output, oldtools, @scope/drawing, example.com/library",
      "@org/zod --out-file old-oldtool @scope/draw.extra example.com/lib/v2",
    ]) {
      expect(unmentioned(request).flat()).toEqual(
        expect.arrayContaining(wanted),
      );
    }
    const sentence =
      "Zod/v4, https://npmjs.com/package/zod. Then --out, oldtool; @scope/draw. And example.com/lib.";
    expect(unmentioned(sentence).flat()).toEqual(["node", "Go", "migration"]);
  });

  it("[state-diff] changes nothing without a request", () => {
    const brief = new DecisionBriefService().buildBrief(EVERYTHING);
    expect(Object.keys(brief)).toEqual(["versions", "decisions", "unverified"]);
    for (const decision of brief.decisions) {
      expect(Object.keys(decision).sort()).toEqual([
        "affected",
        "evidence",
        "kind",
        "outdated",
        "question",
      ]);
    }
  });

  it("[invalid-input] copies only a real checklist, word for word", () => {
    expect(
      checklistOf(
        [
          "- [ ] first `one`",
          "  * [x] nested",
          "1. [X] numbered\r",
          "- plain",
          "- [ ] ",
          "```",
          "- [ ] example",
          "```",
        ].join("\n"),
      ),
    ).toEqual(["first `one`", "nested", "numbered"]);
    expect(checklistOf("")).toEqual([]);
  });

  it("[error-handling] survives nested and unclosed fences, and keeps wrapped lines", () => {
    expect(
      checklistOf(
        [
          "````md",
          "```",
          "- [ ] example",
          "````",
          "- [ ] a real one",
          "  that goes on",
          "",
          "  not this",
          "- [ ] last",
          "~~~",
          "- [ ] never closed",
        ].join("\n"),
      ),
    ).toEqual(["a real one that goes on", "last"]);
  });
});

import { describe, expect, it } from "vitest";
import type { DecisionBriefInput } from "@workspace/contracts";
import { DecisionBriefService } from "./decision-brief.service.js";

const FILE = "packages/tool/package.json";

function manifest(node: string | undefined, extra: object = {}): string {
  return JSON.stringify(
    {
      name: "tool",
      ...(node === undefined ? {} : { engines: { node } }),
      ...extra,
    },
    null,
    2,
  );
}

function build(
  base: string | undefined,
  head: string | undefined,
  overrides: Partial<DecisionBriefInput> = {},
) {
  return new DecisionBriefService().buildBrief({
    versions: { baseSha: "b", headSha: "h", graphSha: "h" },
    manifests: [{ file: FILE, base, head }],
    changes: [],
    nativeManifests: [],
    migrations: [],
    commandSources: [],
    executables: ["tool"],
    documents: [],
    skipped: { commandSources: false, documents: false },
    ...overrides,
  });
}

describe("DecisionBriefService.buildBrief()", () => {
  it("[happy] asks about dropped Node versions and quotes both sides", () => {
    const brief = build(manifest(">=20"), manifest(">=22"));

    expect(brief.decisions).toHaveLength(1);
    const [decision] = brief.decisions;
    expect(decision.question).toBe(
      "Stop supporting Node 20, 21 for users of tool?",
    );
    expect(decision.evidence).toEqual([
      { file: FILE, line: 4, side: "base", text: '"node": ">=20"' },
      { file: FILE, line: 4, side: "head", text: '"node": ">=22"' },
    ]);
  });

  it("[happy] points at documents that still promise a dropped version", () => {
    const brief = build(manifest(">=20"), manifest(">=22"), {
      documents: [
        {
          file: "README.md",
          head: "# Tool\n| Node.js            | 20 LTS+ |\nNode 22 works.\nNode tools broke 20 times",
        },
      ],
    });

    expect(brief.decisions[0].outdated).toEqual([
      {
        file: "README.md",
        line: 2,
        side: "head",
        text: "| Node.js            | 20 LTS+ |",
      },
    ]);
    expect(brief.unverified.join()).toContain("README");
  });

  it.each([
    [">=20 || ^18.12", ">=20", "Node 18"],
    ["^20 || ^22", "^22", "Node 20"],
    [undefined, ">=22", "Node"],
  ])("[boundary] %s -> %s drops %s", (base, head, dropped) => {
    expect(
      build(manifest(base), manifest(head)).decisions[0].question,
    ).toContain(dropped);
  });

  it("[boundary] a narrower range within one major is still a decision", () => {
    expect(
      build(manifest(">=22.0.0"), manifest(">=22.5.0")).decisions[0].question,
    ).toBe(
      'Narrow the supported Node range from ">=22.0.0" to ">=22.5.0" for users of tool?',
    );
  });

  it.each([
    [">=20", 'from ">=22" to ">=20"'],
    [undefined, 'from ">=22" to "*"'],
  ])(
    "[state-transition] widening to %s is a promise to confirm",
    (head, range) => {
      const { decisions } = build(manifest(">=22"), manifest(head));
      expect(decisions[0].question).toContain("Promise support for more Node");
      expect(decisions[0].question).toContain(range);
    },
  );

  it.each([
    ["unchanged", manifest(">=22"), manifest(">=22", { version: "2.0.0" })],
    ["same range, other spelling", manifest(">=22"), manifest(">=22.0.0")],
    [
      "private",
      manifest(">=20", { private: true }),
      manifest(">=22", { private: true }),
    ],
    ["new package", undefined, manifest(">=22")],
    ["deleted package", manifest(">=20"), undefined],
  ])(
    "[state-transition] stays silent when the range is %s",
    (_, base, head) => {
      expect(build(base, head).decisions).toEqual([]);
    },
  );

  it("[invalid-input] says so when a manifest or a range cannot be read", () => {
    expect(build("{ not json", manifest(">=22")).unverified[0]).toContain(FILE);

    const odd = build(manifest(">=20"), manifest("lts/*"));
    expect(odd.decisions).toEqual([]);
    expect(odd.unverified[0]).toContain("lts/*");
  });

  it("[error-handling] flags a graph built from another commit", () => {
    const brief = build(undefined, undefined, {
      versions: { baseSha: "b", headSha: "head123", graphSha: "old4567" },
      manifests: [],
    });
    expect(brief.unverified[0]).toContain("old4567");
  });

  describe("dependencies", () => {
    const deps = (dependencies: object, extra: object = {}) =>
      manifest(">=22", { dependencies, ...extra });

    it("[happy] asks once per package about new and major-changed dependencies", () => {
      const { decisions } = build(
        deps({ keep: "^1.0.0", big: "^1.2.0" }),
        deps({ keep: "^1.4.0", big: "^2.0.0", fresh: "^3.0.0" }),
      );
      expect(decisions).toHaveLength(1);
      expect(decisions[0].question).toBe(
        "Ship these runtime dependency changes to users of tool: adds fresh ^3.0.0; moves big from ^1.2.0 to ^2.0.0?",
      );
      expect(
        decisions[0].evidence.map(({ side, text }) => [side, text]),
      ).toEqual([
        ["base", '"big": "^1.2.0"'],
        ["head", '"big": "^2.0.0",'],
        ["head", '"fresh": "^3.0.0"'],
      ]);
    });

    it.each([
      ["^1.0.0", "^1.0.0 || ^2.0.0", 1],
      ["^2.0.0", "^1.0.0", 1],
      ["^1.0.0 || ^2.0.0", "^2.0.0", 0],
      ["^1.2.0", "^1.1.0", 0],
      ["1.2.3", "1.3.0", 0],
      [">=1.0.0", ">=1.2.0", 0],
    ])("[boundary] %s -> %s gives %i decision", (from, to, count) => {
      expect(build(deps({ a: from }), deps({ a: to })).decisions).toHaveLength(
        count,
      );
    });

    it("[boundary] treats 0.x minors as major and workspace links as internal", () => {
      expect(
        build(deps({ a: "^0.1.0" }), deps({ a: "^0.2.0" })).decisions,
      ).toHaveLength(1);
      expect(build(deps({}), deps({ a: "workspace:^" })).decisions).toEqual([]);
    });

    it("[state-transition] ignores dev dependencies, removals and private packages", () => {
      expect(
        build(
          manifest(">=22"),
          manifest(">=22", { devDependencies: { a: "1" } }),
        ).decisions,
      ).toEqual([]);
      expect(build(deps({ a: "1.0.0" }), deps({})).decisions).toEqual([]);
      expect(
        build(
          deps({}, { private: true }),
          deps({ a: "1.0.0" }, { private: true }),
        ).decisions,
      ).toEqual([]);
    });
  });

  describe("command line", () => {
    const only = (overrides: Partial<DecisionBriefInput>) =>
      build(undefined, undefined, { manifests: [], ...overrides });
    const DOC = {
      file: "docs/use.md",
      base: "Use `--fast`.",
      head: "Use `--fast`.",
    };

    it("[happy] reports a documented flag that is gone, and the documents that still show it", () => {
      const { decisions } = only({
        commandSources: [
          {
            file: "src/flags.ts",
            base: 'A: "--fast=",\nB: "--slow"',
            head: 'B: "--slow"',
          },
        ],
        documents: [DOC],
      });
      expect(decisions).toHaveLength(1);
      expect(decisions[0].question).toBe(
        "Remove --fast from the command line?",
      );
      expect(decisions[0].evidence).toEqual([
        { file: "src/flags.ts", line: 1, side: "base", text: 'A: "--fast=",' },
      ]);
      expect(decisions[0].outdated).toEqual([
        { file: "docs/use.md", line: 1, side: "head", text: "Use `--fast`." },
      ]);
    });

    it("[boundary] marks a retained diagnostic after --out= disappears as unverified (#607)", () => {
      const brief = only({
        commandSources: [
          {
            file: "src/cli.ts",
            base: 'parse("--out=")',
            head: 'parse("--output="); warn("--out")',
          },
        ],
        documents: [{ file: "README.md", base: "Use --out=file" }],
      });
      expect(brief.decisions).toEqual([]);
      expect(brief.unverified.join()).toContain("--out");
    });

    it("[boundary] is silent when a flag is only written less often", () => {
      const brief = only({
        commandSources: [
          {
            file: "src/cli.ts",
            base: 'parse("--out="); again("--out=")',
            head: 'parse("--out=")',
          },
        ],
        documents: [{ file: "README.md", base: "Use --out=file" }],
      });
      expect(brief.decisions).toEqual([]);
      expect(brief.unverified.join()).not.toContain("--out");
    });

    const NOTHING_LOST = [
      ['"-o, --out <file>"', '"-o, --out <path>"'],
      ['"--out [file]"', '"--out [path]"'],
      ['"--out <a>"', '"--out=<a>"'],
      ['"--out <a>"', '"--out [a]"'],
      ['"--out <a>"; "--out"', '"--out <a>"'],
      ['"--out=<a>"; "--out"', '"--out=<a>"'],
      ['"--out"', '"--out"; "--out="'],
    ];
    const ONE_USE_LOST = [
      ['"-o, --out <file>"', '"--out <file>"'],
      ['"--out <file>"', '"--out"'],
      ['"--out"', '"--out <file>"'],
      ['"--out"', '"--out <file>"; "--out"'],
      ['"--out [file]"', '"--out <file>"'],
      ['"--out="', '"--out"'],
      ['"--out"; "--out="', '"--out="'],
    ];
    it.each([
      ...NOTHING_LOST.map(([base, head]) => [base, head, false] as const),
      ...ONE_USE_LOST.map(([base, head]) => [base, head, true] as const),
    ])(
      "[boundary] from %s to %s, one way to use the flag is lost: %s (#607)",
      (base, head, isLost) => {
        const brief = only({
          commandSources: [{ file: "src/cli.ts", base, head }],
          documents: [{ file: "README.md", base: "Use --out" }],
        });
        expect(brief.decisions).toEqual([]);
        expect(brief.unverified.join().includes("--out")).toBe(isLost);
      },
    );

    it("[state-transition] stays silent when the flag only moved, or was never documented", () => {
      const removed = { file: "src/a.ts", base: '"--fast"', head: "" };
      expect(
        only({
          commandSources: [removed, { file: "src/b.ts", head: '"--fast"' }],
          documents: [DOC],
        }).decisions,
      ).toEqual([]);

      const undocumented = only({ commandSources: [removed] });
      expect(undocumented.decisions).toEqual([]);
      expect(undocumented.unverified[0]).toContain("--fast");
    });

    it("[boundary] does not confuse --fast with --fast-mode", () => {
      expect(
        only({
          commandSources: [{ file: "src/a.ts", base: '"--fast"', head: "" }],
          documents: [
            { file: "a.md", base: "--fast-mode", head: "--fast-mode" },
          ],
        }).decisions,
      ).toEqual([]);
    });

    it("[happy] reports a renamed command by the name users type", () => {
      const { decisions } = only({
        commandSources: [
          { file: "src/names.ts", base: 'R: "review"', head: 'R: "inspect"' },
        ],
        documents: [
          {
            file: "a.md",
            base: "Run `tool review main`.",
            head: "Run `tool review main`.",
          },
        ],
      });
      expect(decisions.map(({ question }) => question)).toEqual([
        'Remove the "review" command?',
      ]);
      expect(decisions[0].outdated).toHaveLength(1);
    });

    it("[state-transition] a renamed command file is not a removed command", () => {
      expect(
        only({
          commandSources: [
            { file: "src/commands/sync.ts", base: "export {}" },
            { file: "src/commands/sync-command.ts", head: "export {}" },
            { file: "src/names.ts", base: '"sync"', head: '"sync"' },
          ],
          documents: [{ file: "a.md", base: "tool sync", head: "tool sync" }],
        }).decisions,
      ).toEqual([]);
    });

    it("[happy] reports a removed executable", () => {
      expect(
        build(
          manifest(">=22", { bin: { tool: "a.js", old: "b.js" } }),
          manifest(">=22", { bin: { tool: "a.js" } }),
        ).decisions[0].question,
      ).toBe('Remove the "old" command?');
    });

    it("[error-handling] says so when the source was too large to compare", () => {
      expect(
        only({ skipped: { commandSources: true, documents: true } }).unverified,
      ).toEqual([
        expect.stringContaining("Too many source files"),
        expect.stringContaining("Too many documents"),
        expect.stringContaining("Not looked for"),
      ]);
    });
  });

  describe("migrations", () => {
    const only = (base?: string, head?: string) =>
      build(undefined, undefined, {
        manifests: [],
        migrations: [{ file: "db/migrations/2.sql", base, head }],
      }).decisions;

    it("[happy] quotes the statement that destroys data", () => {
      const [decision] = only(
        undefined,
        "-- drop table note\nCREATE TABLE a(x);\nDROP TABLE b;",
      );
      expect(decision.question).toBe(
        "Delete or rewrite existing data with db/migrations/2.sql?",
      );
      expect(decision.evidence[0]).toMatchObject({
        line: 3,
        text: "DROP TABLE b;",
      });
    });

    // TDD-SOURCE: issue #765 a statement over two lines was not seen as destructive
    it("[boundary] quotes a destructive statement that goes over several lines", () => {
      const [decision] = only(
        undefined,
        "CREATE TABLE users (id INT);\nDELETE\n  FROM sessions WHERE 1=1;\r\nALTER TABLE users DROP\n  COLUMN email;",
      );
      expect(decision.question).toContain("Delete or rewrite existing data");
      expect(decision.evidence).toEqual([
        expect.objectContaining({
          line: 2,
          text: "DELETE FROM sessions WHERE 1=1;",
        }),
        expect.objectContaining({
          line: 4,
          text: "ALTER TABLE users DROP COLUMN email;",
        }),
      ]);
    });

    it.each([
      ["a comment over several lines", "/* once:\nDROP TABLE b;\n*/"],
      ["a comment after a statement", "SELECT 1; -- DROP TABLE b"],
      ["a string with a statement", "SELECT 'DROP TABLE b;';"],
      ["a string", "INSERT INTO log VALUES ('it''s: drop table b');"],
    ])("[boundary] does not take %s for a deletion", (_case, sql) => {
      expect(only(undefined, `CREATE TABLE a(x);\n${sql}`)[0].question).toBe(
        "Change every existing database with db/migrations/2.sql?",
      );
    });

    it.each([
      ["a string that is run", "EXECUTE 'DROP TABLE b';"],
      ["a comment that MySQL runs", "/*!40000 DROP TABLE b */;"],
      ["the line of a comment", "/* why */ DROP TABLE b;"],
      ["a line after a string with --", "SELECT 'a;--'; DROP TABLE b;"],
      ["a line after a name with --", 'SELECT "--"; DROP TABLE b;'],
      ["a table with -- in its name", 'UPDATE "a--b" SET x=1;'],
      [
        "a line between strings with /*",
        "SELECT '/*';\nDROP TABLE b;\nSELECT '*/';",
      ],
      ["a line after a backslash", "SELECT 'C:\\'; DROP TABLE b; SELECT 'x';"],
      [
        "the line after a # comment with a quote",
        "SELECT 1 # it's\nDROP TABLE b;\nSELECT 'ok';",
      ],
      [
        "the line after an odd $ text",
        "SELECT $é$it's$é$;\nDROP TABLE b;\nSELECT 'ok';",
      ],
      [
        "a line after a name in brackets",
        "SELECT [it's] FROM t; DROP TABLE b; SELECT 'ok';",
      ],
      ["the body of a function", "DO $$ BEGIN\nDROP TABLE b; END $$;"],
      [
        "a line after a text in $$",
        "SELECT $$it's$$; DROP TABLE b; SELECT 'x';",
      ],
      [
        "a string that is prepared",
        "SET @s = 'DROP TABLE b';\nPREPARE q FROM @s;",
      ],
      [
        "a line after a minus of a negative number",
        "SELECT 5--3; DROP TABLE b;",
      ],
      ["an escaped quote", "INSERT INTO a VALUES ('it\\'s'); DROP TABLE b;"],
    ])("[boundary] sees a deletion in %s", (_case, sql) => {
      expect(only(undefined, sql)[0].question).toContain("Delete or rewrite");
    });

    it("[happy] asks about an additive migration without calling it destructive", () => {
      expect(only(undefined, "-- note\nCREATE TABLE a(x);")[0]).toMatchObject({
        question: "Change every existing database with db/migrations/2.sql?",
        evidence: [{ line: 2 }],
      });
    });

    it("[state-transition] warns when a migration that may have run is edited or removed", () => {
      expect(only("CREATE TABLE a(x);", "CREATE TABLE a(y);")[0].question).toBe(
        "Edit db/migrations/2.sql, which existing databases may already have run?",
      );
      expect(only("CREATE TABLE a(x);", undefined)[0].question).toBe(
        "Remove db/migrations/2.sql, which existing databases may already have run?",
      );
    });

    it("[boundary] sees a change inside a string, and quotes a statement that was deleted", () => {
      expect(
        only("UPDATE a SET b='x  y';", "UPDATE a SET b='x y';"),
      ).toHaveLength(1);
      expect(only("SELECT 1;\nSELECT 2;", "SELECT 1;")[0].evidence).toEqual([
        expect.objectContaining({ side: "base", line: 2 }),
      ]);
    });

    it("[boundary] ignores a comment-only edit", () => {
      expect(only("-- a\nSELECT 1;", "-- b\n\n  SELECT 1;")).toEqual([]);
    });
  });
});

describe("workflow permissions (#610)", () => {
  const review = (
    head: string | undefined,
    base = "permissions:\n  contents: write\n  id-token: write\n",
  ) =>
    build(undefined, undefined, {
      manifests: [],
      workflows: [{ file: ".github/workflows/release.yml", base, head }],
    });
  it("[happy] quotes the changed workflow permission", () => {
    const brief = review("permissions:\n  contents: write\n  id-token: none\n");
    expect(brief.decisions[0]?.evidence.map((e) => e.text)).toEqual([
      "id-token: write",
      "id-token: none",
    ]);
    expect(brief.unverified.join()).toContain("security rules");
  });
  it("[boundary] ignores comments and ordering", () => {
    expect(
      review("permissions:\n  id-token: write # comment\n  contents: write\n")
        .decisions,
    ).toEqual([]);
  });
  it.each([
    ["a workflow that is gone", undefined, undefined],
    [
      "permissions that stay, in a form it cannot read",
      "permissions: read-all\non: push\n",
      "permissions: read-all\non: pull_request\n",
    ],
    [
      "a comment after permissions it cannot read",
      "permissions: read-all\n\n# Build and lint\njobs:\n",
      "permissions: read-all\n\n# Build\njobs:\n",
    ],
    [
      "a comment behind permissions it cannot read",
      "permissions: read-all # least privilege\n",
      "permissions: read-all\n",
    ],
  ])("[boundary] says nothing about %s", (_name, head, base) => {
    const brief = review(head, base);
    expect(brief.decisions).toEqual([]);
    expect(brief.unverified.join()).not.toContain("release.yml");
  });
  it("[boundary] says so when it cannot read a change", () => {
    const brief = review("permissions: write-all\n", "permissions: read-all\n");
    expect(brief.unverified.join()).toContain("release.yml");
  });
});

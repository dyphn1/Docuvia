import { describe, expect, it } from "vitest";
import type { DecisionBriefInput } from "@workspace/contracts";
import { DecisionBriefService } from "./decision-brief.service.js";

// TDD-SOURCE: issue #639 Go and Rust decisions were missed and reported as checked

function build(
  file: string,
  base: string | undefined,
  head: string | undefined,
  overrides: Partial<DecisionBriefInput> = {},
) {
  return new DecisionBriefService().buildBrief({
    versions: { baseSha: "b", headSha: "h", graphSha: "h" },
    changes: [{ file, status: "modified" }],
    manifests: [],
    nativeManifests: [{ file, base, head }],
    migrations: [],
    commandSources: [],
    executables: [],
    documents: [],
    skipped: { commandSources: false, documents: false },
    ...overrides,
  });
}
const questions = (brief: ReturnType<typeof build>) =>
  brief.decisions.map(({ question }) => question);

const go = (version: string, ...requires: string[]) =>
  `module example.com/app\n\ngo ${version}\n\nrequire (\n${requires.map((r) => `\t${r}\n`).join("")})\n`;

describe("go.mod decisions (#639)", () => {
  const mod = (
    base: string,
    head: string,
    overrides?: Partial<DecisionBriefInput>,
  ) => build("svc/go.mod", base, head, overrides);

  it("[happy] asks about a higher minimum Go version and finds the README that still promises the old one", () => {
    const { decisions } = mod(go("1.26.0"), go("1.27.0"), {
      documents: [
        {
          file: "README.md",
          head: '1. [Go][] version 1.26.0 or later\nazure-sdk-for-go/sdk="v1.26.1"\nGo 1.27 is new',
        },
      ],
    });
    expect(decisions).toHaveLength(1);
    expect(decisions[0].question).toBe(
      "Require Go 1.27.0 or newer for example.com/app, up from 1.26.0?",
    );
    expect(decisions[0].evidence).toEqual([
      { file: "svc/go.mod", line: 3, side: "base", text: "go 1.26.0" },
      { file: "svc/go.mod", line: 3, side: "head", text: "go 1.27.0" },
    ]);
    expect(decisions[0].outdated.map(({ line }) => line)).toEqual([1]);
  });

  it("[state-transition] a lower or removed minimum is a promise to confirm", () => {
    expect(questions(mod(go("1.25"), go("1.22")))[0]).toContain(
      "works with Go 1.22, down from 1.25",
    );
    expect(questions(mod(go("1.25"), "module example.com/app\n"))[0]).toContain(
      "Stop stating a minimum Go version",
    );
  });

  it("[happy] asks about a new major version, which Go writes as another module path", () => {
    const { decisions } = mod(
      go("1.25", "github.com/spf13/pflag v1.0.5", "gopkg.in/yaml.v2 v2.4.0"),
      go("1.25", "github.com/spf13/pflag/v2 v2.0.0", "gopkg.in/yaml.v3 v3.0.1"),
    );
    expect(decisions).toHaveLength(1);
    expect(decisions[0].question).toContain(
      "github.com/spf13/pflag/v2 from github.com/spf13/pflag v1.0.5 to v2.0.0",
    );
    expect(decisions[0].question).toContain("gopkg.in/yaml.v3 from");
    expect(decisions[0].question).not.toContain("adds");
    expect(decisions[0].evidence).toHaveLength(4);
  });

  it("[happy] asks about a new direct dependency on a single require line", () => {
    expect(
      questions(
        mod(go("1.25"), `${go("1.25")}require github.com/a/b v1.0.0\n`),
      )[0],
    ).toContain("adds github.com/a/b v1.0.0");
  });

  it.each([
    ["minor", ["a.b/c v1.2.0"], ["a.b/c v1.9.0"]],
    ["indirect", [], ["a.b/c v1.2.0 // indirect"]],
    ["indirect made direct", ["a.b/c v1.2.0 // indirect"], ["a.b/c v1.2.0"]],
    ["removed", ["a.b/c v1.2.0"], []],
  ])("[boundary] stays silent for a dependency that is %s", (_, from, to) => {
    expect(mod(go("1.25", ...from), go("1.25", ...to)).decisions).toEqual([]);
  });

  it("[boundary] names a dependency that is gone or only indirect, and does not judge 1.22 -> 1.22.0", () => {
    const base = go("1.22", "a.b/c v1.2.0", "a.b/d v1.0.0");
    const brief = mod(base, go("1.22.0", "a.b/c v1.2.0 // indirect"));
    expect(brief.decisions).toEqual([]);
    expect(brief.unverified.join()).toContain(
      "no longer asks for a.b/c, a.b/d",
    );
    expect(brief.unverified.join()).toContain("from 1.22 to 1.22.0");
  });

  it("[boundary] a second major version next to the first is an addition, not a move", () => {
    const [question] = questions(
      mod(
        go("1.25", "a.b/c v1.2.0"),
        go("1.25", "a.b/c v1.2.0", "a.b/c/v2 v2.0.0"),
      ),
    );
    expect(question).toContain("adds a.b/c/v2 v2.0.0");
    expect(question).not.toContain("moves");
  });

  it("[state-transition] names a dependency that goes back to an older version", () => {
    const brief = mod(go("1.25", "a.b/c v1.9.0"), go("1.25", "a.b/c v1.2.0"));
    expect(brief.decisions).toEqual([]);
    expect(brief.unverified.join()).toContain("a.b/c v1.9.0 → v1.2.0");
  });

  it("[boundary] does not judge v0 modules, and says so", () => {
    const brief = mod(
      go("1.25", "golang.org/x/image v0.48.0"),
      go("1.25", "golang.org/x/image v0.49.0"),
    );
    expect(brief.decisions).toEqual([]);
    expect(brief.unverified.join()).toContain(
      "golang.org/x/image v0.48.0 → v0.49.0",
    );
  });

  it("[state-transition] a comment is not a change, a replace directive is named", () => {
    const base = go("1.25", "a.b/c v1.0.0");
    const commented = mod(base, `// go 1.99\n${base}// note\n`);
    expect(commented.decisions).toEqual([]);
    expect(commented.unverified).toHaveLength(1);

    const replaced = mod(base, `${base}replace a.b/c => ../c\n`);
    expect(replaced.decisions).toEqual([]);
    expect(replaced.unverified.join()).toContain("also changes replace");
  });
});

const cargo = (rust: string, dependencies = "", rest = "") =>
  `[package]\nname = "core"\nrust-version = "${rust}"\nedition = "2021"\n\n[dependencies]\n${dependencies}\n${rest}`;

describe("Cargo.toml decisions (#639)", () => {
  const toml = (base: string, head: string) => build("Cargo.toml", base, head);

  it("[happy] asks about a higher rust-version, also when the workspace states it", () => {
    const { decisions } = toml(cargo("1.75"), cargo("1.85"));
    expect(decisions[0]).toMatchObject({
      question: "Require Rust 1.85 or newer for core, up from 1.75?",
      evidence: [
        { line: 3, side: "base" },
        { line: 3, side: "head" },
      ],
    });

    const workspace = (version: string) =>
      `[workspace]\nmembers = []\n\n[workspace.package]\nrust-version = "${version}"\n`;
    expect(questions(toml(workspace("1.95"), workspace("1.98")))).toEqual([
      "Require Rust 1.98 or newer for the workspace in Cargo.toml, up from 1.95?",
    ]);
  });

  it("[happy] asks about a new edition", () => {
    const base = cargo("1.85");
    expect(questions(toml(base, base.replace("2021", "2024")))).toEqual([
      "Move core from the Rust 2021 edition to 2024?",
    ]);
  });

  it("[happy] asks about new and breaking dependencies in every section", () => {
    const { decisions } = toml(
      cargo(
        "1.85",
        'serde = "1"',
        '[target.\'cfg(unix)\'.dependencies]\nnix = "0.28"\n[dependencies.log]\nversion = "0.4"\n',
      ),
      cargo(
        "1.85",
        'serde = { version = "2" }\nanyhow = "1"',
        '[target.\'cfg(unix)\'.dependencies]\nnix = "0.29"\n[dependencies.log]\nversion = "0.5"\n',
      ),
    );
    expect(decisions).toHaveLength(1);
    const { question, evidence } = decisions[0];
    expect(question).toContain("adds anyhow 1");
    for (const move of [
      "serde from 1 to 2",
      "nix (cfg(unix)) from 0.28 to 0.29",
    ]) {
      expect(question).toContain(move);
    }
    expect(question).toContain("log from 0.4 to 0.5");
    expect(evidence.map(({ text }) => text)).toEqual(
      expect.arrayContaining(['nix = "0.28"', "[dependencies.log]"]),
    );
    expect(evidence).toHaveLength(7);
  });

  it.each([
    ["a minor version", 'a = "1.2"', 'a = "1.9"'],
    ["the same range", 'a = "1.2"', 'a = "^1.2"'],
    ["a tighter range", 'a = ">=1.2, <3"', 'a = ">=1.2, <2"'],
    ["a local crate", "", 'a = { path = "../a" }'],
    ["an inherited version", "", "a = { workspace = true }"],
  ])("[boundary] stays silent for %s", (_, from, to) => {
    expect(toml(cargo("1.85", from), cargo("1.85", to)).decisions).toEqual([]);
  });

  it("[state-transition] ignores comments and dev dependencies", () => {
    const base = cargo("1.85", 'a = "1"');
    const brief = toml(
      base,
      `# rust-version = "9"\n${base}\n[dev-dependencies]\nb = "1"\n`,
    );
    expect(brief.decisions).toEqual([]);
    expect(brief.unverified).toHaveLength(1);
  });

  it("[boundary] names what it does not judge: features, other tables, inherited versions", () => {
    const { unverified } = toml(
      cargo("1.85", 'a = "1"\nb = { workspace = true }'),
      cargo(
        "1.85",
        'a = { version = "1", features = ["x"] }\nb = "3"',
        "[features]\nfast = []\n",
      ),
    );
    const text = unverified.join("\n");
    expect(text).toContain("of a; what that does was not checked");
    expect(text).toContain("b (from the workspace) → 3");
    expect(text).toContain("also changes features");
  });

  // TDD-SOURCE: advisor review of PR #643, changes that no rule judged were not mentioned
  it("[boundary] a package without an edition uses 2015", () => {
    const base = cargo("1.85").replace('edition = "2021"\n', "");
    expect(questions(toml(base, cargo("1.85")))).toEqual([
      "Move core from the Rust 2015 edition to 2021?",
    ]);
  });

  it("[boundary] a package does not take over what its workspace offers", () => {
    const base =
      '[package]\nname = "core"\n\n[workspace.package]\nedition = "2024"\nrust-version = "1.85"\n';
    const own = base.replace('"core"\n', '"core"\nedition = "2021"\n');
    expect(questions(toml(base, own))).toEqual([
      "Move core from the Rust 2015 edition to 2021?",
    ]);
    expect(questions(toml(base, base.replace("1.85", "1.90")))).toEqual([
      "Require Rust 1.90 or newer for the workspace in Cargo.toml, up from 1.85?",
    ]);
  });

  it("[boundary] keeps the platforms of a dependency apart", () => {
    const unix = "[target.'cfg(unix)'.dependencies]\nserde = ";
    const base = cargo("1.85", 'serde = "1"');
    for (const version of ["1", "2"]) {
      const [question] = questions(
        toml(base, cargo("1.85", 'serde = "1"', `${unix}"${version}"\n`)),
      );
      expect(question).toContain(`adds serde (cfg(unix)) ${version}`);
      expect(question).not.toContain("moves");
    }
  });

  it("[state-transition] names a dependency that now applies to one platform only", () => {
    const brief = toml(
      cargo("1.85", 'serde = "1"'),
      cargo("1.85", "", "[target.'cfg(unix)'.dependencies]\nserde = \"1\"\n"),
    );
    expect(brief.decisions).toEqual([]);
    expect(brief.unverified.join()).toContain(
      "serde from everywhere to cfg(unix)",
    );
  });

  it("[boundary] an optional dependency is not said to reach everyone", () => {
    const { decisions } = toml(
      cargo("1.85"),
      cargo("1.85", 'a = { version = "1", optional = true }'),
    );
    expect(decisions[0].affected).toContain("unless the manifest limits them");
  });

  it("[happy] asks about another version of a git dependency", () => {
    const git = (version: string) =>
      cargo("1.85", `a = { git = "https://x.y/a", version = "${version}" }`);
    expect(questions(toml(git("1"), git("2")))[0]).toContain(
      "a from https://x.y/a 1 to https://x.y/a 2",
    );
  });

  it.each([
    ["a removed dependency", 'a = "1"', "", "no longer asks for a"],
    [
      "features of an inherited dependency",
      "a = { workspace = true }",
      'a = { workspace = true, features = ["x"] }',
      "of a; what that does was not checked",
    ],
    [
      "the path of a local crate",
      'a = { path = "../a", version = "1" }',
      'a = { path = "../b", version = "1" }',
      "local path, of a;",
    ],
    [
      "the version of a local crate",
      'a = { path = "../a", version = "1" }',
      'a = { path = "../a", version = "2" }',
      "local path, of a;",
    ],
    [
      "a dependency that becomes local",
      'a = "1"',
      'a = { path = "../a" }',
      "a 1 → (local)",
    ],
  ])("[boundary] names %s", (_, from, to, expected) => {
    const brief = toml(cargo("1.85", from), cargo("1.85", to));
    expect(brief.decisions).toEqual([]);
    expect(brief.unverified.join("\n")).toContain(expected);
  });

  it("[boundary] names settings of the package and the workspace that no rule judges", () => {
    const base = cargo("1.85");
    const { decisions, unverified } = toml(
      base,
      `${base.replace('name = "core"', 'name = "core"\nlinks = "z"')}[workspace]\nresolver = "2"\n`,
    );
    expect(decisions).toEqual([]);
    expect(unverified.join()).toContain(
      "also changes package.links, workspace.resolver",
    );
  });

  it("[state-transition] a version that moves to the workspace is not a dropped promise", () => {
    const base = cargo("1.85");
    const brief = toml(
      base,
      base
        .replace('rust-version = "1.85"', "rust-version.workspace = true")
        .replace('edition = "2021"', "edition.workspace = true"),
    );
    expect(brief.decisions).toEqual([]);
    expect(brief.unverified.join()).toContain(
      "minimum Rust version comes from",
    );
    expect(brief.unverified.join()).toContain("edition comes from");
  });

  it("[invalid-input] says so when the file cannot be parsed", () => {
    expect(toml("[package", cargo("1.85")).unverified[0]).toContain(
      "could not be parsed",
    );
  });
});

describe("manifests that are new or gone (#643 review)", () => {
  it.each([
    ["svc/go.mod", go("1.25", "github.com/a/new v1.0.0"), "github.com/a/new"],
    ["n/Cargo.toml", cargo("1.85", 'openssl = "0.10"'), "openssl 0.10"],
  ])(
    "[happy] %s: asks about what a new one brings in, and says a removed one was not checked",
    (file, content, dependency) => {
      const added = build(file, undefined, content);
      expect(questions(added)[0]).toContain(`adds ${dependency}`);
      expect(added.decisions[0].evidence).toHaveLength(1);
      expect(added.unverified.join()).toContain(`${file} is new`);

      const removed = build(file, content, undefined);
      expect(removed.decisions).toEqual([]);
      expect(removed.unverified.join()).toContain(`${file} was removed`);
    },
  );

  it("[happy] does the same for package.json, except when it is private", () => {
    const pkg = (base?: string, head?: string) =>
      build("x", "", "", {
        nativeManifests: [],
        manifests: [{ file: "p/package.json", base, head }],
      });
    const content = (extra: object) =>
      JSON.stringify({ name: "p", dependencies: { a: "^1.0.0" }, ...extra });

    expect(questions(pkg(undefined, content({})))[0]).toContain(
      "adds a ^1.0.0",
    );
    expect(pkg(content({}), undefined).unverified.join()).toContain(
      "p/package.json was removed",
    );
    for (const quiet of [
      pkg(undefined, content({ private: true })),
      pkg(content({ private: true }), undefined),
    ]) {
      expect(quiet.decisions).toEqual([]);
      expect(quiet.unverified).toHaveLength(1);
    }
  });
});

describe("what no detector reads (#639)", () => {
  const gaps = (...files: string[]) =>
    build("x", "", "", {
      nativeManifests: [],
      changes: files.map((file) => ({ file, status: "modified" as const })),
    }).unverified.join("\n");

  it("[happy] names the manifests and the languages that were not checked", () => {
    const text = gaps("cmd/main.go", "src/a.rs", "py/pyproject.toml");
    expect(text).toContain("not in the changed .go, .rs files");
    expect(text).toContain("not checked: py/pyproject.toml");
  });

  it("[boundary] stays quiet about files the detectors do read", () => {
    expect(gaps("src/a.ts", "go.mod", "Cargo.toml")).toMatch(
      /^Not looked for[^\n]*$/,
    );
  });

  it("[error-handling] names a submodule whose changes could not be read", () => {
    const { unverified } = build("x", "", "", {
      nativeManifests: [],
      changes: [{ file: "libs/core", status: "modified", unreadable: true }],
    });
    expect(unverified[0]).toContain("libs/core");
  });
});

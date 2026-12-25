import { parse } from "smol-toml";
import semver from "semver";
import {
  DecisionKinds,
  type DecisionEvidence,
  type DecisionItem,
  type FileSides,
} from "@workspace/contracts";
import { quoteLines } from "./brief-text.js";
import { DecisionBriefMessages as Messages } from "./decision-brief-messages.js";
import { isBreakingMove, README } from "./manifest-decisions.js";

type Side = DecisionEvidence["side"];
type LineTest = (line: string, index: number) => boolean;

/** A setting that states which toolchain is needed. */
interface Toolchain {
  value: string;
  isLine: LineTest;
}

interface Dependency {
  name: string;
  /** The version as the manifest writes it. */
  version: string;
  /** Compared to tell a breaking move from a safe one. */
  range: string;
  /** Everything else the manifest says about it, such as Cargo features. */
  options: string;
  isLine: LineTest;
  /** Only listed because another dependency needs it. */
  indirect?: boolean;
}

/** What `go.mod` and `Cargo.toml` have in common. */
interface NativeManifest {
  name: string;
  /** Lowest supported toolchain version. */
  minimum?: Toolchain;
  edition?: Toolchain;
  /** By place and name, so that the same one can be declared for several platforms. */
  dependencies: Map<string, Dependency>;
  /** Names declared without a version of their own: local crates and inherited versions. */
  unversioned: Set<string>;
  /** Settings that are compared but not judged. */
  other: Map<string, string>;
}

/** `example.com/lib/v2` and `gopkg.in/lib.v2` are major versions of one module. */
const GO_MAJOR_SUFFIX = /(?:\/v\d+|\.v\d+)$/;

interface GoEntry {
  directive: string;
  rest: string;
  indirect: boolean;
  isLine: LineTest;
}

/** The directives of a `go.mod`, with `directive ( ... )` blocks written out. */
function goEntries(content: string): GoEntry[] {
  const entries: GoEntry[] = [];
  let block: string | undefined;
  for (const [index, raw] of content.split(/\r?\n/).entries()) {
    const [text, comment = ""] = raw.split("//", 2).map((part) => part.trim());
    if (text === "") continue;
    if (text === ")") {
      block = undefined;
      continue;
    }
    const [directive, ...words] = text.split(/\s+/);
    if (block === undefined && words[0] === "(") {
      block = directive;
      continue;
    }
    entries.push({
      directive: block ?? directive,
      rest: (block === undefined ? words.join(" ") : text).replace(/"/g, ""),
      indirect: comment.startsWith("indirect"),
      isLine: (_, at) => at === index,
    });
  }
  return entries;
}

function parseGoMod(content: string, file: string): NativeManifest {
  const manifest: NativeManifest = {
    name: file,
    dependencies: new Map(),
    unversioned: new Set(),
    other: new Map(),
  };
  for (const { directive, rest, indirect, isLine } of goEntries(content)) {
    if (directive === "go") {
      manifest.minimum = { value: rest, isLine };
    } else if (directive === "require") {
      const [name, version = ""] = rest.split(/\s+/);
      manifest.dependencies.set(name, {
        name,
        version,
        range: version,
        options: "",
        isLine,
        indirect,
      });
    } else {
      if (directive === "module") manifest.name = rest;
      const earlier = manifest.other.get(directive) ?? "";
      manifest.other.set(directive, `${earlier}\n${rest}`);
    }
  }
  return manifest;
}

type Table = Record<string, unknown>;
const table = (value: unknown): Table =>
  typeof value === "object" && value !== null ? (value as Table) : {};

const CARGO_DEPENDENCIES = ["dependencies", "build-dependencies"];
const CARGO_JUDGED = new Set([
  "dependencies",
  "build-dependencies",
  "dev-dependencies",
  "target",
  "package",
  "workspace",
]);

/** Cargo reads `1.2` as `^1.2` and separates conditions with commas; semver does neither. */
function cargoRange(version: string): string {
  return version
    .split(",")
    .map((part) => part.trim().replace(/^(?=\d)/, "^"))
    .join(" ");
}

/** Tests lines for `key = ...` or `[section.key]`, inside a section that `inSection` accepts. */
function tomlLine(
  content: string,
  inSection: (section: string) => boolean,
  key: string,
): LineTest {
  let section = "";
  const sections = content.split(/\r?\n/).map((line) => {
    section = /^\s*\[+([^\]]+)\]/.exec(line)?.[1].trim() ?? section;
    return section;
  });
  const assignment = new RegExp(
    `^\\s*["']?${key.replace(/[^\w-]/g, "\\$&")}["']?\\s*[.=]`,
  );
  return (line, index) =>
    (inSection(sections[index]) && assignment.test(line)) ||
    (/^\s*\[/.test(line) &&
      sections[index].endsWith(`.${key}`) &&
      inSection(sections[index].slice(0, -key.length - 1)));
}

function cargoDependency(
  name: string,
  spec: unknown,
  isLine: LineTest,
): Dependency | undefined {
  if (typeof spec === "string") {
    return {
      name,
      version: spec,
      range: cargoRange(spec),
      options: "",
      isLine,
    };
  }
  const { version, path, git, rev, tag, branch, workspace, ...options } =
    table(spec);
  // Local crates are built together, not a third party. An inherited version is judged where the
  // workspace states it.
  if (path !== undefined || workspace === true) return undefined;
  const text =
    git === undefined
      ? String(version ?? "*")
      : [git, rev ?? tag ?? branch].filter(Boolean).join("#");
  return {
    name,
    version: text,
    range: git === undefined ? cargoRange(text) : text,
    options: JSON.stringify(options),
    isLine,
  };
}

function parseCargo(content: string, file: string): NativeManifest {
  const root: Table = parse(content);
  const workspace = table(root.workspace);
  const own = table(root.package);
  const shared = table(workspace.package);
  const dependencies = new Map<string, Dependency>();
  const unversioned = new Set<string>();

  const collect = (
    place: string,
    specs: unknown,
    inSection: (section: string) => boolean,
  ) => {
    for (const [name, spec] of Object.entries(table(specs))) {
      const isLine = tomlLine(content, inSection, name);
      const dependency = cargoDependency(name, spec, isLine);
      if (dependency) dependencies.set(`${place} ${name}`, dependency);
      else unversioned.add(name);
    }
  };
  collect(
    "workspace",
    workspace.dependencies,
    (section) => section === "workspace.dependencies",
  );
  for (const kind of CARGO_DEPENDENCIES) {
    collect(kind, root[kind], (section) => section === kind);
    for (const [target, tables] of Object.entries(table(root.target))) {
      collect(
        `${target} ${kind}`,
        table(tables)[kind],
        (section) => section.includes(target) && section.endsWith(`.${kind}`),
      );
    }
  }

  const setting = (key: string): Toolchain | undefined => {
    // A crate that inherits holds a table here instead of a string.
    const value = [own[key], shared[key]].find((v) => typeof v === "string");
    if (typeof value !== "string") return undefined;
    const inPackage = (section: string) =>
      section === "package" || section === "workspace.package";
    return { value, isLine: tomlLine(content, inPackage, key) };
  };
  return {
    name: typeof own.name === "string" ? own.name : `the workspace in ${file}`,
    minimum: setting("rust-version"),
    edition: setting("edition"),
    dependencies,
    unversioned,
    other: new Map(
      Object.entries(root)
        .filter(([key]) => !CARGO_JUDGED.has(key))
        .map(([key, value]) => [key, JSON.stringify(value)]),
    ),
  };
}

const goMajor = (version: string) =>
  semver.major(semver.coerce(version) ?? "0.0.0");

type Move = "added" | "breaking" | "downgrade" | "unknown" | "safe";

/** Go promises compatibility inside one major version, and nothing at all below v1. */
function goMove(from: Dependency, to: Dependency): Move {
  if (from.version === to.version) return "safe";
  const [previous, next] = [goMajor(from.version), goMajor(to.version)];
  if (previous !== next) return "breaking";
  if (next === 0) return "unknown";
  // Compatibility is only promised towards newer versions.
  const [older, newer] = [from.version, to.version].map((v) => semver.parse(v));
  return older && newer && semver.lt(newer, older) ? "downgrade" : "safe";
}

const cargoMove = (from: Dependency, to: Dependency): Move =>
  isBreakingMove(from.range, to.range) ? "breaking" : "safe";

interface Ecosystem {
  toolchain: string;
  /** How documents name it. */
  spoken: string;
  parse: (content: string, file: string) => NativeManifest;
  move: (from: Dependency, to: Dependency) => Move;
}

const ECOSYSTEMS: Record<string, Ecosystem> = {
  "go.mod": {
    toolchain: "Go",
    spoken: "go(?:lang)?",
    parse: parseGoMod,
    move: goMove,
  },
  "Cargo.toml": {
    toolchain: "Rust",
    spoken: "rust(?:c)?",
    parse: parseCargo,
    move: cargoMove,
  },
};

interface Pair {
  sides: FileSides;
  ecosystem: Ecosystem;
  before: NativeManifest;
  after: NativeManifest;
}

const quoteSetting = (
  sides: FileSides,
  side: Side,
  setting: { isLine: LineTest } | undefined,
) => (setting ? quoteLines(sides, side, setting.isLine, 1) : []);

/** README lines that still name the old minimum right after the toolchain. */
function outdatedLines(
  documents: FileSides[],
  spoken: string,
  previous: string,
): DecisionEvidence[] {
  const [major, minor] = previous.split(".");
  if (minor === undefined) return [];
  const promise = new RegExp(
    `\\b${spoken}\\b[^\\w.]*(?:version\\s+)?v?${major}\\.${minor}(?!\\d)`,
    "i",
  );
  return documents
    .filter(({ file }) => README.test(file))
    .flatMap((document) =>
      quoteLines(document, "head", (line) => promise.test(line)),
    );
}

function minimumDecision(
  { sides, ecosystem, before, after }: Pair,
  documents: FileSides[],
  unverified: string[],
): DecisionItem[] {
  const { toolchain, spoken } = ecosystem;
  const { value: previous = "" } = before.minimum ?? {};
  const { value: next = "" } = after.minimum ?? {};
  if (previous === next) return [];
  const evidence = [
    ...quoteSetting(sides, "base", before.minimum),
    ...quoteSetting(sides, "head", after.minimum),
  ];
  // No stated minimum accepts every version.
  const [from, to] = [previous, next].map((v) => semver.coerce(v || "0"));
  if (!from || !to) {
    unverified.push(
      Messages.unreadableRange(sides.file, toolchain, previous, next),
    );
    return [];
  }
  const kind = DecisionKinds.RUNTIME_RANGE;
  if (semver.lte(to, from)) {
    return [
      {
        kind,
        question: Messages.lowerMinimum(toolchain, previous, next, after.name),
        affected: Messages.WIDENED_AFFECTED,
        evidence,
        outdated: [],
      },
    ];
  }
  unverified.push(Messages.README_ONLY);
  return [
    {
      kind,
      question: Messages.raiseMinimum(toolchain, previous, next, after.name),
      affected: Messages.minimumAffected(toolchain, next, after.name),
      evidence,
      outdated: outdatedLines(documents, spoken, previous),
    },
  ];
}

function editionDecision({ sides, before, after }: Pair): DecisionItem[] {
  if (!before.edition || !after.edition) return [];
  if (before.edition.value === after.edition.value) return [];
  return [
    {
      kind: DecisionKinds.RUNTIME_RANGE,
      question: Messages.changeEdition(
        before.edition.value,
        after.edition.value,
        after.name,
      ),
      affected: Messages.EDITION_AFFECTED,
      evidence: [
        ...quoteSetting(sides, "base", before.edition),
        ...quoteSetting(sides, "head", after.edition),
      ],
      outdated: [],
    },
  ];
}

/** The declaration this one replaces: the same one, else another version or place of it. */
function previousOf(
  key: string,
  dependency: Dependency,
  before: NativeManifest,
): Dependency | undefined {
  const base = (name: string) => name.replace(GO_MAJOR_SUFFIX, "");
  return (
    before.dependencies.get(key) ??
    [...before.dependencies.values()].find(
      ({ name }) => base(name) === base(dependency.name),
    )
  );
}

interface DependencyChange {
  move: Move;
  previous?: Dependency;
  dependency: Dependency;
}

function dependencyChanges({
  ecosystem,
  before,
  after,
}: Pair): DependencyChange[] {
  return [...after.dependencies]
    .filter(([, { indirect }]) => !indirect)
    .map(([key, dependency]) => {
      const candidate = previousOf(key, dependency, before);
      // Another major version that stays next to this one was not replaced by it.
      const stays =
        candidate !== undefined &&
        candidate.name !== dependency.name &&
        after.dependencies.has(candidate.name);
      const previous = stays ? undefined : candidate;
      if (previous) {
        return {
          move: ecosystem.move(previous, dependency),
          previous,
          dependency,
        };
      }
      const move = before.unversioned.has(dependency.name)
        ? "unknown"
        : "added";
      return { move, dependency };
    });
}

/** `1.2`, or `example.com/lib v1.2.0` when the major version is part of the name. */
const versionBefore = ({ previous, dependency }: DependencyChange): string =>
  !previous || previous.name === dependency.name
    ? (previous?.version ?? "?")
    : `${previous.name} ${previous.version}`;

function dependencyDecisions(pair: Pair, unverified: string[]): DecisionItem[] {
  const { sides, after } = pair;
  const changes = dependencyChanges(pair);
  const describe = (wanted: Move, text: (change: DependencyChange) => string) =>
    changes.filter(({ move }) => move === wanted).map(text);

  const added = describe("added", ({ dependency: { name, version } }) =>
    `${name} ${version}`);
  const moved = describe("breaking", (change) =>
    Messages.movedDependency(
      change.dependency.name,
      versionBefore(change),
      change.dependency.version,
    ));
  const unknown = describe("unknown", (change) =>
    `${change.dependency.name} ${versionBefore(change)} → ${change.dependency.version}`);
  const options = changes
    .filter((c) => c.previous && c.previous.options !== c.dependency.options)
    .map(({ dependency }) => dependency.name);
  if (unknown.length > 0) {
    unverified.push(Messages.unjudgedDependencies(sides.file, unknown));
  }
  const downgraded = describe("downgrade", (change) =>
    `${change.dependency.name} ${versionBefore(change)} → ${change.dependency.version}`);
  if (downgraded.length > 0) {
    unverified.push(Messages.downgradedDependencies(sides.file, downgraded));
  }
  if (options.length > 0) {
    unverified.push(Messages.dependencyOptions(sides.file, options));
  }
  if (added.length + moved.length === 0) return [];

  const summary = [
    ...(added.length > 0 ? [Messages.addsDependencies(added)] : []),
    ...(moved.length > 0 ? [Messages.movesDependencies(moved)] : []),
  ].join("; ");
  return [
    {
      kind: DecisionKinds.DEPENDENCIES,
      question: Messages.shipDependencies(after.name, summary),
      affected: Messages.builtDependenciesAffected(after.name),
      evidence: changes
        .filter(({ move }) => move === "added" || move === "breaking")
        .flatMap(({ previous, dependency }) => [
          ...quoteSetting(sides, "base", previous),
          ...quoteSetting(sides, "head", dependency),
        ]),
      outdated: [],
    },
  ];
}

function otherSettings({ sides, before, after }: Pair, unverified: string[]) {
  const changed = [
    ...new Set([...before.other.keys(), ...after.other.keys()]),
  ].filter((key) => before.other.get(key) !== after.other.get(key));
  if (changed.length > 0) {
    unverified.push(Messages.otherSettings(sides.file, changed));
  }
}

/** Decisions stated by `go.mod` and `Cargo.toml` (#639). */
export function nativeManifestDecisions(
  manifests: FileSides[],
  documents: FileSides[],
  unverified: string[],
): DecisionItem[] {
  return manifests.flatMap((sides) => {
    const ecosystem = ECOSYSTEMS[sides.file.split("/").at(-1) ?? ""];
    if (!ecosystem) return [];
    if (sides.head === undefined) {
      unverified.push(Messages.removedManifest(sides.file));
      return [];
    }
    let pair: Pair;
    try {
      pair = {
        sides,
        ecosystem,
        before: ecosystem.parse(sides.base ?? "", sides.file),
        after: ecosystem.parse(sides.head, sides.file),
      };
    } catch {
      unverified.push(Messages.unreadableManifest(sides.file));
      return [];
    }
    if (sides.base === undefined) {
      unverified.push(Messages.newManifest(sides.file));
      return dependencyDecisions(pair, unverified);
    }
    otherSettings(pair, unverified);
    return [
      ...minimumDecision(pair, documents, unverified),
      ...editionDecision(pair),
      ...dependencyDecisions(pair, unverified),
    ];
  });
}

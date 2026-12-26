import { parse } from "smol-toml";
import semver from "semver";
import {
  DecisionKinds,
  type DecisionEvidence,
  type FileSides,
} from "@workspace/contracts";
import { quoteLines } from "./brief-text.js";
import { DecisionBriefMessages as Messages } from "./decision-brief-messages.js";
import type { NamedDecision } from "./request.js";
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
  /** Where it applies, when that is not everywhere: a target or the build script. */
  place?: string;
  /** Only listed because another dependency needs it. */
  indirect?: boolean;
}

/** The toolchain settings of one project. */
interface Requirements {
  name: string;
  /** Lowest supported toolchain version. */
  minimum?: Toolchain;
  edition?: Toolchain;
}

/** What `go.mod` and `Cargo.toml` have in common. */
interface NativeManifest extends Requirements {
  /** What a Cargo workspace offers its members; a package does not take it over by itself. */
  workspace?: Requirements;
  /** By place and name, so that the same one can be declared for several platforms. */
  dependencies: Map<string, Dependency>;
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
/** Compared by a rule of their own, or no concern of the people who use the crate. */
const CARGO_JUDGED = new Set([
  ...CARGO_DEPENDENCIES,
  "dev-dependencies",
  "target",
  "package",
  "workspace",
]);
const CARGO_PACKAGE_JUDGED = new Set([
  "rust-version",
  "edition",
  "version",
  "authors",
  "description",
  "documentation",
  "readme",
  "homepage",
  "repository",
  "keywords",
  "categories",
]);
const CARGO_WORKSPACE_JUDGED = new Set(["dependencies", "package"]);
/** Stands where a version would, for what the manifest states elsewhere. */
const INHERITED = "(from the workspace)";
const LOCAL = "(local)";
/** What Cargo assumes for a package that states no edition. */
const DEFAULT_EDITION = "2015";

/** The settings of one table that no rule judges, by their full name. */
const unjudged = (values: Table, judged: ReadonlySet<string>, prefix = "") =>
  Object.entries(values)
    .filter(([key]) => !judged.has(key))
    .map(([key, value]) => [prefix + key, JSON.stringify(value)] as const);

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

/** Where a Cargo dependency comes from, and the range to compare when it has one. */
function cargoSource(spec: Table): Pick<Dependency, "version" | "range"> {
  const { version, path, git, rev, tag, branch, workspace } = spec;
  const same = (text: string) => ({ version: text, range: text });
  if (workspace === true) return same(INHERITED);
  if (path !== undefined) return same(LOCAL);
  if (git !== undefined) {
    return same(
      [[git, rev ?? tag ?? branch].filter(Boolean).join("#"), version]
        .filter(Boolean)
        .join(" "),
    );
  }
  const stated = String(version ?? "*");
  return { version: stated, range: cargoRange(stated) };
}

const CARGO_SOURCE_KEYS = new Set([
  "version",
  "path",
  "git",
  "rev",
  "tag",
  "branch",
  "workspace",
]);

function cargoDependency(
  name: string,
  stated: unknown,
  isLine: LineTest,
  place?: string,
): Dependency {
  const spec = typeof stated === "string" ? { version: stated } : table(stated);
  return {
    name,
    ...cargoSource(spec),
    // Where a local crate is, and the version it has when published, are only named, not judged.
    options: JSON.stringify(
      unjudged(spec, spec.path === undefined ? CARGO_SOURCE_KEYS : new Set()),
    ),
    isLine,
    place,
  };
}

function parseCargo(content: string, file: string): NativeManifest {
  const root: Table = parse(content);
  const workspace = table(root.workspace);
  const own = table(root.package);
  const shared = table(workspace.package);
  const dependencies = new Map<string, Dependency>();

  const collect = (
    section: string,
    place: string | undefined,
    specs: unknown,
    inSection: (section: string) => boolean,
  ) => {
    for (const [name, spec] of Object.entries(table(specs))) {
      dependencies.set(
        `${section} ${name}`,
        cargoDependency(name, spec, tomlLine(content, inSection, name), place),
      );
    }
  };
  collect(
    "workspace",
    undefined,
    workspace.dependencies,
    (section) => section === "workspace.dependencies",
  );
  for (const kind of CARGO_DEPENDENCIES) {
    const forBuild = kind === "dependencies" ? "" : "build script";
    collect(
      kind,
      forBuild || undefined,
      root[kind],
      (section) => section === kind,
    );
    for (const [target, tables] of Object.entries(table(root.target))) {
      collect(
        `${target} ${kind}`,
        [target, forBuild].filter(Boolean).join(", "),
        table(tables)[kind],
        (section) => section.includes(target) && section.endsWith(`.${kind}`),
      );
    }
  }

  const requirements = (
    name: string,
    stated: Table,
    section: string,
    edition?: string,
  ): Requirements => {
    const setting = (key: string, fallback?: string): Toolchain | undefined => {
      const value = stated[key] ?? fallback;
      return value === undefined
        ? undefined
        : {
            // A crate that inherits holds a table here instead of a string.
            value: typeof value === "string" ? value : INHERITED,
            isLine: tomlLine(content, (inside) => inside === section, key),
          };
    };
    return {
      name,
      minimum: setting("rust-version"),
      edition: setting("edition", edition),
    };
  };
  const workspaceName = `the workspace in ${file}`;
  const name = typeof own.name === "string" ? own.name : workspaceName;
  return {
    ...requirements(
      name,
      own,
      "package",
      root.package === undefined ? undefined : DEFAULT_EDITION,
    ),
    workspace: requirements(workspaceName, shared, "workspace.package"),
    dependencies,
    other: new Map([
      ...unjudged(root, CARGO_JUDGED),
      ...unjudged(own, CARGO_PACKAGE_JUDGED, "package."),
      ...unjudged(shared, CARGO_PACKAGE_JUDGED, "workspace.package."),
      ...unjudged(workspace, CARGO_WORKSPACE_JUDGED, "workspace."),
    ]),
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

const isElsewhere = ({ version }: Dependency) =>
  version === INHERITED || version === LOCAL;

function cargoMove(from: Dependency, to: Dependency): Move {
  if (from.version === to.version) return "safe";
  if (isElsewhere(from) || isElsewhere(to)) return "unknown";
  return isBreakingMove(from.range, to.range) ? "breaking" : "safe";
}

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

/** Both minimums as comparable versions, unless they are equal or cannot be compared. */
function comparedMinimums(
  { file }: FileSides,
  toolchain: string,
  previous: string,
  next: string,
  unverified: string[],
): { from: semver.SemVer; to: semver.SemVer } | undefined {
  if (previous === next) return undefined;
  if (previous === INHERITED || next === INHERITED) {
    unverified.push(
      Messages.inheritedSetting(file, `minimum ${toolchain} version`),
    );
    return undefined;
  }
  // No stated minimum accepts every version.
  const [from, to] = [previous, next].map((v) => semver.coerce(v || "0"));
  if (!from || !to) {
    unverified.push(Messages.unreadableRange(file, toolchain, previous, next));
    return undefined;
  }
  if (semver.eq(from, to)) {
    // `1.22rc1` and `1.22` against `1.22.0`: Go tells them apart, the comparison above does not.
    unverified.push(Messages.sameMinimum(file, toolchain, previous, next));
    return undefined;
  }
  return { from, to };
}

function minimumDecision(
  { sides, ecosystem }: Pair,
  before: Requirements,
  after: Requirements,
  documents: FileSides[],
  unverified: string[],
): NamedDecision[] {
  const { toolchain, spoken } = ecosystem;
  const { value: previous = "" } = before.minimum ?? {};
  const { value: next = "" } = after.minimum ?? {};
  const compared = comparedMinimums(
    sides,
    toolchain,
    previous,
    next,
    unverified,
  );
  if (!compared) return [];
  const kind = DecisionKinds.RUNTIME_RANGE;
  const evidence = [
    ...quoteSetting(sides, "base", before.minimum),
    ...quoteSetting(sides, "head", after.minimum),
  ];
  if (semver.lt(compared.to, compared.from)) {
    return [
      {
        kind,
        names: [toolchain],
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
      names: [toolchain],
      question: Messages.raiseMinimum(toolchain, previous, next, after.name),
      affected: Messages.minimumAffected(toolchain, next, after.name),
      evidence,
      outdated: outdatedLines(documents, spoken, previous),
    },
  ];
}

function editionDecision(
  { sides }: Pair,
  before: Requirements,
  after: Requirements,
  unverified: string[],
): NamedDecision[] {
  if (before.edition?.value === after.edition?.value) return [];
  if (
    !before.edition ||
    !after.edition ||
    [before.edition.value, after.edition.value].includes(INHERITED)
  ) {
    unverified.push(Messages.inheritedSetting(sides.file, "edition"));
    return [];
  }
  return [
    {
      kind: DecisionKinds.RUNTIME_RANGE,
      names: ["edition"],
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

/** The declaration this one replaces: the same one, or another version or place of it that is gone. */
function previousOf(
  key: string,
  dependency: Dependency,
  { before, after }: Pair,
): Dependency | undefined {
  const base = (name: string) => name.replace(GO_MAJOR_SUFFIX, "");
  return (
    before.dependencies.get(key) ??
    [...before.dependencies].find(
      ([other, { name }]) =>
        base(name) === base(dependency.name) && !after.dependencies.has(other),
    )?.[1]
  );
}

interface DependencyChange {
  move: Move;
  previous?: Dependency;
  dependency: Dependency;
}

const isDirect = ({ indirect }: Dependency) => !indirect;

function dependencyChanges(pair: Pair): DependencyChange[] {
  return [...pair.after.dependencies]
    .filter(([, dependency]) => isDirect(dependency))
    .map(([key, dependency]) => {
      const previous = previousOf(key, dependency, pair);
      if (previous) {
        const move = pair.ecosystem.move(previous, dependency);
        return { move, previous, dependency };
      }
      // The workspace states the version, and is judged there.
      return { move: isElsewhere(dependency) ? "safe" : "added", dependency };
    });
}

/** Direct dependencies that are gone, or that only another dependency still needs. */
function droppedDependencies(
  { before, after }: Pair,
  changes: DependencyChange[],
): string[] {
  const replaced = new Set(changes.map(({ previous }) => previous));
  return [...before.dependencies]
    .filter(([key, dependency]) => {
      const now = after.dependencies.get(key);
      return (
        isDirect(dependency) &&
        !replaced.has(dependency) &&
        (now === undefined || !isDirect(now))
      );
    })
    .map(([, dependency]) => labelOf(dependency));
}

const labelOf = ({ name, place }: Dependency) =>
  place ? `${name} (${place})` : name;

/** `1.2`, or `example.com/lib v1.2.0` when the major version is part of the name. */
const versionBefore = ({ previous, dependency }: DependencyChange): string =>
  !previous || previous.name === dependency.name
    ? (previous?.version ?? "?")
    : `${previous.name} ${previous.version}`;

function dependencyDecisions(
  pair: Pair,
  unverified: string[],
): NamedDecision[] {
  const { sides, after } = pair;
  const changes = dependencyChanges(pair);
  const describe = (wanted: Move, text: (change: DependencyChange) => string) =>
    changes.filter(({ move }) => move === wanted).map(text);

  const added = describe("added", ({ dependency }) =>
    `${labelOf(dependency)} ${dependency.version}`);
  const moved = describe("breaking", (change) =>
    Messages.movedDependency(
      labelOf(change.dependency),
      versionBefore(change),
      change.dependency.version,
    ));
  const unknown = describe("unknown", (change) =>
    `${labelOf(change.dependency)} ${versionBefore(change)} → ${change.dependency.version}`);
  const options = changes
    .filter((c) => c.previous && c.previous.options !== c.dependency.options)
    .map(({ dependency }) => labelOf(dependency));
  const places = changes.flatMap(({ previous, dependency }) =>
    previous && previous.place !== dependency.place
      ? [
          `${dependency.name} from ${previous.place ?? "everywhere"} to ${dependency.place ?? "everywhere"}`,
        ]
      : [],
  );
  if (places.length > 0) {
    unverified.push(Messages.movedPlaces(sides.file, places));
  }
  const dropped = droppedDependencies(pair, changes);
  if (dropped.length > 0) {
    unverified.push(Messages.droppedDependencies(sides.file, dropped));
  }
  if (unknown.length > 0) {
    unverified.push(Messages.unjudgedDependencies(sides.file, unknown));
  }
  const downgraded = describe("downgrade", (change) =>
    `${labelOf(change.dependency)} ${versionBefore(change)} → ${change.dependency.version}`);
  if (downgraded.length > 0) {
    unverified.push(Messages.downgradedDependencies(sides.file, downgraded));
  }
  if (options.length > 0) {
    unverified.push(Messages.dependencyOptions(sides.file, options));
  }
  if (added.length + moved.length === 0) return [];

  const decided = changes.filter(
    ({ move }) => move === "added" || move === "breaking",
  );
  const summary = [
    ...(added.length > 0 ? [Messages.addsDependencies(added)] : []),
    ...(moved.length > 0 ? [Messages.movesDependencies(moved)] : []),
  ].join("; ");
  return [
    {
      kind: DecisionKinds.DEPENDENCIES,
      names: decided.map(({ dependency }) => dependency.name),
      question: Messages.shipDependencies(after.name, summary),
      affected: Messages.builtDependenciesAffected(after.name),
      evidence: decided.flatMap(({ previous, dependency }) => [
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
): NamedDecision[] {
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
    const { before, after } = pair;
    const none = { name: after.name };
    const projects = [
      [before, after],
      [before.workspace ?? none, after.workspace ?? none],
    ] as const;
    return [
      ...projects.flatMap(([old, current]) => [
        ...minimumDecision(pair, old, current, documents, unverified),
        ...editionDecision(pair, old, current, unverified),
      ]),
      ...dependencyDecisions(pair, unverified),
    ];
  });
}

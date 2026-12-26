import semver from "semver";
import {
  DecisionKinds,
  type DecisionEvidence,
  type DecisionItem,
  type FileSides,
} from "@workspace/contracts";
import { quoteLines } from "./brief-text.js";
import { DecisionBriefMessages as Messages } from "./decision-brief-messages.js";
import type { NamedDecision } from "./request.js";

const NODE_ENGINE = "node";
/** Only bounds the listing of dropped majors. */
const MAX_LISTED_MAJOR = 40;
const ANY_VERSION = "*";
export const README = /(^|\/)readme[^/]*$/i;

interface Manifest {
  name?: string;
  private?: boolean;
  bin?: string | Record<string, string>;
  engines?: Record<string, string>;
  dependencies?: Record<string, string>;
}

interface ManifestPair {
  sides: FileSides;
  name: string;
  before: Manifest;
  after: Manifest;
}

function parseManifest(content: string): Manifest | undefined {
  try {
    const parsed: unknown = JSON.parse(content);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Manifest)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The line that declares `key` inside the top-level `block` of a manifest. */
function declarationLine(
  sides: FileSides,
  side: DecisionEvidence["side"],
  block: string,
  key: string,
): DecisionEvidence[] {
  const start = (sides[side] ?? "")
    .split(/\r?\n/)
    .findIndex((line) => line.includes(`"${block}"`));
  if (start < 0) return [];
  return quoteLines(
    sides,
    side,
    (line, index) => index >= start && line.includes(`"${key}"`),
    1,
  );
}

function droppedMajors(base: string, head: string): number[] {
  return Array.from({ length: MAX_LISTED_MAJOR }, (_, major) => major).filter(
    (major) =>
      semver.intersects(`${major}.x`, base) &&
      !semver.intersects(`${major}.x`, head),
  );
}

function outdatedNodeLines(
  documents: FileSides[],
  dropped: number[],
): DecisionEvidence[] {
  if (dropped.length === 0) return [];
  // The version has to follow the name directly ("Node.js | 20", "node >= 20", "Node version 20").
  const promise = new RegExp(
    `\\bnode(?:\\.?js)?(?:\\s+version)?[^\\w.]*v?(?:${dropped.join("|")})\\b`,
    "i",
  );
  return documents
    .filter(({ file }) => README.test(file))
    .flatMap((document) =>
      quoteLines(document, "head", (line) => promise.test(line)),
    );
}

/** The question a changed range raises, or nothing when both ranges accept the same versions. */
function rangeDecision(
  engine: string,
  previous: string,
  next: string,
  name: string,
  documents: FileSides[],
): Pick<DecisionItem, "question" | "affected" | "outdated"> | undefined {
  const isNode = engine === NODE_ENGINE;
  const label = isNode ? Messages.NODE : engine;
  if (semver.subset(previous, next)) {
    if (semver.subset(next, previous)) return undefined;
    return {
      question: Messages.widenRange(label, previous, next, name),
      affected: Messages.WIDENED_AFFECTED,
      outdated: [],
    };
  }
  // Without a previous range every old major counts as dropped; listing them helps nobody.
  const dropped = previous === ANY_VERSION ? [] : droppedMajors(previous, next);
  return {
    question:
      dropped.length > 0
        ? Messages.dropVersions(label, dropped.join(", "), name)
        : Messages.narrowRange(label, previous, next, name),
    affected: Messages.runtimeAffected(name, engine, next),
    outdated: isNode ? outdatedNodeLines(documents, dropped) : [],
  };
}

function runtimeRangeDecisions(
  { sides, name, before, after }: ManifestPair,
  documents: FileSides[],
  unverified: string[],
): NamedDecision[] {
  const old = before.engines ?? {};
  const current = after.engines ?? {};
  const engines = new Set([...Object.keys(old), ...Object.keys(current)]);
  return [...engines].flatMap((engine) => {
    const previous = old[engine] ?? ANY_VERSION;
    const next = current[engine] ?? ANY_VERSION;
    if (previous === next) return [];
    if (!semver.validRange(previous) || !semver.validRange(next)) {
      unverified.push(
        Messages.unreadableRange(sides.file, engine, previous, next),
      );
      return [];
    }
    const decision = rangeDecision(engine, previous, next, name, documents);
    if (!decision) return [];
    if (engine === NODE_ENGINE) unverified.push(Messages.README_ONLY);
    return [
      {
        kind: DecisionKinds.RUNTIME_RANGE,
        names: [engine],
        ...decision,
        evidence: [
          ...declarationLine(sides, "base", "engines", engine),
          ...declarationLine(sides, "head", "engines", engine),
        ],
      },
    ];
  });
}

/**
 * A move is safe when the new range only allows versions the old one allowed, or when both stay
 * inside one caret range, which never crosses a breaking version.
 */
export function isBreakingMove(previous: string, next: string): boolean {
  if (!semver.validRange(previous) || !semver.validRange(next)) {
    return previous !== next;
  }
  if (semver.subset(next, previous)) return false;
  const from = semver.minVersion(previous);
  const to = semver.minVersion(next);
  if (!from || !to) return true;
  const caret = `^${semver.lt(from, to) ? from.version : to.version}`;
  return !(
    semver.satisfies(from, caret) &&
    semver.satisfies(to, caret) &&
    semver.subset(next, caret)
  );
}

function dependencyDecisions({
  sides,
  name,
  before,
  after,
}: ManifestPair): NamedDecision[] {
  const changes: string[] = [];
  const evidence: DecisionEvidence[] = [];
  const line = (side: DecisionEvidence["side"], dependency: string) =>
    declarationLine(sides, side, "dependencies", dependency);

  const names: string[] = [];
  const added: string[] = [];
  const moved: string[] = [];
  for (const [dependency, next] of Object.entries(after.dependencies ?? {})) {
    // Local links are bundled or published together, not a third party.
    if (/^(?:workspace|link|file):/.test(next)) continue;
    const previous = before.dependencies?.[dependency];
    if (previous === undefined) {
      names.push(dependency);
      added.push(`${dependency} ${next}`);
      evidence.push(...line("head", dependency));
    } else if (isBreakingMove(previous, next)) {
      names.push(dependency);
      moved.push(Messages.movedDependency(dependency, previous, next));
      evidence.push(...line("base", dependency), ...line("head", dependency));
    }
  }
  if (added.length > 0) changes.push(Messages.addsDependencies(added));
  if (moved.length > 0) changes.push(Messages.movesDependencies(moved));
  if (changes.length === 0) return [];

  return [
    {
      kind: DecisionKinds.DEPENDENCIES,
      names,
      question: Messages.shipDependencies(name, changes.join("; ")),
      affected: Messages.dependenciesAffected(name),
      evidence,
      outdated: [],
    },
  ];
}

function executables({ bin, name }: Manifest): string[] {
  if (typeof bin === "string") return name ? [name] : [];
  return Object.keys(bin ?? {});
}

function removedExecutables({
  sides,
  before,
  after,
}: ManifestPair): NamedDecision[] {
  const kept = new Set(executables(after));
  return executables(before)
    .filter((command) => !kept.has(command))
    .map((command) => ({
      kind: DecisionKinds.CLI_REMOVAL,
      names: [command],
      question: Messages.removeCommand(command),
      affected: Messages.cliAffected(command),
      evidence: declarationLine(sides, "base", "bin", command),
      outdated: [],
    }));
}

function noteDropped(
  { sides, before, after }: ManifestPair,
  unverified: string[],
): void {
  const kept = after.dependencies ?? {};
  const dropped = Object.keys(before.dependencies ?? {}).filter(
    (name) => kept[name] === undefined,
  );
  if (dropped.length > 0) {
    unverified.push(Messages.droppedDependencies(sides.file, dropped));
  }
}

/** Decisions stated by the manifests of published packages. */
export function manifestDecisions(
  manifests: FileSides[],
  documents: FileSides[],
  unverified: string[],
): NamedDecision[] {
  return manifests.flatMap((sides) => {
    const before = parseManifest(sides.base ?? "{}");
    const after = parseManifest(sides.head ?? "{}");
    if (!before || !after) {
      unverified.push(Messages.unreadableManifest(sides.file));
      return [];
    }
    if (after.private === true) return [];
    const pair = { sides, name: after.name ?? sides.file, before, after };
    if (sides.head === undefined) {
      if (before.private !== true) {
        unverified.push(Messages.removedManifest(sides.file));
      }
      return [];
    }
    if (sides.base === undefined) {
      unverified.push(Messages.newManifest(sides.file));
      return dependencyDecisions(pair);
    }
    noteDropped(pair, unverified);
    return [
      ...runtimeRangeDecisions(pair, documents, unverified),
      ...removedExecutables(pair),
      ...dependencyDecisions(pair),
    ];
  });
}

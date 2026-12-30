import type { ChangedFileEntry } from "./git.interfaces.js";

/** One quoted line that backs a statement in the brief. */
export interface DecisionEvidence {
  file: string;
  /** 1-indexed. */
  line: number;
  /** Which side of the comparison the line was read from. */
  side: "base" | "head";
  text: string;
}

export const DecisionKinds = {
  /** The supported versions of a runtime or toolchain change. */
  RUNTIME_RANGE: "runtime-range",
  /** A project adds a runtime dependency, or moves one to another major version. */
  DEPENDENCIES: "dependencies",
  /** A documented command or flag of a shipped CLI is gone. */
  CLI_REMOVAL: "cli-removal",
  /** What the token of a GitHub workflow may do changed. */
  WORKFLOW_PERMISSIONS: "workflow-permissions",
  /** A database migration is added, edited or removed. */
  MIGRATION: "migration",
} as const;

export type DecisionKind = (typeof DecisionKinds)[keyof typeof DecisionKinds];

export interface DecisionItem {
  kind: DecisionKind;
  /** What the reviewer has to accept or reject, as one question. */
  question: string;
  /** Who is affected, and how. */
  affected: string;
  evidence: DecisionEvidence[];
  /** Lines elsewhere that still state the old situation. */
  outdated: DecisionEvidence[];
  /** What this is about, by name, that the request does not mention. Only set with a request. */
  unmentioned?: string[];
}

export interface DecisionBrief {
  /** The versions the brief compares. `null` means the working tree, or unknown for `graphSha`. */
  versions: {
    baseSha: string | null;
    headSha: string | null;
    graphSha: string | null;
  };
  decisions: DecisionItem[];
  /** What was not checked, or could not be. */
  unverified: string[];
  /** The checklist of the request, word for word. Nothing here says that it was done. */
  asked?: string[];
}

/** One file on both sides of the comparison; a missing side means it does not exist there. */
export interface FileSides {
  file: string;
  base?: string;
  head?: string;
}

export interface DecisionBriefInput {
  versions: DecisionBrief["versions"];
  /** The issue or plan the change answers, as written before the work (#655). */
  request?: string;
  /** Every changed file, to say which of them no detector reads. */
  changes: ChangedFileEntry[];
  /** Changed `package.json` files. */
  manifests: FileSides[];
  /** Changed `go.mod` and `Cargo.toml` files. */
  nativeManifests: FileSides[];
  /** Changed migration files. */
  migrations: FileSides[];
  /** Changed GitHub workflows. */
  workflows?: FileSides[];
  /** Every source file of the packages that ship a command and were changed, so that a flag that
   *  only moved to another file is not reported as removed. */
  commandSources: FileSides[];
  /** Names the shipped commands are called by. */
  executables: string[];
  /** Every Markdown document. */
  documents: FileSides[];
  /** What was left out because the repository has too many files. */
  skipped: { commandSources: boolean; documents: boolean };
}

export interface IDecisionBriefService {
  buildBrief(input: DecisionBriefInput): DecisionBrief;
}

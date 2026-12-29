import {
  wholeFile,
  DECISIONS_JUDGED_UP_TO,
  L3_IMPORT_SOURCE,
  ValidityStatuses,
  type ChangedFileEntry,
  type IAstProcessor,
  type IGraphStore,
  type IGitProvider,
  type L3AnchorRange,
  type L3NodeRow,
  type ValidityStatus,
} from "@workspace/contracts";
import {
  readFunctionSignatures,
  signaturesTouching,
} from "../../utils/function-signatures.js";
import { lineFingerprints } from "../../utils/line-fingerprints.js";

const HEAD_REF = "HEAD";
/** Below this share of its original lines, the code a decision describes counts as rewritten.
 *  shortcut: one flat share, tune it when real decisions are judged wrongly. */
const MIN_SURVIVING_SHARE = 0.1;

export interface L3ValidityPassResult {
  /** Rows whose status actually flipped to `active`, wrongly discarded ones included. */
  activated: number;
  /** Rows demoted to `garbage` ("dead/superseded"): the code they describe is gone. */
  superseded: number;
  /** True when this run only stamped the baseline cursor (no prior pass ever ran) and judged nothing. */
  baseline: boolean;
}

type Git = Pick<
  IGitProvider,
  "getHeadSha" | "getChangedFilesSince" | "readFileAtRef"
>;

function parseArray<T>(json: string | null): T[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/** Compares what a decision described with what HEAD contains (#587, #612): neither a rewritten
 *  commit sha nor a shifted line number changes the answer. */
class SurvivalJudge {
  private readonly contents = new Map<string, Promise<string | undefined>>();
  private readonly renames: Map<string, string>;

  constructor(
    private readonly workspaceRoot: string,
    private readonly git: Git,
    private readonly parser: IAstProcessor,
    changes: ChangedFileEntry[],
  ) {
    this.renames = new Map(
      changes.flatMap(({ file, oldFile }) =>
        oldFile === undefined ? [] : [[oldFile, file]],
      ),
    );
  }

  /** `null` when either side cannot be read, which is no evidence of death. */
  async survives(
    row: L3NodeRow,
    anchors: L3AnchorRange[],
  ): Promise<boolean | null> {
    let total = 0;
    let found = 0;
    for (const anchor of anchors) {
      const original = await this.originalLines(row, anchor);
      const head = await this.headContent(anchor.path);
      if (!original || head === undefined) return null;
      const current = new Set(
        lineFingerprints(head.split(/\r?\n/), !anchor.lines),
      );
      total += original.length;
      found += original.filter((line) => current.has(line)).length;
    }
    if (total === 0) return null;
    if (found / total >= MIN_SURVIVING_SHARE) return true;
    return this.offersSameFunction(row, anchors);
  }

  /** A function that keeps its name and parameters still offers the same thing; a new body is an
   *  internal change (owner decision, #612). */
  private async offersSameFunction(
    row: L3NodeRow,
    anchors: L3AnchorRange[],
  ): Promise<boolean | null> {
    for (const anchor of anchors) {
      const original = await this.originalFunctions(row, anchor);
      if (original?.length === 0) continue;
      const head = await this.headContent(anchor.path);
      const current =
        head === undefined ? null : await this.parse(anchor.path, head);
      if (!original || !current) return null;
      const offered = new Set(current.map(({ signature }) => signature));
      if (original.some((signature) => offered.has(signature))) return true;
    }
    return false;
  }

  /** Rows written before fingerprints were stored are read back from their own commit. */
  private async originalLines(
    row: L3NodeRow,
    { path, originalPath, startRow, endRow, lines }: L3AnchorRange,
  ): Promise<string[] | null> {
    if (lines) return lines;
    const content = await this.originalContent(row, originalPath ?? path);
    return content === undefined
      ? null
      : lineFingerprints(
          content.split(/\r?\n/).slice(startRow, endRow + 1),
          true,
        );
  }

  private async originalFunctions(
    row: L3NodeRow,
    anchor: L3AnchorRange,
  ): Promise<string[] | null> {
    if (anchor.functions) return anchor.functions;
    const content = await this.originalContent(
      row,
      anchor.originalPath ?? anchor.path,
    );
    if (content === undefined) return null;
    const functions = await this.parse(anchor.path, content);
    return functions && signaturesTouching(functions, anchor);
  }

  private async originalContent(
    row: L3NodeRow,
    path: string,
  ): Promise<string | undefined> {
    const commits = new Set([
      ...(row.commit_hash ? [row.commit_hash] : []),
      ...parseArray<string>(row.source_commits),
      ...parseArray<string>(row.initial_source_commits),
    ]);
    for (const commit of commits) {
      const content = await this.contentAt(commit, path);
      if (content !== undefined) return content;
    }
    return undefined;
  }

  /** Many decisions share a file and a commit. */
  private contentAt(commit: string, path: string): Promise<string | undefined> {
    const name = `${commit}:${path}`;
    let content = this.contents.get(name);
    if (!content) {
      content = this.git.readFileAtRef(this.workspaceRoot, commit, path);
      this.contents.set(name, content);
    }
    return content;
  }

  private headContent(path: string): Promise<string | undefined> {
    return this.contentAt(HEAD_REF, this.renames.get(path) ?? path);
  }

  private parse(path: string, content: string) {
    return readFunctionSignatures(
      this.parser,
      this.workspaceRoot,
      path,
      content,
    );
  }
}

function nextStatus(
  current: L3NodeRow["validity_status"],
  survives: boolean | null,
): ValidityStatus | undefined {
  if (survives === null) {
    return current === ValidityStatuses.PENDING
      ? ValidityStatuses.ACTIVE
      : undefined;
  }
  return survives ? ValidityStatuses.ACTIVE : ValidityStatuses.GARBAGE;
}

/** Written in another clone or worktree, and not yet compared with the code that is here. */
function isUnjudgedImport(row: L3NodeRow): boolean {
  const isOpen =
    row.validity_status === ValidityStatuses.PENDING ||
    row.validity_status === ValidityStatuses.GARBAGE;
  return isOpen && row.source === L3_IMPORT_SOURCE;
}

/** The code a decision is about. One that was recorded without a commit of its own has no region;
 *  then it is about its files as they were (owner decision, 2026-12-29). */
function anchorsOf(row: L3NodeRow): L3AnchorRange[] {
  const regions = parseArray<L3AnchorRange>(row.anchor_ranges);
  if (regions.length > 0) return regions;
  return parseArray<string>(row.source_files).map(wholeFile);
}

/** The status a row should have, or `undefined` when this pass has nothing to say about it. */
async function judgeRow(
  row: L3NodeRow,
  changedPaths: ReadonlySet<string>,
  judge: SurvivalJudge,
): Promise<ValidityStatus | undefined> {
  // `draft` rows belong to their author's in-progress editing flow, not this pass.
  if (row.validity_status === ValidityStatuses.DRAFT) return undefined;
  const anchors = anchorsOf(row);
  const isDue =
    isUnjudgedImport(row) ||
    row.validity_status === ValidityStatuses.GARBAGE ||
    anchors.some(({ path }) => changedPaths.has(path));
  if (anchors.length === 0 || !isDue) return undefined;
  return nextStatus(row.validity_status, await judge.survives(row, anchors));
}

/**
 * Issue #68's authority judgment, run against the current HEAD tree (which is the merge result
 * by the time any local run observes it). A decision stays `active` while the code its writing
 * commit introduced is still there, or while a function it was written in keeps its name and
 * parameters. Otherwise it becomes `garbage` ("dead/superseded" -- demoted, still queryable with
 * an explicit validity attribute).
 *
 * Cursor semantics (`docuvia_meta['l3ValidityJudgedSha']`): the first-ever run stamps the
 * baseline without judging anything (pre-existing rows were written by commits already in
 * history; there is no meaningful "since" to diff), and every later run judges the live rows
 * whose files changed in `cursor..HEAD`, then advances the cursor. Decisions of other clones are
 * judged once when they are new here, because the code can have changed since they were written. `garbage` rows are looked at
 * every time, because earlier versions discarded decisions whose code never changed.
 */
export async function runL3ValidityPass(deps: {
  workspaceRoot: string;
  store: IGraphStore;
  git: Git;
  parser: IAstProcessor;
}): Promise<L3ValidityPassResult> {
  const { workspaceRoot, store, git, parser } = deps;

  const headSha = await git.getHeadSha(workspaceRoot);
  const result: L3ValidityPassResult = {
    activated: 0,
    superseded: 0,
    baseline: false,
  };
  if (!headSha) return result;

  const previousSha = store.meta.get(DECISIONS_JUDGED_UP_TO);
  if (!previousSha) {
    store.meta.set(DECISIONS_JUDGED_UP_TO, headSha);
    result.baseline = true;
    return result;
  }
  const isMoved = previousSha !== headSha;
  const rows = store.l3
    .getAllAnchored()
    .filter((row) => isMoved || isUnjudgedImport(row));
  if (rows.length === 0 && !isMoved) return result;

  const changes = isMoved
    ? await git.getChangedFilesSince(workspaceRoot, previousSha, HEAD_REF)
    : [];
  const changedPaths = new Set(
    changes.flatMap(({ file, oldFile }) =>
      oldFile ? [file, oldFile] : [file],
    ),
  );
  const judge = new SurvivalJudge(workspaceRoot, git, parser, changes);

  for (const row of rows) {
    const status = await judgeRow(row, changedPaths, judge);
    if (status === undefined || status === row.validity_status) continue;
    store.l3.updateValidityStatus(row.id, status);
    if (status === ValidityStatuses.ACTIVE) result.activated++;
    else result.superseded++;
  }

  store.meta.set(DECISIONS_JUDGED_UP_TO, headSha);
  return result;
}

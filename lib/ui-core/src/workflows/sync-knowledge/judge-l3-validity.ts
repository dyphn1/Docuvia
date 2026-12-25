import {
  ValidityStatuses,
  type ChangedFileEntry,
  type IGraphStore,
  type IGitProvider,
  type L3AnchorRange,
  type L3NodeRow,
  type ValidityStatus,
} from "@workspace/contracts";
import { lineFingerprints } from "../../utils/line-fingerprints.js";

/** `docuvia_meta` key for the validity pass's cursor: the source HEAD sha last judged. */
const VALIDITY_JUDGED_SHA_KEY = "l3ValidityJudgedSha";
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

/** Compares what a decision described with what HEAD contains, by content (#587): neither a
 *  rewritten commit sha nor a shifted line number changes the answer. */
class SurvivalJudge {
  private readonly headFiles = new Map<string, Promise<Set<string> | null>>();
  private readonly renames: Map<string, string>;

  constructor(
    private readonly workspaceRoot: string,
    private readonly git: Git,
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
      const current = await this.headLines(anchor.path);
      if (!original || !current) return null;
      total += original.length;
      found += original.filter((line) => current.has(line)).length;
    }
    return total === 0 ? null : found / total >= MIN_SURVIVING_SHARE;
  }

  /** Rows written before fingerprints were stored are read back from their own commit. */
  private async originalLines(
    row: L3NodeRow,
    { path, startRow, endRow, lines }: L3AnchorRange,
  ): Promise<string[] | null> {
    if (lines) return lines;
    const commits = [
      ...(row.commit_hash ? [row.commit_hash] : []),
      ...parseArray<string>(row.source_commits),
      ...parseArray<string>(row.initial_source_commits),
    ];
    for (const commit of new Set(commits)) {
      const content = await this.git.readFileAtRef(
        this.workspaceRoot,
        commit,
        path,
      );
      if (content !== undefined) {
        return lineFingerprints(
          content.split(/\r?\n/).slice(startRow, endRow + 1),
        );
      }
    }
    return null;
  }

  private headLines(path: string): Promise<Set<string> | null> {
    let lines = this.headFiles.get(path);
    if (!lines) {
      lines = this.readHead(path);
      this.headFiles.set(path, lines);
    }
    return lines;
  }

  private async readHead(path: string): Promise<Set<string> | null> {
    const content = await this.git.readFileAtRef(
      this.workspaceRoot,
      HEAD_REF,
      this.renames.get(path) ?? path,
    );
    return content === undefined
      ? null
      : new Set(lineFingerprints(content.split(/\r?\n/)));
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

/** The status a row should have, or `undefined` when this pass has nothing to say about it. */
async function judgeRow(
  row: L3NodeRow,
  changedPaths: ReadonlySet<string>,
  judge: SurvivalJudge,
): Promise<ValidityStatus | undefined> {
  // `draft` rows belong to their author's in-progress editing flow, not this pass.
  if (row.validity_status === ValidityStatuses.DRAFT) return undefined;
  const anchors = parseArray<L3AnchorRange>(row.anchor_ranges);
  const isDue =
    row.validity_status === ValidityStatuses.GARBAGE ||
    anchors.some(({ path }) => changedPaths.has(path));
  if (anchors.length === 0 || !isDue) return undefined;
  return nextStatus(row.validity_status, await judge.survives(row, anchors));
}

/**
 * Issue #68's authority judgment, run against the current HEAD tree (which is the merge result
 * by the time any local run observes it). A decision stays `active` while the code its writing
 * commit introduced is still there, and becomes `garbage` ("dead/superseded" -- demoted, still
 * queryable with an explicit validity attribute) once that code has been rewritten.
 *
 * Cursor semantics (`docuvia_meta['l3ValidityJudgedSha']`): the first-ever run stamps the
 * baseline without judging anything (pre-existing rows were written by commits already in
 * history; there is no meaningful "since" to diff), and every later run judges the live rows
 * whose files changed in `cursor..HEAD`, then advances the cursor. `garbage` rows are looked at
 * every time, because earlier versions discarded decisions whose code never changed.
 */
export async function runL3ValidityPass(deps: {
  workspaceRoot: string;
  store: IGraphStore;
  git: Git;
}): Promise<L3ValidityPassResult> {
  const { workspaceRoot, store, git } = deps;

  const headSha = await git.getHeadSha(workspaceRoot);
  const result: L3ValidityPassResult = {
    activated: 0,
    superseded: 0,
    baseline: false,
  };
  if (!headSha) return result;

  const previousSha = store.meta.get(VALIDITY_JUDGED_SHA_KEY);
  if (previousSha === headSha) return result;
  if (!previousSha) {
    store.meta.set(VALIDITY_JUDGED_SHA_KEY, headSha);
    result.baseline = true;
    return result;
  }

  const changes = await git.getChangedFilesSince(
    workspaceRoot,
    previousSha,
    HEAD_REF,
  );
  const changedPaths = new Set(
    changes.flatMap(({ file, oldFile }) =>
      oldFile ? [file, oldFile] : [file],
    ),
  );
  const judge = new SurvivalJudge(workspaceRoot, git, changes);

  for (const row of store.l3.getAllAnchored()) {
    const status = await judgeRow(row, changedPaths, judge);
    if (status === undefined || status === row.validity_status) continue;
    store.l3.updateValidityStatus(row.id, status);
    if (status === ValidityStatuses.ACTIVE) result.activated++;
    else result.superseded++;
  }

  store.meta.set(VALIDITY_JUDGED_SHA_KEY, headSha);
  return result;
}

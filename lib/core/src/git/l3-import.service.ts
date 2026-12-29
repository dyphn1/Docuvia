import path from "node:path";
import type { IGitProvider, IGraphStore, ILogger } from "@workspace/contracts";
import { DECISIONS_JUDGED_UP_TO, createNoopLogger } from "@workspace/contracts";
import { GitConstants } from "@workspace/contracts";
import { createDecisionReach } from "./decision-reach.js";
import { GitMessages } from "./git-constants.js";
import {
  computeL2GitPathsByNodeKey,
  parseL3Card,
  type ParsedL3Card,
} from "./l3-card-renderer.js";

interface RenderedNodeJson {
  id: string;
  name: string;
  filePath?: string;
}

interface RenderedEdgeJson {
  source: string;
  target: string;
  type: string;
}

/** Mirrors `HydrationService`'s identically-shaped, identically-named private parsers (kept as a
 *  small, self-contained duplicate here rather than an exported cross-file dependency, since the
 *  two call sites read the same `graph/*.jsonl` shape for different purposes — L2 bulk-load vs.
 *  this module's `l2_path` -> `nodeKey` resolution — and shouldn't be coupled by a shared private
 *  helper neither owns). */
function parseNodesJsonl(
  raw: string | undefined,
): Array<{ nodeKey: string; name: string; filePath?: string }> {
  if (!raw) return [];
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const node = JSON.parse(line) as RenderedNodeJson;
      return { nodeKey: node.id, name: node.name, filePath: node.filePath };
    });
}

function parseEdgesJsonl(
  raw: string | undefined,
): Array<{ source: string; target: string; type: string }> {
  if (!raw) return [];
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RenderedEdgeJson);
}

export interface L3ImportResult {
  /** L3 cards found under `knowledge/_l3/` at `knowledgeSha`. */
  cardsFound: number;
  /** Of `cardsFound`, how many were newly inserted into local `l3_nodes` (the rest already
   *  existed locally by `content_hash`, or couldn't be resolved to a local L2 node yet). */
  imported: number;
}

/** The snapshot can be from before the file came back; then the card itself names the file. */
function findCardNode(
  store: IGraphStore,
  card: ParsedL3Card,
  nodeKeyByL2Path: ReadonlyMap<string, string>,
): number | undefined {
  const [file] = card.source_files ?? [];
  for (const nodeKey of [nodeKeyByL2Path.get(card.l2_path), file]) {
    const id = nodeKey && store.graph.findNodeIdByNodeKey(nodeKey);
    if (id) return id;
  }
  return undefined;
}

/** False when it was here already. */
function importCard(
  store: IGraphStore,
  card: ParsedL3Card,
  nodeKeyByL2Path: ReadonlyMap<string, string>,
): boolean {
  // Without a node it still can be found by its words, and is linked when its file comes back.
  const l2NodeId = findCardNode(store, card, nodeKeyByL2Path) ?? null;
  return store.l3.importCard({
    l2NodeId,
    contentHash: card.content_hash,
    title: card.title,
    content: card.content,
    nodeType: card.node_type,
    sourceCommits: card.source_commits,
    extractionModel: card.extraction_model,
    sourceFiles: card.source_files,
    createdAt: card.created_at,
    originalSource: card.authored_by,
    confidence: card.confidence,
    // From a file that anybody can edit.
    anchorRanges: Array.isArray(card.anchor_ranges)
      ? card.anchor_ranges
      : undefined,
    isObsolete: card.is_obsolete === true,
  }).imported;
}

/** The text of every card by its path; one call of git for all of them where that is possible. */
async function readCards(
  git: IGitProvider,
  cwd: string,
  sha: string,
  cardPaths: string[],
): Promise<Map<string, string>> {
  if (git.readFilesAtRef) return git.readFilesAtRef(cwd, sha, cardPaths);
  const cards = new Map<string, string>();
  for (const cardPath of cardPaths) {
    const raw = await git.readFileAtRef(cwd, sha, cardPath);
    if (raw) cards.set(cardPath, raw);
  }
  return cards;
}

/**
 * The decisions at `knowledgeSha` that local.db does not have and that were belong to this
 * version. One of a branch that is not merged stays out, because all worktrees share them (#790).
 */
export async function readNewDecisions(
  git: IGitProvider,
  cwd: string,
  knowledgeSha: string,
  store: IGraphStore,
): Promise<ParsedL3Card[]> {
  const known = new Set([
    ...store.l3.getAllExportable().map((row) => row.content_hash),
    ...(store.l3.getAllObsolete?.() ?? []).map((row) => row.content_hash),
  ]);
  const cardPaths = await git.listFilesAtRef(
    cwd,
    knowledgeSha,
    `${GitConstants.KNOWLEDGE_DIR_NAME}/${GitConstants.L3_DIR_NAME}`,
  );
  const missing = cardPaths.filter(
    (card) => !known.has(path.posix.basename(card, ".md")),
  );
  if (missing.length === 0) return [];
  const texts = await readCards(git, cwd, knowledgeSha, missing);
  const cards = [...texts.values()].flatMap((raw) => parseL3Card(raw) ?? []);

  return reachedOnly(cards, await createDecisionReach(git, cwd));
}

const REACH_BATCH = 8;

async function reachedOnly(
  cards: readonly ParsedL3Card[],
  isReached: Awaited<ReturnType<typeof createDecisionReach>>,
): Promise<ParsedL3Card[]> {
  const reached: ParsedL3Card[] = [];
  // A few at a time: each unmerged branch takes some calls of Git.
  for (let i = 0; i < cards.length; i += REACH_BATCH) {
    const batch = cards.slice(i, i + REACH_BATCH);
    const answers = await Promise.all(
      batch.map((card) => isReached(card.source_commits?.[0])),
    );
    reached.push(...batch.filter((_, index) => answers[index]));
  }
  return reached;
}

/** Decisions belong to files, so the graph of the snapshot is not needed to find their place. */
export function importNewDecisions(
  store: IGraphStore,
  cards: readonly ParsedL3Card[],
  headSha: string,
): void {
  for (const card of cards) importCard(store, card, new Map());
  startJudging(store, cards, headSha);
}

/** The first pass over the decisions only notes where it starts. These need one that compares. */
function startJudging(
  store: IGraphStore,
  cards: readonly ParsedL3Card[],
  headSha: string | undefined,
): void {
  const key = DECISIONS_JUDGED_UP_TO;
  if (!headSha || cards.length === 0) return;
  if (!store.meta.get(key)) store.meta.set(key, headSha);
}

/**
 * L3DIST-007: reads `knowledge/_l3/` off `knowledgeSha` and upserts newly-discovered cards into
 * local `l3_nodes` — the git -> local.db half of the union (a developer's own decisions are
 * already durable in `local.db`; this recovers a *teammate's* decisions, or this developer's own
 * decisions on a fresh clone that never ran `analyze` locally). Shared verbatim by
 * `HydrationService.hydrate()` and `sync-knowledge` (phase2-l3-distribution.md §3 wiring) so the
 * two never duplicate this logic.
 *
 * No lock is taken here (L3DIST-008): `knowledgeSha` is an already-resolved, immutable commit, so
 * every git read below is race-free by construction. Only `store.l3.importCard`'s local.db write
 * needs the store's own write-lock semantics — held by the caller (mirrors
 * `HydrationService.hydrate()`'s existing `store.withWriteLock` scope around `bulkLoadGraph`).
 */
export async function importL3CardsFromKnowledgeBranch(
  git: IGitProvider,
  cwd: string,
  knowledgeSha: string,
  store: IGraphStore,
  logger: ILogger = createNoopLogger(),
): Promise<L3ImportResult> {
  const l3DirPath = path.posix.join(
    GitConstants.KNOWLEDGE_DIR_NAME,
    GitConstants.L3_DIR_NAME,
  );
  const cardPaths = await git.listFilesAtRef(cwd, knowledgeSha, l3DirPath);
  if (cardPaths.length === 0) {
    return { cardsFound: 0, imported: 0 };
  }

  const [nodesJsonl, edgesJsonl] = await Promise.all([
    git.readFileAtRef(
      cwd,
      knowledgeSha,
      path.posix.join(
        GitConstants.GRAPH_DIR_NAME,
        GitConstants.NODES_JSONL_NAME,
      ),
    ),
    git.readFileAtRef(
      cwd,
      knowledgeSha,
      path.posix.join(
        GitConstants.GRAPH_DIR_NAME,
        GitConstants.EDGES_JSONL_NAME,
      ),
    ),
  ]);
  const nodes = parseNodesJsonl(nodesJsonl);
  const edges = parseEdgesJsonl(edgesJsonl);

  const nodeKeyByL2Path = new Map<string, string>();
  for (const [nodeKey, l2Path] of computeL2GitPathsByNodeKey(nodes, edges)) {
    nodeKeyByL2Path.set(l2Path, nodeKey);
  }

  const texts = await readCards(git, cwd, knowledgeSha, cardPaths);
  const cards = [...texts.values()].flatMap((raw) => parseL3Card(raw) ?? []);
  const reached = await reachedOnly(cards, await createDecisionReach(git, cwd));
  const imported = reached.filter((card) =>
    importCard(store, card, nodeKeyByL2Path),
  ).length;
  startJudging(store, reached, await git.getHeadSha(cwd));

  logger.info(GitMessages.IMPORTED_L3_CARDS, {
    cardsFound: cardPaths.length,
    imported,
  });
  return { cardsFound: cardPaths.length, imported };
}

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  docuviaFactory,
  SNAPSHOT_CALL_SITES_AVAILABILITY_META_KEY_PREFIX,
  SNAPSHOT_CALL_RESOLUTIONS_AVAILABILITY_META_KEY_PREFIX,
  CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX,
  CallsProjectionCallerPolicies,
  isCallsProjectionCallerPolicy,
  SNAPSHOT_CALLS_PROJECTION_CALLER_POLICY_VERSION,
  TOKENS,
  SnapshotCallSiteAvailabilityStates,
  SnapshotCallResolutionAvailabilityStates,
  type IGitProvider,
  type IGraphStore,
  type L3NodeRow,
  type IHydrationService,
  type IKnowledgeGitService,
  type CallsProjectionCallerPolicy,
} from "@workspace/contracts";
import { GitConstants } from "@workspace/contracts";
import {
  DYNAMIC_DEPENDENCY_EVIDENCE_META_KEY_PREFIX,
  KNOWLEDGE_SNAPSHOT_FORMAT_VERSION,
  SNAPSHOT_CALL_SITES_VERSION,
  SNAPSHOT_CALL_RESOLUTIONS_VERSION,
  SNAPSHOT_DYNAMIC_EVIDENCE_VERSION,
} from "@workspace/contracts";
import { SNAPSHOT_TEMP_DIR_PREFIX } from "./snapshot-messages.js";
import type { SnapshotResult } from "./snapshot-result.js";

function getCallSitesForSnapshot(
  store: IGraphStore,
  project: ReturnType<IGraphStore["projects"]["getFirst"]>,
) {
  if (!project || !store.callSites.getAllForProject) return undefined;

  const availability = store.meta.get(
    `${SNAPSHOT_CALL_SITES_AVAILABILITY_META_KEY_PREFIX}${project.id}`,
  );
  if (
    availability !== undefined &&
    availability !== SnapshotCallSiteAvailabilityStates.AVAILABLE
  ) {
    return undefined;
  }

  return () => store.callSites.getAllForProject!(project.id);
}

function getCallResolutionsForSnapshot(
  store: IGraphStore,
  project: ReturnType<IGraphStore["projects"]["getFirst"]>,
  callSitesAvailable: boolean,
) {
  if (
    !project ||
    !callSitesAvailable ||
    !store.callSiteResolutions?.getAllForProject
  ) {
    return undefined;
  }
  const availability = store.meta.get(
    `${SNAPSHOT_CALL_RESOLUTIONS_AVAILABILITY_META_KEY_PREFIX}${project.id}`,
  );
  if (
    availability !== undefined &&
    availability !== SnapshotCallResolutionAvailabilityStates.AVAILABLE
  ) {
    return undefined;
  }
  return () => store.callSiteResolutions!.getAllForProject!(project.id);
}

function getCallsProjectionCallerPolicy(
  store: IGraphStore,
  project: ReturnType<IGraphStore["projects"]["getFirst"]>,
): CallsProjectionCallerPolicy {
  const storedPolicy = project
    ? store.meta.get(
        `${CALLS_PROJECTION_CALLER_POLICY_META_KEY_PREFIX}${project.id}`,
      )
    : undefined;
  return isCallsProjectionCallerPolicy(storedPolicy)
    ? storedPolicy
    : CallsProjectionCallerPolicies.SCOPE_RESOLVER_V1;
}

function createSnapshotCapabilities(input: {
  project: ReturnType<IGraphStore["projects"]["getFirst"]>;
  dynamicEvidence: string | undefined;
  callSitesAvailable: boolean;
  callResolutionsAvailable: boolean;
  callerPolicy: CallsProjectionCallerPolicy;
}) {
  const {
    project,
    dynamicEvidence,
    callSitesAvailable,
    callResolutionsAvailable,
    callerPolicy,
  } = input;
  return {
    ...(dynamicEvidence !== undefined
      ? {
          dynamicDependencyEvidence: {
            version: SNAPSHOT_DYNAMIC_EVIDENCE_VERSION,
            payload: dynamicEvidence,
          },
        }
      : {}),
    ...(callSitesAvailable
      ? { callSites: { version: SNAPSHOT_CALL_SITES_VERSION } }
      : {}),
    ...(callResolutionsAvailable
      ? { callResolutions: { version: SNAPSHOT_CALL_RESOLUTIONS_VERSION } }
      : {}),
    ...(project
      ? {
          callsProjectionCallerPolicy: {
            version: SNAPSHOT_CALLS_PROJECTION_CALLER_POLICY_VERSION,
            policy: callerPolicy,
          },
        }
      : {}),
  };
}

/**
 * For a graph built from nothing: takes over the decisions of the knowledge branch, which parsing
 * cannot find. Call it before packing, or the new snapshot replaces the branch without them (#694).
 */
export async function takeOverDecisions(
  workspaceRoot: string,
  store: IGraphStore,
  git: Pick<IGitProvider, "getBranchTipSha">,
  hydrationService: Pick<IHydrationService, "importL3Cards">,
): Promise<void> {
  const tip = await git.getBranchTipSha(
    workspaceRoot,
    GitConstants.KNOWLEDGE_ROOT,
  );
  if (tip) await hydrationService.importL3Cards(workspaceRoot, tip, store);
}

/** Outdated ones too: the card says so, and in another clone or version the code can still be there. */
function allDecisions(store: IGraphStore): L3NodeRow[] {
  const live = store.l3.getAllExportable();
  const hashes = new Set(live.map((row) => row.content_hash));
  const obsolete = store.l3.getAllObsolete?.() ?? [];
  return [...live, ...obsolete.filter((row) => !hashes.has(row.content_hash))];
}

async function renderGraph(store: IGraphStore, tempDir: string) {
  const snapshotRenderer = docuviaFactory.resolve(TOKENS.SnapshotRenderer);
  const sourceSha = store.meta.get(
    GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
  );
  const project = store.projects.getFirst();
  const fileMetadata = store.files.getAllSnapshotMetadata();
  // A missing marker is a locally ingested database. Preserve an explicit unavailable marker
  // so re-snapshotting cannot turn an incomplete hydrated set into a complete empty set.
  const callSites = getCallSitesForSnapshot(store, project);
  const callResolutions = getCallResolutionsForSnapshot(
    store,
    project,
    callSites !== undefined,
  );
  const dynamicEvidence = project
    ? store.meta.get(
        `${DYNAMIC_DEPENDENCY_EVIDENCE_META_KEY_PREFIX}${project.id}`,
      )
    : undefined;
  const capabilities = createSnapshotCapabilities({
    project,
    dynamicEvidence,
    callSitesAvailable: callSites !== undefined,
    callResolutionsAvailable: callResolutions !== undefined,
    callerPolicy: getCallsProjectionCallerPolicy(store, project),
  });

  const renderResult = await snapshotRenderer.render({
    outDir: tempDir,
    // Read when they are written, so that they are never all in memory at once (#624).
    get l2Rows() {
      return store.graph.getAllNodes();
    },
    get linkRows() {
      return store.graph.getAllLinks();
    },
    get callSites() {
      return callSites?.();
    },
    get callResolutions() {
      return callResolutions?.();
    },
    l3Rows: allDecisions(store),
    metadata: {
      project: project
        ? { name: project.name, repoUrl: project.repo_url }
        : undefined,
      files: fileMetadata,
      lastIngestedSourceSha: sourceSha,
      snapshotVersion: KNOWLEDGE_SNAPSHOT_FORMAT_VERSION,
      ...(Object.keys(capabilities).length > 0 ? { capabilities } : {}),
    },
  });
  return { renderResult, sourceSha };
}

/**
 * The shared "render the current graph -> temp dir -> pack onto the knowledge branch" core, used
 * both by the standalone `snapshot` command (`SnapshotWorkflow`, which additionally does
 * staleness-skip checking, its own store open/close, and Tier B batch finalization) and by callers
 * that already hold an open store and want the knowledge branch to carry real content immediately
 * -- `init` and `analyze` auto mode's full-ingestion branch, both of which would otherwise leave
 * the branch's initial commit empty until the next manual `docuvia snapshot` or `git push`
 * (`KnowledgeGitService.ensureKnowledgeBranch`'s doc comment). Never skips and never opens its own
 * store -- the caller decides whether packing is warranted and owns the store's lifecycle.
 *
 * L3 decision cards are rendered by `ISnapshotRenderer` itself (the rows are passed straight
 * through as `l3Rows`) -- this layer never touches card rendering details (issue #206).
 */
export async function packCurrentGraphOntoKnowledgeBranch(
  workspaceRoot: string,
  store: IGraphStore,
  knowledgeGit: IKnowledgeGitService,
): Promise<SnapshotResult> {
  const tempDir = await fs.mkdtemp(
    path.join(os.tmpdir(), SNAPSHOT_TEMP_DIR_PREFIX),
  );
  try {
    const { renderResult, sourceSha } = await store.withReadLock(() =>
      renderGraph(store, tempDir),
    );

    await store.withWriteLock(() => {
      store.meta.set(GitConstants.META_KEY_KNOWLEDGE_PACK_PENDING, "true");
    });

    const packed = await knowledgeGit.packSnapshotToKnowledgeBranch(
      workspaceRoot,
      tempDir,
      undefined,
      sourceSha,
    );

    await store.withWriteLock(() => {
      store.meta.set(GitConstants.META_KEY_KNOWLEDGE_PACK_PENDING, "");
    });

    if (packed === "decisions-only") {
      return {
        nodesWritten: 0,
        edgesWritten: 0,
        markdownFilesWritten: 0,
        decisionsOnly: true,
      };
    }
    return renderResult;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

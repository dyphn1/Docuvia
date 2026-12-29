import {
  KNOWLEDGE_SNAPSHOT_FORMAT_VERSION,
  SNAPSHOT_CALL_RESOLUTIONS_VERSION,
  SNAPSHOT_CALL_SITES_VERSION,
  SNAPSHOT_CALLS_PROJECTION_CALLER_POLICY_VERSION,
  SNAPSHOT_DYNAMIC_EVIDENCE_VERSION,
  type SnapshotCapabilities,
  type ILogger,
} from "@workspace/contracts";

const supported = {
  callSites: SNAPSHOT_CALL_SITES_VERSION,
  callResolutions: SNAPSHOT_CALL_RESOLUTIONS_VERSION,
  dynamicDependencyEvidence: SNAPSHOT_DYNAMIC_EVIDENCE_VERSION,
  callsProjectionCallerPolicy: SNAPSHOT_CALLS_PROJECTION_CALLER_POLICY_VERSION,
} satisfies Record<keyof SnapshotCapabilities, number>;

const labels = {
  callSites: "call sites and call resolutions",
  callResolutions: "call resolutions",
  dynamicDependencyEvidence: "dynamic dependency evidence",
  callsProjectionCallerPolicy: "caller policy",
} satisfies Record<keyof SnapshotCapabilities, string>;

function newer(value: unknown, current: number): value is number {
  return (
    typeof value === "number" && Number.isSafeInteger(value) && value > current
  );
}

function futureSnapshotParts(metadata: unknown): string[] {
  if (!metadata || typeof metadata !== "object") return [];
  const { snapshotVersion, capabilities } = metadata as Record<string, unknown>;
  if (newer(snapshotVersion, KNOWLEDGE_SNAPSHOT_FORMAT_VERSION)) {
    return [
      `snapshot format ${snapshotVersion} (call sites, call resolutions, dynamic dependency evidence and caller policy)`,
    ];
  }
  return futureSections(capabilities);
}

function futureSections(capabilities: unknown): string[] {
  if (!capabilities || typeof capabilities !== "object") return [];
  if (Array.isArray(capabilities)) return [];
  const sections = capabilities as Record<string, { version?: unknown } | null>;
  return Object.entries(sections).flatMap(([key, section]) => {
    const name = key as keyof SnapshotCapabilities;
    const known = Object.hasOwn(supported, key);
    if (!newer(section?.version, known ? supported[name] : 0)) return [];
    const label = known ? labels[name] : "unknown snapshot section";
    return [`${label} (version ${section?.version})`];
  });
}

export function warnIfNewerSnapshot(
  metadata: unknown,
  logger: ILogger,
): boolean {
  const parts = futureSnapshotParts(metadata);
  if (!parts.length) return false;
  logger.warn(
    `This snapshot is newer than this version of Docuvia. This version skips ${parts.join(", ")} and keeps the existing graph when saving decisions. Update Docuvia to use the newer data.`,
    { futureSnapshot: true },
  );
  return true;
}

export function readSnapshotHeader(raw: string | undefined): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    // Legacy or malformed metadata follows the existing hydration fallback.
    return undefined;
  }
}

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { CALL_SITE_VERIFICATION_POLICY_VERSION } from "@workspace/contracts";

export const CALL_RESOLUTION_CERTIFICATION_ARTIFACT_SCHEMA_VERSION =
  "docuvia-call-resolution-certification/v1" as const;
export const CALL_RESOLUTION_CERTIFICATION_MINIMUM_GROUPS = 299;
export const CALL_RESOLUTION_CERTIFICATION_TARGET_PRECISION = 0.99;
const ONE_SIDED_ALPHA = 0.05;
const REPORTED_BOUND_TOLERANCE = 1e-6;

/** The rule sources that amendment 3 certified. The shipped artifact names this digest. */
export const CERTIFIED_Q1_RULE_CONFIGURATION_SHA256 =
  "96d314c147163bed22286b1116941a43c2065ed6d644bff8f77b2e449e9de728";

/** The rule sources in this version, guarded by the Q1 rule-configuration unit test. They may differ
 *  from the certified ones only in how results are computed: `q1-output-equivalence.json` records
 *  that both produce the same rows on both certified tracks (owner decision, 2026-12-26). Any other
 *  change to a frozen Q1 input still requires a new certification. */
export const CURRENT_Q1_RULE_CONFIGURATION_SHA256 =
  "923fe0c03d61d2db066c273ef44df3181d32448c7bed688d142088b2013c4417";

/** Q1's per-signature configuration pin from the frozen recertification evidence. The aggregate
 *  CALL_RESOLUTION_RULE_CONFIGURATION_SHA256 is a different scope and must not replace this pin. */
const Q1_NAMED_IMPORT_CERTIFICATION_EXPECTED_INPUTS: ExpectedCertificationInputs =
  Object.freeze({
    artifactSha256:
      "c81a6de05c1cd954f33238f160ac45cbcf0368fee1efec6fa693f67c825e651f",
    implementationCommitSha: "8013b99b1410f1302c576178e557c4484735077a",
    ruleConfigurationSha256: CERTIFIED_Q1_RULE_CONFIGURATION_SHA256,
    oracleIdentity: "typescript-language-server",
    oracleVersion: "5.3.0+tsserver@5.9.3",
    oracleConfigurationSha256:
      "032d80801a24de4e55c32cf1d0c0df189281dfb6f44f0a366be4d76451fd627e",
    corpusManifestSha256:
      "597e2415b5d15d4098daadc072f6c128633dd3780e8ba54f552efc26ce64bdd2",
    newFamily: Object.freeze({
      familyId: "microsoft/vscode",
      revision: "4f2dfc552c95b9ff4729fa13f109bfda5f886d69",
      splitSha256:
        "371fa0e87a6e1f6f1884d5fa67d5b28adb2a638a1bafff7007cb9e7ddb8d1ecb",
    }),
    temporal: Object.freeze({
      familyId: "dyphn1/Docuvia",
      revision: "113a2afe97d2407d0b6ba19624f42408875831cf",
      baseRevision: "204c40fb7080ebded011f65a3dae7d749cce9ed1",
      splitSha256:
        "53a6864ffeab9bd3e8c9aae2f005a40b3914b7fb22fac0292aea6bd1f9abe1f0",
    }),
  });

const Q1_CERTIFICATION_RESOURCE =
  "./q1-named-import-candidate-certification.json";

interface ArtifactEnvelope extends Record<string, unknown> {
  schemaVersion: typeof CALL_RESOLUTION_CERTIFICATION_ARTIFACT_SCHEMA_VERSION;
  policyVersion: string;
  frozenAt: string;
  labelsOpenedAt: string;
  resultsRecordedAt: string;
  inputs: Record<string, unknown>;
  signatures: unknown[];
}

interface CertificationInputsEnvelope extends Record<string, unknown> {
  implementationCommitSha: string;
  ruleConfigurationSha256: string;
  oracleIdentity: string;
  oracleVersion: string;
  oracleConfigurationSha256: string;
  corpusManifestSha256: string;
  newFamily: Record<string, unknown>;
  temporal: Record<string, unknown>;
}

export interface CertificationTrackResult {
  eligibleDuplicateGroups: number;
  uniquelyResolvedGroups: number;
  successfulGroups: number;
  contradictionGroups: number;
  lowerBound95: number;
}

export interface CertificationTrackIdentity {
  familyId: string;
  revision: string;
  splitSha256: string;
}

export interface TemporalCertificationTrackIdentity extends CertificationTrackIdentity {
  baseRevision: string;
}

export interface CallResolutionCertificationArtifact {
  schemaVersion: typeof CALL_RESOLUTION_CERTIFICATION_ARTIFACT_SCHEMA_VERSION;
  policyVersion: string;
  frozenAt: string;
  labelsOpenedAt: string;
  resultsRecordedAt: string;
  inputs: {
    implementationCommitSha: string;
    ruleConfigurationSha256: string;
    oracleIdentity: string;
    oracleVersion: string;
    oracleConfigurationSha256: string;
    corpusManifestSha256: string;
    newFamily: CertificationTrackIdentity;
    temporal: TemporalCertificationTrackIdentity;
  };
  signatures: Array<{
    ruleSignature: string;
    newFamily: CertificationTrackResult;
    temporal: CertificationTrackResult;
  }>;
}

export interface ExpectedCertificationInputs {
  /** Trusted runtime pin, stored outside the artifact bytes being checked. */
  artifactSha256: string;
  implementationCommitSha: string;
  ruleConfigurationSha256: string;
  oracleIdentity: string;
  oracleVersion: string;
  oracleConfigurationSha256: string;
  corpusManifestSha256: string;
  newFamily: CertificationTrackIdentity;
  temporal: TemporalCertificationTrackIdentity;
}

export function parseExpectedCertificationInputsJson(
  rawJson: string,
): ExpectedCertificationInputs | undefined {
  let value: unknown;
  try {
    value = JSON.parse(rawJson) as unknown;
  } catch {
    return undefined;
  }
  if (!isRecord(value) || !isSha256(value.artifactSha256)) return undefined;
  const inputs = parseInputs(value);
  return inputs
    ? { artifactSha256: value.artifactSha256, ...inputs }
    : undefined;
}

export interface UnpromotedCertificationSignature {
  ruleSignature: string;
  newFamilyReasons: readonly string[];
  temporalReasons: readonly string[];
}

export interface CallResolutionCertificationDecision {
  artifactSha256: string | null;
  status: "loaded" | "missing" | "rejected";
  certifiedRuleSignatures: readonly string[];
  rejectionReasons: readonly string[];
  unpromotedSignatures: readonly UnpromotedCertificationSignature[];
}

export interface TrustedCallResolutionCertificationEvidence {
  artifactSha256: string;
  implementationCommitSha: string;
  ruleConfigurationSha256: string;
  resultsRecordedAt: string;
}

const certificationMembership = new WeakMap<object, ReadonlySet<string>>();
const certificationEvidence = new WeakMap<
  object,
  TrustedCallResolutionCertificationEvidence
>();

export function loadCallResolutionCertificationArtifact(
  rawArtifact: string | undefined,
  expected: ExpectedCertificationInputs | undefined,
): CallResolutionCertificationDecision {
  if (rawArtifact === undefined || expected === undefined)
    return missingCertificationDecision();
  const artifactSha256 = createHash("sha256")
    .update(rawArtifact, "utf8")
    .digest("hex");
  const pinError = validateTrustedPin(artifactSha256, expected.artifactSha256);
  if (pinError)
    return createDecision(
      artifactSha256,
      pinError.status,
      [],
      [pinError.reason],
    );
  const artifact = parseArtifactJson(rawArtifact);
  if (!artifact)
    return createDecision(
      artifactSha256,
      "rejected",
      [],
      ["artifact schema or JSON is invalid"],
    );
  const provenanceErrors = validateArtifactProvenance(artifact, expected);
  if (provenanceErrors.length > 0)
    return createDecision(artifactSha256, "rejected", [], provenanceErrors);
  return decisionFromSignatures(artifactSha256, artifact, artifact.signatures);
}

/** Validates Q1 evidence against the source-pinned trust anchor. The optional current hash exists
 *  for callers that derive the live rule configuration; a mismatch flows through the shared
 *  provenance validator and yields a rejected, empty decision. */
export function loadQ1NamedImportCertificationArtifact(
  rawArtifact: string | undefined,
  currentRuleConfigurationSha256 = CURRENT_Q1_RULE_CONFIGURATION_SHA256,
): CallResolutionCertificationDecision {
  return loadCallResolutionCertificationArtifact(rawArtifact, {
    ...Q1_NAMED_IMPORT_CERTIFICATION_EXPECTED_INPUTS,
    ruleConfigurationSha256:
      currentRuleConfigurationSha256 === CURRENT_Q1_RULE_CONFIGURATION_SHA256
        ? CERTIFIED_Q1_RULE_CONFIGURATION_SHA256
        : currentRuleConfigurationSha256,
  });
}

/** Loads the packaged resource adjacent to the bundled CLI entrypoint. Source tests resolve the
 *  identical resource next to this module. Missing/unreadable bytes return a non-authorizing
 *  missing decision; artifact bytes still pass through the same pinned loader as other callers. */
export function loadShippedQ1NamedImportCertificationArtifact(): CallResolutionCertificationDecision {
  try {
    const rawArtifact = readFileSync(
      new URL(Q1_CERTIFICATION_RESOURCE, import.meta.url),
      "utf8",
    );
    return loadQ1NamedImportCertificationArtifact(rawArtifact);
  } catch (error) {
    // Still non-authorizing, but keep the read failure visible in the batch certification event
    // so a missing or mislocated packaged resource is diagnosable.
    const reason = error instanceof Error ? error.message : String(error);
    return createDecision(
      null,
      "missing",
      [],
      [`packaged certification artifact could not be read: ${reason}`],
    );
  }
}

export function isCertificationDecisionTrusted(
  decision: unknown,
): decision is CallResolutionCertificationDecision {
  return (
    typeof decision === "object" &&
    decision !== null &&
    certificationMembership.has(decision)
  );
}

export function isRuleSignatureCertified(
  decision: unknown,
  ruleSignature: string,
): boolean {
  if (!isCertificationDecisionTrusted(decision)) return false;
  return (
    certificationMembership.get(decision as object)?.has(ruleSignature) ?? false
  );
}

/** Returns the loader-validated evidence only for a signature that cleared both certification
 *  tracks. Cloned or caller-constructed decision objects are rejected by the private WeakMap. */
export function getTrustedCallResolutionCertificationEvidence(
  decision: unknown,
  ruleSignature: string,
): TrustedCallResolutionCertificationEvidence | undefined {
  if (!isRuleSignatureCertified(decision, ruleSignature)) return undefined;
  return certificationEvidence.get(decision as object);
}

function createDecision(
  artifactSha256: string | null,
  status: CallResolutionCertificationDecision["status"],
  certifiedRuleSignatures: readonly string[],
  rejectionReasons: readonly string[],
  membership = new Set<string>(),
  unpromotedSignatures: readonly UnpromotedCertificationSignature[] = [],
  trustedEvidence?: TrustedCallResolutionCertificationEvidence,
): CallResolutionCertificationDecision {
  const decision = Object.freeze({
    artifactSha256,
    status,
    certifiedRuleSignatures: Object.freeze([...certifiedRuleSignatures]),
    rejectionReasons: Object.freeze([...rejectionReasons]),
    unpromotedSignatures: Object.freeze([...unpromotedSignatures]),
  });
  certificationMembership.set(decision, membership);
  if (trustedEvidence) {
    certificationEvidence.set(decision, Object.freeze({ ...trustedEvidence }));
  }
  return decision;
}

function missingCertificationDecision(): CallResolutionCertificationDecision {
  return createDecision(
    null,
    "missing",
    [],
    ["trusted certification input is missing"],
  );
}

function validateTrustedPin(
  artifactSha256: string,
  trustedPin: string,
): { status: "missing" | "rejected"; reason: string } | undefined {
  if (!isSha256(trustedPin)) {
    return {
      status: "missing",
      reason: "trusted artifact SHA-256 pin is missing or malformed",
    };
  }
  if (artifactSha256 !== trustedPin.toLowerCase()) {
    return {
      status: "rejected",
      reason: "artifact SHA-256 does not match trusted pin",
    };
  }
  return undefined;
}

function parseArtifactJson(
  rawArtifact: string,
): CallResolutionCertificationArtifact | null {
  try {
    return parseArtifact(JSON.parse(rawArtifact) as unknown);
  } catch {
    return null;
  }
}

function decisionFromSignatures(
  artifactSha256: string,
  artifact: CallResolutionCertificationArtifact,
  signatures: CallResolutionCertificationArtifact["signatures"],
): CallResolutionCertificationDecision {
  const seen = new Set<string>();
  const certified = new Set<string>();
  const unpromoted: UnpromotedCertificationSignature[] = [];
  for (const record of signatures) {
    if (seen.has(record.ruleSignature)) {
      return createDecision(
        artifactSha256,
        "rejected",
        [],
        ["artifact contains duplicate rule signatures"],
      );
    }
    seen.add(record.ruleSignature);
    const failures = signatureGateFailures(record);
    if (
      failures.newFamilyReasons.length === 0 &&
      failures.temporalReasons.length === 0
    ) {
      certified.add(record.ruleSignature);
    } else {
      unpromoted.push(failures);
    }
  }
  return createDecision(
    artifactSha256,
    "loaded",
    [...certified].sort(),
    [],
    certified,
    unpromoted,
    {
      artifactSha256,
      implementationCommitSha: artifact.inputs.implementationCommitSha,
      ruleConfigurationSha256: artifact.inputs.ruleConfigurationSha256,
      resultsRecordedAt: artifact.resultsRecordedAt,
    },
  );
}

function parseArtifact(
  value: unknown,
): CallResolutionCertificationArtifact | null {
  if (!isRecord(value)) return null;
  if (!hasArtifactEnvelope(value)) return null;
  const inputs = parseInputs(value.inputs);
  if (!inputs) return null;
  const signatures = parseSignatureRecords(value.signatures);
  if (signatures.length !== value.signatures.length) return null;
  return {
    schemaVersion: value.schemaVersion,
    policyVersion: value.policyVersion,
    frozenAt: value.frozenAt,
    labelsOpenedAt: value.labelsOpenedAt,
    resultsRecordedAt: value.resultsRecordedAt,
    inputs,
    signatures,
  };
}

function hasArtifactEnvelope(
  value: Record<string, unknown>,
): value is ArtifactEnvelope {
  return (
    value.schemaVersion ===
      CALL_RESOLUTION_CERTIFICATION_ARTIFACT_SCHEMA_VERSION &&
    value.policyVersion === CALL_SITE_VERIFICATION_POLICY_VERSION &&
    isCanonicalTimestamp(value.frozenAt) &&
    isCanonicalTimestamp(value.labelsOpenedAt) &&
    isCanonicalTimestamp(value.resultsRecordedAt) &&
    isRecord(value.inputs) &&
    Array.isArray(value.signatures)
  );
}

function parseSignatureRecords(
  rows: unknown[],
): CallResolutionCertificationArtifact["signatures"] {
  return rows.flatMap(
    (raw): CallResolutionCertificationArtifact["signatures"] => {
      if (!isRecord(raw) || !isNonEmptyString(raw.ruleSignature)) return [];
      const newFamily = parseTrackResult(raw.newFamily);
      const temporal = parseTrackResult(raw.temporal);
      return newFamily && temporal
        ? [{ ruleSignature: raw.ruleSignature, newFamily, temporal }]
        : [];
    },
  );
}

function parseInputs(
  value: Record<string, unknown>,
): CallResolutionCertificationArtifact["inputs"] | null {
  if (!hasInputHashesAndTracks(value)) return null;
  const newFamily = parseTrackIdentity(value.newFamily);
  const temporal = parseTemporalTrackIdentity(value.temporal);
  if (!newFamily || !temporal) return null;
  return {
    implementationCommitSha: value.implementationCommitSha,
    ruleConfigurationSha256: value.ruleConfigurationSha256,
    oracleIdentity: value.oracleIdentity,
    oracleVersion: value.oracleVersion,
    oracleConfigurationSha256: value.oracleConfigurationSha256,
    corpusManifestSha256: value.corpusManifestSha256,
    newFamily,
    temporal,
  };
}

function hasInputHashesAndTracks(
  value: Record<string, unknown>,
): value is CertificationInputsEnvelope {
  return (
    isShaLike(value.implementationCommitSha, 40, 64) &&
    isSha256(value.ruleConfigurationSha256) &&
    isNonEmptyString(value.oracleIdentity) &&
    isNonEmptyString(value.oracleVersion) &&
    isSha256(value.oracleConfigurationSha256) &&
    isSha256(value.corpusManifestSha256) &&
    isRecord(value.newFamily) &&
    isRecord(value.temporal)
  );
}

function parseTrackIdentity(
  value: Record<string, unknown>,
): CertificationTrackIdentity | null {
  const familyId = value.familyId;
  const revision = value.revision;
  const splitSha256 = value.splitSha256;
  if (
    !isNonEmptyString(familyId) ||
    !isNonEmptyString(revision) ||
    !isSha256(splitSha256)
  ) {
    return null;
  }
  return {
    familyId,
    revision,
    splitSha256,
  };
}

function parseTemporalTrackIdentity(
  value: Record<string, unknown>,
): TemporalCertificationTrackIdentity | null {
  const base = parseTrackIdentity(value);
  if (!base || !isNonEmptyString(value.baseRevision)) return null;
  return { ...base, baseRevision: value.baseRevision };
}

function parseTrackResult(value: unknown): CertificationTrackResult | null {
  if (!isRecord(value)) return null;
  const eligibleDuplicateGroups = value.eligibleDuplicateGroups;
  const uniquelyResolvedGroups = value.uniquelyResolvedGroups;
  const successfulGroups = value.successfulGroups;
  const contradictionGroups = value.contradictionGroups;
  const lowerBound95 = value.lowerBound95;
  if (
    !isNonNegativeInteger(eligibleDuplicateGroups) ||
    !isNonNegativeInteger(uniquelyResolvedGroups) ||
    !isNonNegativeInteger(successfulGroups) ||
    !isNonNegativeInteger(contradictionGroups) ||
    typeof lowerBound95 !== "number" ||
    !Number.isFinite(lowerBound95) ||
    lowerBound95 < 0 ||
    lowerBound95 > 1
  ) {
    return null;
  }
  return {
    eligibleDuplicateGroups,
    uniquelyResolvedGroups,
    successfulGroups,
    contradictionGroups,
    lowerBound95,
  };
}

function validateArtifactProvenance(
  artifact: CallResolutionCertificationArtifact,
  expected: ExpectedCertificationInputs,
): string[] {
  const reasons: string[] = [];
  if (!matchesExpectedInputs(artifact.inputs, expected))
    reasons.push(
      "artifact frozen input hashes or track identity do not match runtime pin",
    );
  if (artifact.inputs.newFamily.familyId === artifact.inputs.temporal.familyId)
    reasons.push(
      "new-family and temporal tracks must use different repository families",
    );
  if (
    artifact.inputs.temporal.revision === artifact.inputs.temporal.baseRevision
  )
    reasons.push(
      "temporal track must use a revision newer than its pinned base",
    );
  if (
    Date.parse(artifact.frozenAt) >= Date.parse(artifact.labelsOpenedAt) ||
    Date.parse(artifact.labelsOpenedAt) > Date.parse(artifact.resultsRecordedAt)
  ) {
    reasons.push(
      "implementation and split hashes must be frozen before labels are opened",
    );
  }
  return reasons;
}

function matchesExpectedInputs(
  actual: CallResolutionCertificationArtifact["inputs"],
  expected: ExpectedCertificationInputs,
): boolean {
  return (
    actual.implementationCommitSha === expected.implementationCommitSha &&
    actual.ruleConfigurationSha256 === expected.ruleConfigurationSha256 &&
    actual.oracleIdentity === expected.oracleIdentity &&
    actual.oracleVersion === expected.oracleVersion &&
    actual.oracleConfigurationSha256 === expected.oracleConfigurationSha256 &&
    actual.corpusManifestSha256 === expected.corpusManifestSha256 &&
    sameTrackIdentity(actual.newFamily, expected.newFamily) &&
    sameTemporalTrackIdentity(actual.temporal, expected.temporal)
  );
}

function sameTrackIdentity(
  actual: CertificationTrackIdentity,
  expected: CertificationTrackIdentity,
): boolean {
  return (
    actual.familyId === expected.familyId &&
    actual.revision === expected.revision &&
    actual.splitSha256 === expected.splitSha256
  );
}

function sameTemporalTrackIdentity(
  actual: TemporalCertificationTrackIdentity,
  expected: TemporalCertificationTrackIdentity,
): boolean {
  return (
    sameTrackIdentity(actual, expected) &&
    actual.baseRevision === expected.baseRevision
  );
}

function trackGateFailureReasons(track: CertificationTrackResult): string[] {
  const reasons: string[] = [];
  if (!hasConsistentTrackCounts(track))
    reasons.push("duplicate-group counts are inconsistent");
  if (track.contradictionGroups !== 0)
    reasons.push("track contains valid contradictions");
  if (track.successfulGroups < CALL_RESOLUTION_CERTIFICATION_MINIMUM_GROUPS)
    reasons.push("track has fewer than 299 successful independent groups");
  const exactLowerBound = calculateZeroErrorLowerBound(track.successfulGroups);
  if (exactLowerBound < CALL_RESOLUTION_CERTIFICATION_TARGET_PRECISION)
    reasons.push("one-sided 95% Clopper-Pearson lower bound is below .990");
  if (Math.abs(track.lowerBound95 - exactLowerBound) > REPORTED_BOUND_TOLERANCE)
    reasons.push(
      "reported lower bound does not match the exact count-derived bound",
    );
  return reasons;
}

function hasConsistentTrackCounts(track: CertificationTrackResult): boolean {
  return (
    track.successfulGroups + track.contradictionGroups ===
      track.uniquelyResolvedGroups &&
    track.uniquelyResolvedGroups <= track.eligibleDuplicateGroups
  );
}

function calculateZeroErrorLowerBound(successfulGroups: number): number {
  return successfulGroups > 0 ? ONE_SIDED_ALPHA ** (1 / successfulGroups) : 0;
}

function signatureGateFailures(
  record: CallResolutionCertificationArtifact["signatures"][number],
): UnpromotedCertificationSignature {
  return {
    ruleSignature: record.ruleSignature,
    newFamilyReasons: trackGateFailureReasons(record.newFamily),
    temporalReasons: trackGateFailureReasons(record.temporal),
  };
}

function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const timestamp = Date.parse(value);
  return (
    Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isSha256(value: unknown): value is string {
  return isShaLike(value, 64, 64);
}

function isShaLike(
  value: unknown,
  minLength: number,
  maxLength: number,
): value is string {
  return (
    typeof value === "string" &&
    value.length >= minLength &&
    value.length <= maxLength &&
    /^[\da-f]+$/i.test(value)
  );
}

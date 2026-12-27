import crypto, { createHash } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CALL_RESOLUTION_CANDIDATE_GENERATOR_VERSION,
  DocuviaFactory,
  ErrorCodes,
  SUPPORTED_LANGUAGES,
  TOKENS,
  type CallResolutionCalibrationRecord,
  type CallResolutionConfiguredPathAliases,
} from "@workspace/contracts";
import { clopperPearsonLowerBound } from "./clopper-pearson.js";
import { AstWorkerPool } from "../ast/ast-worker-pool.js";
import type { AstParseResponse } from "../ast/ast-worker.js";
import { registerCoreProviders } from "../register.js";
import {
  candidateTargetKeyForDeclaration,
  candidateTargetKeyForExportedValue,
} from "./call-resolution-hypothesis-index.js";
import { CallResolutionHypothesisService } from "./call-resolution-hypothesis.service.js";

let pool: AstWorkerPool;

beforeAll(async () => {
  pool = new AstWorkerPool();
  await pool.initialize(1);
});

afterAll(async () => {
  await pool.terminate();
});

function parseData(response: AstParseResponse) {
  if (!response.success || !response.data)
    throw new Error(response.error ?? "AST worker returned no parse data");
  return response.data;
}

async function parseFile(filePath: string, code: string) {
  return parseData(
    await pool.parse({
      filePath,
      language: SUPPORTED_LANGUAGES.TYPESCRIPT,
      code,
    }),
  );
}

function indexWorkspace(
  service: CallResolutionHypothesisService,
  sourceFingerprint: string,
  sourceFiles: readonly {
    filePath: string;
    sourceContentHash?: string;
    imports?: Awaited<ReturnType<typeof parseFile>>["imports"];
    exports?: Awaited<ReturnType<typeof parseFile>>["exports"];
    reexports?: Awaited<ReturnType<typeof parseFile>>["reexports"];
    callSiteShapeFacts?: NonNullable<
      Awaited<ReturnType<typeof parseFile>>["callSiteShapeFacts"]
    > | null;
    declaredTypeFacts: NonNullable<
      Awaited<ReturnType<typeof parseFile>>["declaredTypeFacts"]
    > | null;
  }[],
  sourceIndexComplete = true,
  configuredPathAliases?: CallResolutionConfiguredPathAliases,
) {
  return service.indexWorkspace({
    sourceFingerprint,
    sourceIndexComplete,
    sourceFiles,
    ...(configuredPathAliases === undefined ? {} : { configuredPathAliases }),
  });
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object")
    return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
    .join(",")}}`;
}

function makeCalibrationRecord(
  result: CallResolutionHypothesisResultLike,
  overrides: Partial<
    Omit<CallResolutionCalibrationRecord, "calibrationRecordHash">
  > = {},
): CallResolutionCalibrationRecord {
  const independentGroupCount = 100;
  const correctGroupCount = 100;
  const payload = {
    schemaVersion: 1 as const,
    split: "calibration" as const,
    ruleSignature: result.ruleSignature,
    candidateGeneratorVersion: CALL_RESOLUTION_CANDIDATE_GENERATOR_VERSION,
    configurationHash: result.configurationHash,
    calibrationInputFingerprint: "1".repeat(64),
    thresholdScore: 0,
    independentGroupCount,
    correctGroupCount,
    confidenceLowerBound: clopperPearsonLowerBound(
      correctGroupCount,
      independentGroupCount,
    ),
    minimumIndependentGroups: 100,
    minimumConfidenceLowerBound: 0.9,
    targetFamilyMacroTop1: 0.9,
    familyMetrics: [
      { family: "seen-family", eligibleSiteCount: 100, top1Accuracy: 1 },
    ],
    ...overrides,
  };
  const calibrationRecordHash = createSha256(canonical(payload));
  return { ...payload, calibrationRecordHash };
}

function createSha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function hypothesizeCallFromSources(
  files: readonly { filePath: string; code: string }[],
  callerFilePath: string,
  calleeName: string,
  options: {
    readonly maxCandidates?: number;
    readonly sourceIndexComplete?: boolean;
    readonly configuredPathAliases?: CallResolutionConfiguredPathAliases;
    readonly includeReexports?: boolean;
    readonly omitUnknownProgramDeclarations?: boolean;
  } = {},
): Promise<CallResolutionHypothesisResultLike> {
  const parsedFiles = await Promise.all(
    files.map(async (file) => ({
      ...file,
      data: await parseFile(file.filePath, file.code),
    })),
  );
  const caller = parsedFiles.find(
    ({ filePath }) => filePath === callerFilePath,
  );
  const callSite = caller?.data.callSiteShapeFacts?.callSites.find(
    (call) => call.calleeName === calleeName,
  );
  if (!caller || !callSite)
    throw new Error(`worker omitted ${calleeName} call in ${callerFilePath}`);

  const service = new CallResolutionHypothesisService(
    options.maxCandidates === undefined
      ? {}
      : { maxCandidates: options.maxCandidates },
  );
  const workspaceIndex = indexWorkspace(
    service,
    "f".repeat(64),
    parsedFiles.map(({ filePath, code, data }) => ({
      filePath,
      sourceContentHash: createSha256(code),
      imports: data.imports,
      exports: data.exports,
      ...(options.includeReexports ? { reexports: data.reexports } : {}),
      callSiteShapeFacts: data.callSiteShapeFacts,
      declaredTypeFacts:
        data.declaredTypeFacts && options.omitUnknownProgramDeclarations
          ? {
              ...data.declaredTypeFacts,
              declarations: data.declaredTypeFacts.declarations.filter(
                ({ kind, owner }) =>
                  kind !== "unknown" || owner.kind !== "program",
              ),
            }
          : (data.declaredTypeFacts ?? null),
    })),
    options.sourceIndexComplete ?? true,
    options.configuredPathAliases,
  );
  return service.hypothesize({
    callerFilePath,
    callerSourceContentHash: createSha256(caller.code),
    callSite,
    workspaceIndex,
  });
}

async function hypothesizeAllNamedCallsFromSources(
  files: readonly { filePath: string; code: string }[],
  callerFilePath: string,
  calleeName: string,
  callerHashOverride?: string,
) {
  const parsedFiles = await Promise.all(
    files.map(async (file) => ({
      ...file,
      data: await parseFile(file.filePath, file.code),
    })),
  );
  const caller = parsedFiles.find(
    ({ filePath }) => filePath === callerFilePath,
  );
  const callSites = caller?.data.callSiteShapeFacts?.callSites.filter(
    (call) => call.calleeName === calleeName,
  );
  if (!caller || !callSites?.length)
    throw new Error(`worker omitted ${calleeName} call in ${callerFilePath}`);

  const service = new CallResolutionHypothesisService();
  const workspaceIndex = service.indexWorkspace({
    sourceFingerprint: "e".repeat(64),
    sourceIndexComplete: false,
    sourceFiles: parsedFiles.map(({ filePath, code, data }) => ({
      filePath,
      sourceContentHash: createSha256(code),
      imports: data.imports,
      exports: data.exports,
      reexports: data.reexports,
      callSiteShapeFacts: data.callSiteShapeFacts,
      declaredTypeFacts: data.declaredTypeFacts ?? null,
    })),
  });
  return callSites.map((callSite) => ({
    callSite,
    parsedFiles,
    result: service.hypothesize({
      callerFilePath,
      callerSourceContentHash: callerHashOverride ?? createSha256(caller.code),
      callSite,
      workspaceIndex,
    }),
  }));
}

function parsedDeclarationKey(
  parsedFiles: readonly {
    readonly filePath: string;
    readonly data: Awaited<ReturnType<typeof parseFile>>;
  }[],
  filePath: string,
  name: string,
): string {
  const declaration = parsedFiles
    .find((file) => file.filePath === filePath)
    ?.data.declaredTypeFacts?.declarations.find(
      ({ name: declarationName, owner }) =>
        declarationName === name && owner.kind === "program",
    );
  if (!declaration) throw new Error(`parser omitted ${filePath}#${name}`);
  const key = candidateTargetKeyForDeclaration(filePath, declaration);
  if (!key) throw new Error(`target ${filePath}#${name} has no candidate key`);
  return key;
}

function parsedMemberTargetKey(
  parsedFiles: readonly {
    readonly filePath: string;
    readonly data: Awaited<ReturnType<typeof parseFile>>;
  }[],
  filePath: string,
  ownerName: string,
  memberName: string,
): string {
  const declaration = parsedFiles
    .find((file) => file.filePath === filePath)
    ?.data.declaredTypeFacts?.declarations.find(
      ({ name, owner }) =>
        name === memberName &&
        owner.kind === "class" &&
        owner.name === ownerName,
    );
  if (!declaration)
    throw new Error(`parser omitted ${filePath}#${ownerName}.${memberName}`);
  const key = candidateTargetKeyForDeclaration(filePath, declaration);
  if (!key)
    throw new Error(
      `target ${filePath}#${ownerName}.${memberName} has no candidate key`,
    );
  return key;
}

type CallResolutionHypothesisResultLike = ReturnType<
  CallResolutionHypothesisService["hypothesize"]
>;

type ParsedAliasTestFile = {
  readonly filePath: string;
  readonly code: string;
  readonly data: Awaited<ReturnType<typeof parseFile>>;
};

async function createUniqueDirectAliasOutcome(): Promise<{
  readonly result: CallResolutionHypothesisResultLike;
  readonly importDescriptor: ParsedAliasTestFile["data"]["imports"][number];
  readonly callKind: string | undefined;
  readonly targetKey: string;
  readonly existingKey: string;
}> {
  const parsedFiles = await parseUniqueAliasTestSources();
  const caller = parsedFiles.find(
    ({ filePath }) => filePath === "src/caller.ts",
  );
  const callSite = caller?.data.callSiteShapeFacts?.callSites.find(
    (call) => call.calleeName === "finish",
  );
  const importDescriptor = caller?.data.imports.find(
    ({ localName }) => localName === "finish",
  );
  if (!caller || !callSite || !importDescriptor)
    throw new Error("parser omitted the direct import alias call");

  const service = new CallResolutionHypothesisService();
  const workspaceIndex = service.indexWorkspace(
    createAliasWorkspaceInput(parsedFiles),
  );
  const result = service.hypothesize({
    callerFilePath: caller.filePath,
    callerSourceContentHash: createSha256(caller.code),
    callSite,
    workspaceIndex,
  });
  return {
    result,
    importDescriptor,
    callKind: callSite.calleeKind,
    targetKey: parsedDeclarationKey(
      parsedFiles,
      "src/implementation.ts",
      "shutdown",
    ),
    existingKey: parsedDeclarationKey(parsedFiles, "src/existing.ts", "finish"),
  };
}

async function parseUniqueAliasTestSources(): Promise<
  readonly ParsedAliasTestFile[]
> {
  const files = [
    {
      filePath: "src/implementation.ts",
      code: "export function shutdown(): void {}",
    },
    {
      filePath: "src/existing.ts",
      code: "export function finish(): void {}",
    },
    {
      filePath: "src/caller.ts",
      code: [
        'import { shutdown as finish } from "./implementation.js";',
        "finish();",
      ].join("\n"),
    },
  ];
  return Promise.all(
    files.map(async (file) => ({
      ...file,
      data: await parseFile(file.filePath, file.code),
    })),
  );
}

function createAliasWorkspaceInput(
  parsedFiles: readonly ParsedAliasTestFile[],
): Parameters<CallResolutionHypothesisService["indexWorkspace"]>[0] {
  return {
    sourceFingerprint: "a".repeat(64),
    sourceIndexComplete: false,
    sourceFiles: parsedFiles.map(({ filePath, code, data }) => ({
      filePath,
      sourceContentHash: createSha256(code),
      imports: data.imports,
      exports: data.exports,
      reexports: data.reexports,
      callSiteShapeFacts: data.callSiteShapeFacts,
      declaredTypeFacts: data.declaredTypeFacts ?? null,
    })),
  };
}

describe("call-resolution hypothesis service", () => {
  it("includes the declaration behind a default-import local name", async () => {
    const targetCode = "export default function PrivateReportPage(): void {}";
    const callerCode = [
      'import ReportPage from "./page.js";',
      "ReportPage();",
    ].join("\n");
    const result = await hypothesizeCallFromSources(
      [
        { filePath: "src/page.ts", code: targetCode },
        { filePath: "src/caller.ts", code: callerCode },
      ],
      "src/caller.ts",
      "ReportPage",
    );
    const target = await parseFile("src/page.ts", targetCode);
    const declaration = target.declaredTypeFacts?.declarations.find(
      ({ name, owner }) =>
        name === "PrivateReportPage" && owner.kind === "program",
    );
    if (!declaration)
      throw new Error("parser omitted the default function declaration");

    const targetKey = candidateTargetKeyForDeclaration(
      "src/page.ts",
      declaration,
    );
    expect(result.generatedCandidateKeys).toContain(targetKey);
    expect(result.candidates.map(({ targetKey: key }) => key)).toContain(
      targetKey,
    );
  });

  it("includes the exported declaration behind an aliased decorator call", async () => {
    const targetCode = "export function Module(): void {}";
    const callerCode = [
      'import { Module as ModuleDecorator } from "./nest.js";',
      "@ModuleDecorator()",
      "class AppModule {}",
    ].join("\n");
    const result = await hypothesizeCallFromSources(
      [
        { filePath: "src/nest.ts", code: targetCode },
        { filePath: "src/caller.ts", code: callerCode },
      ],
      "src/caller.ts",
      "ModuleDecorator",
    );
    const target = await parseFile("src/nest.ts", targetCode);
    const declaration = target.declaredTypeFacts?.declarations.find(
      ({ name, owner }) => name === "Module" && owner.kind === "program",
    );
    if (!declaration) throw new Error("parser omitted the decorator export");

    const targetKey = candidateTargetKeyForDeclaration(
      "src/nest.ts",
      declaration,
    );
    expect(result.generatedCandidateKeys).toContain(targetKey);
    expect(result.candidates.map(({ targetKey: key }) => key)).toContain(
      targetKey,
    );
  });

  it("includes exported candidates for an aliased import through an unresolved package barrel", async () => {
    const targetCode = "export function Module(): void {}";
    const callerCode = [
      'import { Module as ModuleDecorator } from "@nestjs/common";',
      "@ModuleDecorator()",
      "class AppModule {}",
    ].join("\n");
    const result = await hypothesizeCallFromSources(
      [
        { filePath: "packages/common/module.decorator.ts", code: targetCode },
        {
          filePath: "packages/common/index.ts",
          code: 'export { Module } from "./module.decorator.js";',
        },
        { filePath: "apps/example/app.module.ts", code: callerCode },
      ],
      "apps/example/app.module.ts",
      "ModuleDecorator",
    );
    const target = await parseFile(
      "packages/common/module.decorator.ts",
      targetCode,
    );
    const declaration = target.declaredTypeFacts?.declarations.find(
      ({ name, owner }) => name === "Module" && owner.kind === "program",
    );
    if (!declaration) throw new Error("parser omitted the exported decorator");
    const targetKey = candidateTargetKeyForDeclaration(
      "packages/common/module.decorator.ts",
      declaration,
    );

    expect(result.generatedCandidateKeys).toContain(targetKey);
    expect(result.candidates.map(({ targetKey: key }) => key)).toContain(
      targetKey,
    );
  });

  it("follows a named export alias through a relative barrel", async () => {
    const targetCode = "export function shutdown(): void {}";
    const barrelCode =
      'export { shutdown as finish } from "./implementation.js";';
    const callerCode = [
      'import { finish as execute } from "./barrel.js";',
      "execute();",
    ].join("\n");
    const result = await hypothesizeCallFromSources(
      [
        { filePath: "src/implementation.ts", code: targetCode },
        { filePath: "src/barrel.ts", code: barrelCode },
        { filePath: "src/caller.ts", code: callerCode },
      ],
      "src/caller.ts",
      "execute",
      { includeReexports: true, sourceIndexComplete: false },
    );
    const target = await parseFile("src/implementation.ts", targetCode);
    const declaration = target.declaredTypeFacts?.declarations.find(
      ({ name, owner }) => name === "shutdown" && owner.kind === "program",
    );
    if (!declaration) throw new Error("parser omitted the barrel target");
    const targetKey = candidateTargetKeyForDeclaration(
      "src/implementation.ts",
      declaration,
    );

    expect(result.generatedCandidateKeys).toContain(targetKey);
    expect(result.strictProof).toMatchObject({
      status: "abstained",
      targetKey: null,
    });
  });

  it("maps a combined default import's local name through a source-bound path alias", async () => {
    const targetCode =
      "export default async function PrivateReportPage(): Promise<void> {}";
    const callerCode = [
      'import ReportPage, { generateMetadata } from "@/app/report/page";',
      "ReportPage();",
    ].join("\n");
    const result = await hypothesizeCallFromSources(
      [
        { filePath: "src/app/report/page.tsx", code: targetCode },
        { filePath: "src/app/report/page.test.tsx", code: callerCode },
      ],
      "src/app/report/page.test.tsx",
      "ReportPage",
      {
        configuredPathAliases: {
          configurationFilePath: "tsconfig.json",
          sourceContentHash: "a".repeat(64),
          paths: { "@/*": ["./src/*"] },
          baseUrl: null,
          extends: [],
        },
      },
    );
    const target = await parseFile("src/app/report/page.tsx", targetCode);
    const declaration = target.declaredTypeFacts?.declarations.find(
      ({ name, owner }) =>
        name === "PrivateReportPage" && owner.kind === "program",
    );
    if (!declaration) throw new Error("parser omitted the default declaration");

    expect(result.generatedCandidateKeys).toContain(
      candidateTargetKeyForDeclaration("src/app/report/page.tsx", declaration),
    );
  });

  it("lists an exported factory-valued import without promoting it to a proof", async () => {
    const targetCode = "export const Module = createDecorator();";
    const callerCode = [
      'import { Module as ModuleDecorator } from "@framework/common";',
      "@ModuleDecorator()",
      "class AppModule {}",
    ].join("\n");
    const result = await hypothesizeCallFromSources(
      [
        { filePath: "packages/common/module.decorator.ts", code: targetCode },
        { filePath: "apps/example/app.module.ts", code: callerCode },
      ],
      "apps/example/app.module.ts",
      "ModuleDecorator",
      { omitUnknownProgramDeclarations: true },
    );
    expect(result.generatedCandidateKeys).toContain(
      candidateTargetKeyForExportedValue(
        "packages/common/module.decorator.ts",
        "Module",
      ),
    );
    expect(result.strictProof.status).toBe("abstained");
  });

  it("lists an unaliased package import of an exported factory value", async () => {
    const targetCode = "export const Get = createMappingDecorator();";
    const callerCode = [
      'import { Get } from "@framework/common";',
      "class Controller { @Get() handler(): void {} }",
    ].join("\n");
    const result = await hypothesizeCallFromSources(
      [
        { filePath: "packages/common/request-mapping.ts", code: targetCode },
        { filePath: "apps/example/controller.ts", code: callerCode },
      ],
      "apps/example/controller.ts",
      "Get",
      { omitUnknownProgramDeclarations: true },
    );

    expect(result.generatedCandidateKeys).toContain(
      candidateTargetKeyForExportedValue(
        "packages/common/request-mapping.ts",
        "Get",
      ),
    );
  });

  it("lists a direct relative import of an exported factory value", async () => {
    const targetCode = "export const useDashboardStore = createStore();";
    const callerCode = [
      'import { useDashboardStore } from "./store.js";',
      "useDashboardStore();",
    ].join("\n");
    const result = await hypothesizeCallFromSources(
      [
        { filePath: "src/store.ts", code: targetCode },
        { filePath: "src/App.tsx", code: callerCode },
      ],
      "src/App.tsx",
      "useDashboardStore",
      { omitUnknownProgramDeclarations: true },
    );

    expect(result.generatedCandidateKeys).toContain(
      candidateTargetKeyForExportedValue("src/store.ts", "useDashboardStore"),
    );
  });

  it("restricts an imported static call to its syntactic class before capping", async () => {
    const targetCode =
      "export class ClientProxyFactory { static create(): void {} }";
    const files = [
      {
        filePath: "src/noise-a.ts",
        code: "export class A { static create(): void {} }",
      },
      {
        filePath: "src/noise-b.ts",
        code: "export class B { static create(): void {} }",
      },
      { filePath: "src/target.ts", code: targetCode },
      {
        filePath: "src/caller.ts",
        code: [
          'import { ClientProxyFactory } from "./target.js";',
          "ClientProxyFactory.create();",
        ].join("\n"),
      },
    ];
    const result = await hypothesizeCallFromSources(
      files,
      "src/caller.ts",
      "create",
      { maxCandidates: 1 },
    );
    const target = await parseFile("src/target.ts", targetCode);
    const declaration = target.declaredTypeFacts?.declarations.find(
      ({ name, owner }) =>
        name === "create" &&
        owner.kind === "class" &&
        owner.name === "ClientProxyFactory",
    );
    if (!declaration) throw new Error("parser omitted the static class method");

    const targetKey = candidateTargetKeyForDeclaration(
      "src/target.ts",
      declaration,
    );
    expect(result.generatedCandidateKeys).toEqual([targetKey]);
    expect(result.candidates.map(({ targetKey: key }) => key)).toEqual([
      targetKey,
    ]);
  });

  it("restricts a package-imported static class before capping", async () => {
    const targetCode =
      "export class ClientProxyFactory { static create(): void {} }";
    const callerCode = [
      'import { ClientProxyFactory } from "@framework/microservices";',
      "ClientProxyFactory.create();",
    ].join("\n");
    const result = await hypothesizeCallFromSources(
      [
        {
          filePath: "packages/other.ts",
          code: "export class Other { static create(): void {} }",
        },
        { filePath: "packages/client-proxy.ts", code: targetCode },
        { filePath: "apps/example/app.ts", code: callerCode },
      ],
      "apps/example/app.ts",
      "create",
      { maxCandidates: 1 },
    );
    const target = await parseFile("packages/client-proxy.ts", targetCode);
    const declaration = target.declaredTypeFacts?.declarations.find(
      ({ name, owner }) =>
        name === "create" &&
        owner.kind === "class" &&
        owner.name === "ClientProxyFactory",
    );
    if (!declaration) throw new Error("parser omitted the static class method");

    expect(result.generatedCandidateKeys).toEqual([
      candidateTargetKeyForDeclaration("packages/client-proxy.ts", declaration),
    ]);
  });

  it("restricts a locally declared static call to its syntactic class", async () => {
    const callerCode = [
      "class ClientProxyFactory { static create(): void {} }",
      "ClientProxyFactory.create();",
    ].join("\n");
    const files = [
      {
        filePath: "src/noise.ts",
        code: "export class Unrelated { static create(): void {} }",
      },
      { filePath: "src/caller.ts", code: callerCode },
    ];
    const result = await hypothesizeCallFromSources(
      files,
      "src/caller.ts",
      "create",
      { maxCandidates: 1 },
    );
    const caller = await parseFile("src/caller.ts", callerCode);
    const declaration = caller.declaredTypeFacts?.declarations.find(
      ({ name, owner }) =>
        name === "create" &&
        owner.kind === "class" &&
        owner.name === "ClientProxyFactory",
    );
    if (!declaration)
      throw new Error("parser omitted the local static class method");

    expect(result.generatedCandidateKeys).toEqual([
      candidateTargetKeyForDeclaration("src/caller.ts", declaration),
    ]);
  });

  it("[positive] proves a direct explicitly named relative import without calibration", async () => {
    const result = await hypothesizeCallFromSources(
      [
        {
          filePath: "src/implementation.ts",
          code: "export function shutdown(): void {}",
        },
        {
          filePath: "src/caller.ts",
          code: [
            'import { shutdown as finish } from "./implementation.js";',
            "export function call(): void { finish(); }",
          ].join("\n"),
        },
      ],
      "src/caller.ts",
      "finish",
    );

    expect(result.strictProof).toMatchObject({
      status: "proven",
      ruleSignature: "q1:named-import:v1",
      reason: "unique-named-import",
    });
    expect(result.status).toBe("ambiguous");
    expect(result.selected).toBeNull();
  });

  it("[positive] proves an unaliased direct named import", async () => {
    const result = await hypothesizeCallFromSources(
      [
        {
          filePath: "src/implementation.ts",
          code: "export function shutdown(): void {}",
        },
        {
          filePath: "src/caller.ts",
          code: [
            'import { shutdown } from "./implementation.js";',
            "export function call(): void { shutdown(); }",
          ].join("\n"),
        },
      ],
      "src/caller.ts",
      "shutdown",
    );

    expect(result.strictProof).toMatchObject({
      status: "proven",
      ruleSignature: "q1:named-import:v1",
      reason: "unique-named-import",
    });
  });

  it("[positive] proves a direct import despite an unrelated incomplete member inventory", async () => {
    const targetCode = "export function runTask(): void {}";
    const callerCode = [
      'import { runTask as run } from "./implementation.js";',
      "export function call(): void { run(); }",
    ].join("\n");
    const unrelatedCode = [
      'const dynamicName = "computed";',
      "export class Unrelated { [dynamicName](): void {} }",
    ].join("\n");
    const target = await parseFile("src/implementation.ts", targetCode);
    const caller = await parseFile("src/caller.ts", callerCode);
    const unrelated = await parseFile("src/unrelated.ts", unrelatedCode);
    const incompleteInventories =
      unrelated.declaredTypeFacts?.ownerInventories.filter(
        ({ complete }) => !complete,
      ) ?? [];
    expect(incompleteInventories.length).toBeGreaterThan(0);
    const callSite = caller.callSiteShapeFacts?.callSites.find(
      ({ calleeName }) => calleeName === "run",
    );
    if (!callSite) throw new Error("parser omitted the imported call shape");

    const service = new CallResolutionHypothesisService();
    const workspaceIndex = service.indexWorkspace({
      sourceFingerprint: "a".repeat(64),
      sourceIndexComplete: true,
      sourceFiles: [
        {
          filePath: "src/implementation.ts",
          sourceContentHash: createSha256(targetCode),
          exports: target.exports,
          declaredTypeFacts: target.declaredTypeFacts!,
        },
        {
          filePath: "src/caller.ts",
          sourceContentHash: createSha256(callerCode),
          imports: caller.imports,
          callSiteShapeFacts: caller.callSiteShapeFacts,
          declaredTypeFacts: caller.declaredTypeFacts!,
        },
        {
          filePath: "src/unrelated.ts",
          sourceContentHash: createSha256(unrelatedCode),
          declaredTypeFacts: unrelated.declaredTypeFacts!,
        },
      ],
    });

    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callerSourceContentHash: createSha256(callerCode),
      callSite,
      workspaceIndex,
    });

    expect(result.strictProof).toMatchObject({
      status: "proven",
      ruleSignature: "q1:named-import:v1",
      reason: "unique-named-import",
      targetFilePath: "src/implementation.ts",
    });
  });

  it("[positive] ignores files outside TS/JS source inventory when proving a named import", async () => {
    const targetCode = "export function runTask(): void {}";
    const callerCode = [
      'import { runTask as run } from "./implementation.js";',
      "export function call(): void { run(); }",
    ].join("\n");
    const target = await parseFile("src/implementation.ts", targetCode);
    const caller = await parseFile("src/caller.ts", callerCode);
    const callSite = caller.callSiteShapeFacts?.callSites.find(
      ({ calleeName }) => calleeName === "run",
    );
    if (!callSite) throw new Error("parser omitted the imported call shape");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = service.indexWorkspace({
      sourceFingerprint: "d".repeat(64),
      sourceIndexComplete: true,
      sourceFiles: [
        {
          filePath: "src/implementation.ts",
          sourceContentHash: createSha256(targetCode),
          exports: target.exports,
          declaredTypeFacts: target.declaredTypeFacts!,
        },
        {
          filePath: "src/caller.ts",
          sourceContentHash: createSha256(callerCode),
          imports: caller.imports,
          callSiteShapeFacts: caller.callSiteShapeFacts,
          declaredTypeFacts: caller.declaredTypeFacts!,
        },
        {
          filePath: "scripts/unrelated.py",
          sourceContentHash: "e".repeat(64),
          imports: [],
          exports: [],
          callSiteShapeFacts: null,
          declaredTypeFacts: null,
        },
      ],
    });

    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callerSourceContentHash: createSha256(callerCode),
      callSite,
      workspaceIndex,
    });

    expect(result.strictProof).toMatchObject({
      status: "proven",
      ruleSignature: "q1:named-import:v1",
      targetFilePath: "src/implementation.ts",
    });
  });

  it("[positive] proves a unique direct named export from a relative directory index", async () => {
    const targetCode = "export function runTask(): void {}";
    const callerCode = [
      'import { runTask as run } from "./implementation";',
      "export function call(): void { run(); }",
    ].join("\n");
    const target = await parseFile("src/implementation/index.ts", targetCode);
    const caller = await parseFile("src/caller.ts", callerCode);
    const callSite = caller.callSiteShapeFacts?.callSites.find(
      ({ calleeName }) => calleeName === "run",
    );
    if (!callSite) throw new Error("parser omitted the imported call shape");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = service.indexWorkspace({
      sourceFingerprint: "b".repeat(64),
      sourceIndexComplete: true,
      sourceFiles: [
        {
          filePath: "src/implementation/index.ts",
          sourceContentHash: createSha256(targetCode),
          exports: target.exports,
          declaredTypeFacts: target.declaredTypeFacts!,
        },
        {
          filePath: "src/caller.ts",
          sourceContentHash: createSha256(callerCode),
          imports: caller.imports,
          callSiteShapeFacts: caller.callSiteShapeFacts,
          declaredTypeFacts: caller.declaredTypeFacts!,
        },
      ],
    });

    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callerSourceContentHash: createSha256(callerCode),
      callSite,
      workspaceIndex,
    });

    expect(result.strictProof).toMatchObject({
      status: "proven",
      ruleSignature: "q1:named-import:v1",
      targetFilePath: "src/implementation/index.ts",
    });
  });

  it("[negative] abstains when a relative directory import has multiple index sources", async () => {
    const callerCode = [
      'import { runTask as run } from "./implementation";',
      "export function call(): void { run(); }",
    ].join("\n");
    const targetCode = "export function runTask(): void {}";
    const tsTarget = await parseFile("src/implementation/index.ts", targetCode);
    const tsxTarget = await parseFile(
      "src/implementation/index.tsx",
      targetCode,
    );
    const caller = await parseFile("src/caller.ts", callerCode);
    const callSite = caller.callSiteShapeFacts?.callSites.find(
      ({ calleeName }) => calleeName === "run",
    );
    if (!callSite) throw new Error("parser omitted the imported call shape");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = service.indexWorkspace({
      sourceFingerprint: "c".repeat(64),
      sourceIndexComplete: true,
      sourceFiles: [
        {
          filePath: "src/implementation/index.ts",
          sourceContentHash: createSha256(targetCode),
          exports: tsTarget.exports,
          declaredTypeFacts: tsTarget.declaredTypeFacts!,
        },
        {
          filePath: "src/implementation/index.tsx",
          sourceContentHash: createSha256(targetCode),
          exports: tsxTarget.exports,
          declaredTypeFacts: tsxTarget.declaredTypeFacts!,
        },
        {
          filePath: "src/caller.ts",
          sourceContentHash: createSha256(callerCode),
          imports: caller.imports,
          callSiteShapeFacts: caller.callSiteShapeFacts,
          declaredTypeFacts: caller.declaredTypeFacts!,
        },
      ],
    });

    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callerSourceContentHash: createSha256(callerCode),
      callSite,
      workspaceIndex,
    });

    expect(result.strictProof.status).toBe("abstained");
    expect(result.strictProof.targetKey).toBeNull();
  });

  it("[positive] fingerprints caller, target, and the configured path file for Q1", async () => {
    const implementation = "export function shutdown(): void {}";
    const caller = [
      'import { shutdown as finish } from "@/implementation";',
      "export function call(): void { finish(); }",
    ].join("\n");
    const configuration: CallResolutionConfiguredPathAliases = {
      configurationFilePath: "tsconfig.json",
      sourceContentHash: "c".repeat(64),
      paths: { "@/*": ["./src/*"] },
      baseUrl: null,
      extends: [],
    };

    const result = await hypothesizeCallFromSources(
      [
        { filePath: "src/implementation.ts", code: implementation },
        { filePath: "src/caller.ts", code: caller },
      ],
      "src/caller.ts",
      "finish",
      { configuredPathAliases: configuration },
    );

    expect(result.strictProof).toMatchObject({
      status: "proven",
      ruleSignature: "q1:named-import:v1",
      dependencies: expect.arrayContaining([
        {
          filePath: "src/caller.ts",
          contentHash: createSha256(caller),
        },
        {
          filePath: "src/implementation.ts",
          contentHash: createSha256(implementation),
        },
        {
          filePath: "tsconfig.json",
          contentHash: "c".repeat(64),
        },
      ]),
    });
  });

  it("[positive] resolves a configured import to one direct directory index", async () => {
    const implementation = "export function shutdown(): void {}";
    const caller = [
      'import { shutdown as finish } from "@/implementation";',
      "export function call(): void { finish(); }",
    ].join("\n");
    const configuration: CallResolutionConfiguredPathAliases = {
      configurationFilePath: "tsconfig.json",
      sourceContentHash: "d".repeat(64),
      paths: { "@/*": ["./src/*"] },
      baseUrl: null,
      extends: [],
    };

    const result = await hypothesizeCallFromSources(
      [
        {
          filePath: "src/implementation/index.ts",
          code: implementation,
        },
        { filePath: "src/caller.ts", code: caller },
      ],
      "src/caller.ts",
      "finish",
      { configuredPathAliases: configuration },
    );

    expect(result.strictProof).toMatchObject({
      status: "proven",
      ruleSignature: "q1:named-import:v1",
      targetFilePath: "src/implementation/index.ts",
    });
  });

  it("[negative] abstains on same-name exported-function collisions", async () => {
    const result = await hypothesizeCallFromSources(
      [
        {
          filePath: "src/implementation.ts",
          code: "export function shutdown(): void {}",
        },
        {
          filePath: "src/other.ts",
          code: "export function shutdown(): void {}",
        },
        {
          filePath: "src/caller.ts",
          code: [
            'import { shutdown as finish } from "./implementation.js";',
            "export function call(): void { finish(); }",
          ].join("\n"),
        },
      ],
      "src/caller.ts",
      "finish",
    );

    expect(result.strictProof.status).toBe("abstained");
    expect(result.strictProof.targetKey).toBeNull();
  });

  it("[state-diff] abstains from Q1 when the candidate list is truncated", async () => {
    const result = await hypothesizeCallFromSources(
      [
        {
          filePath: "src/implementation.ts",
          code: "export function shutdown(): void {}",
        },
        {
          filePath: "src/one.ts",
          code: "export class One { finish(): void {} }",
        },
        {
          filePath: "src/two.ts",
          code: "export class Two { finish(): void {} }",
        },
        {
          filePath: "src/caller.ts",
          code: [
            'import { shutdown as finish } from "./implementation.js";',
            "export function call(): void { finish(); }",
          ].join("\n"),
        },
      ],
      "src/caller.ts",
      "finish",
      { maxCandidates: 1 },
    );

    expect(result.truncated).toBe(true);
    expect(result.strictProof.status).toBe("abstained");
  });

  it("[invalid-input] abstains from Q1 when the source index is incomplete", async () => {
    const result = await hypothesizeCallFromSources(
      [
        {
          filePath: "src/implementation.ts",
          code: "export function shutdown(): void {}",
        },
        {
          filePath: "src/caller.ts",
          code: [
            'import { shutdown as finish } from "./implementation.js";',
            "export function call(): void { finish(); }",
          ].join("\n"),
        },
      ],
      "src/caller.ts",
      "finish",
      { sourceIndexComplete: false },
    );

    expect(result.strictProof).toMatchObject({
      status: "abstained",
      targetKey: null,
      reason: "incomplete-inventory",
    });
  });

  it("[invalid-input] abstains from Q1 for incomplete inventories and non-direct imports", async () => {
    const files = [
      {
        filePath: "src/implementation.ts",
        code: "export function shutdown(): void {}",
      },
      {
        filePath: "src/barrel.ts",
        code: 'export { shutdown } from "./implementation.js";',
      },
      {
        filePath: "src/caller.ts",
        code: [
          'import { shutdown as finish } from "./barrel.js";',
          "export function call(): void { finish(); }",
        ].join("\n"),
      },
    ];
    const incomplete = await hypothesizeCallFromSources(
      files,
      "src/caller.ts",
      "finish",
      { sourceIndexComplete: false },
    );
    const viaBarrel = await hypothesizeCallFromSources(
      files,
      "src/caller.ts",
      "finish",
    );

    expect(incomplete.strictProof.status).toBe("abstained");
    expect(viaBarrel.strictProof.status).toBe("abstained");
    expect(viaBarrel.strictProof.targetKey).toBeNull();
  });

  it("[invalid-input] abstains when more than one import descriptor binds the local name", async () => {
    const result = await hypothesizeCallFromSources(
      [
        {
          filePath: "src/implementation.ts",
          code: "export function shutdown(): void {}",
        },
        {
          filePath: "src/other.ts",
          code: "export function start(): void {}",
        },
        {
          filePath: "src/caller.ts",
          code: [
            'import { shutdown as finish } from "./implementation.js";',
            'import { start as finish } from "./other.js";',
            "export function call(): void { finish(); }",
          ].join("\n"),
        },
      ],
      "src/caller.ts",
      "finish",
    );

    expect(result.strictProof.status).toBe("abstained");
    expect(result.strictProof.targetKey).toBeNull();
  });

  it("[invalid-input] abstains on dynamic, namespace, non-function, ambiguous-path, and escaping imports", async () => {
    const implementation = {
      filePath: "src/implementation.ts",
      code: "export function shutdown(): void {}",
    };
    const scenarios = [
      {
        files: [
          implementation,
          {
            filePath: "src/caller.ts",
            code: [
              "export async function call(): Promise<void> {",
              '  const implementation = await import("./implementation.js");',
              "  implementation.shutdown();",
              "}",
            ].join("\n"),
          },
        ],
        calleeName: "shutdown",
      },
      {
        files: [
          implementation,
          {
            filePath: "src/caller.ts",
            code: [
              'import * as implementation from "./implementation.js";',
              "export function call(): void { implementation.shutdown(); }",
            ].join("\n"),
          },
        ],
        calleeName: "shutdown",
      },
      {
        files: [
          {
            filePath: "src/implementation.ts",
            code: "export const shutdown = (): void => {};",
          },
          {
            filePath: "src/caller.ts",
            code: [
              'import { shutdown as finish } from "./implementation.js";',
              "export function call(): void { finish(); }",
            ].join("\n"),
          },
        ],
        calleeName: "finish",
      },
      {
        files: [
          implementation,
          {
            filePath: "src/implementation/index.ts",
            code: "export function shutdown(): void {}",
          },
          {
            filePath: "src/caller.ts",
            code: [
              'import { shutdown as finish } from "./implementation";',
              "export function call(): void { finish(); }",
            ].join("\n"),
          },
        ],
        calleeName: "finish",
      },
      {
        files: [
          {
            filePath: "src/caller.ts",
            code: [
              'import { shutdown as finish } from "../../../outside";',
              "export function call(): void { finish(); }",
            ].join("\n"),
          },
        ],
        calleeName: "finish",
      },
    ] as const;

    for (const scenario of scenarios) {
      const result = await hypothesizeCallFromSources(
        scenario.files,
        "src/caller.ts",
        scenario.calleeName,
      );
      expect(result.strictProof.status).toBe("abstained");
      expect(result.strictProof.targetKey).toBeNull();
    }
  });

  it("[state-diff] adds a unique direct relative import alias without promoting it", async () => {
    const outcome = await createUniqueDirectAliasOutcome();

    expect(outcome.importDescriptor).toEqual({
      localName: "finish",
      originalName: "shutdown",
      modulePath: "./implementation.js",
    });
    expect(outcome.callKind).toBe("bare");
    expect(outcome.result.generatedCandidateKeys).toContain(outcome.targetKey);
    expect(
      outcome.result.candidates.map(({ targetKey }) => targetKey),
    ).toContain(outcome.targetKey);
    expect(outcome.result.generatedCandidateKeys).toContain(
      outcome.existingKey,
    );
    expect(outcome.result.candidateSetComplete).toBe(false);
    expect(outcome.result.status).toBe("ambiguous");
    expect(outcome.result.strictProof.status).toBe("abstained");
  });

  it("[invalid-input] does not enrich an imported alias shadowed by a parameter or local", async () => {
    const implementationCode = "export function shutdown(): void {}";
    const callerCode = [
      'import { shutdown as finish } from "./implementation.js";',
      "function byParameter(finish: () => void) { finish(); }",
      "function byLocal() { const finish = () => {}; finish(); }",
    ].join("\n");
    const contexts = await hypothesizeAllNamedCallsFromSources(
      [
        { filePath: "src/implementation.ts", code: implementationCode },
        { filePath: "src/caller.ts", code: callerCode },
      ],
      "src/caller.ts",
      "finish",
    );
    const importedTargetKey = parsedDeclarationKey(
      contexts[0]!.parsedFiles,
      "src/implementation.ts",
      "shutdown",
    );

    expect(
      contexts.map(({ callSite }) => callSite.calleeBinding?.kind),
    ).toEqual(["parameter", "local"]);
    expect(
      contexts.map(({ result }) => result.generatedCandidateKeys),
    ).not.toContainEqual(expect.arrayContaining([importedTargetKey]));
  });

  it("[invalid-input] rejects ambiguous, indirect, path-aliased, default, type-only, and stale import evidence", async () => {
    const implementation = "export function shutdown(): void {}";
    const aliasCases = [
      {
        name: "duplicate local import name",
        files: [
          { filePath: "src/implementation.ts", code: implementation },
          {
            filePath: "src/other.ts",
            code: "export function start(): void {}",
          },
          {
            filePath: "src/caller.ts",
            code: [
              'import { shutdown as finish } from "./implementation.js";',
              'import { start as finish } from "./other.js";',
              "finish();",
            ].join("\n"),
          },
        ],
        callerHash: undefined,
      },
      {
        name: "path alias",
        files: [
          { filePath: "src/implementation.ts", code: implementation },
          {
            filePath: "src/caller.ts",
            code: 'import { shutdown as finish } from "@/implementation"; finish();',
          },
        ],
        callerHash: undefined,
      },
      {
        name: "default import",
        files: [
          { filePath: "src/implementation.ts", code: implementation },
          {
            filePath: "src/caller.ts",
            code: 'import finish from "./implementation.js"; finish();',
          },
        ],
        callerHash: undefined,
      },
      {
        name: "type-only import",
        files: [
          { filePath: "src/implementation.ts", code: implementation },
          {
            filePath: "src/existing.ts",
            code: "export function finish(): void {}",
          },
          {
            filePath: "src/caller.ts",
            code: 'import type { shutdown as finish } from "./implementation.js"; finish();',
          },
        ],
        callerHash: undefined,
      },
      {
        name: "barrel re-export chain",
        files: [
          { filePath: "src/implementation.ts", code: implementation },
          {
            filePath: "src/barrel.ts",
            code: 'export { shutdown as finish } from "./implementation.js";',
          },
          {
            filePath: "src/caller.ts",
            code: 'import { finish } from "./barrel.js"; finish();',
          },
        ],
        callerHash: undefined,
      },
      {
        name: "ambiguous .js to .ts and .tsx destination",
        files: [
          { filePath: "src/implementation.ts", code: implementation },
          { filePath: "src/implementation.tsx", code: implementation },
          {
            filePath: "src/caller.ts",
            code: 'import { shutdown as finish } from "./implementation.js"; finish();',
          },
        ],
        callerHash: undefined,
      },
      {
        name: "stale caller source hash",
        files: [
          { filePath: "src/implementation.ts", code: implementation },
          {
            filePath: "src/caller.ts",
            code: 'import { shutdown as finish } from "./implementation.js"; finish();',
          },
        ],
        callerHash: "0".repeat(64),
      },
    ] as const;

    for (const scenario of aliasCases) {
      const contexts = await hypothesizeAllNamedCallsFromSources(
        scenario.files,
        "src/caller.ts",
        "finish",
        scenario.callerHash,
      );
      const importedTargetKey = parsedDeclarationKey(
        contexts[0]!.parsedFiles,
        "src/implementation.ts",
        "shutdown",
      );
      const generatedKeys = contexts.flatMap(
        ({ result }) => result.generatedCandidateKeys,
      );
      // An @/ specifier without hash-bound path-map evidence is not source-bound.
      if (scenario.name === "barrel re-export chain")
        expect(generatedKeys, scenario.name).toContain(importedTargetKey);
      else
        expect(generatedKeys, scenario.name).not.toContain(importedTargetKey);
      expect(
        contexts.every(({ result }) => result.candidateSetComplete === false),
        scenario.name,
      ).toBe(true);
      expect(
        contexts.every(
          ({ result }) => result.strictProof.status === "abstained",
        ),
        scenario.name,
      ).toBe(true);
      if (scenario.name === "type-only import") {
        expect(contexts[0]?.callSite.calleeBinding?.kind).toBe(
          "type-only-import",
        );
        const fallbackCandidateKey = parsedDeclarationKey(
          contexts[0]!.parsedFiles,
          "src/existing.ts",
          "finish",
        );
        expect(contexts[0]?.result.generatedCandidateKeys).toContain(
          fallbackCandidateKey,
        );
      }
    }
  });

  it("[state-diff] indexes named program arrows as distinct fail-closed candidates", async () => {
    const declarations = await parseFile(
      "src/declarations.ts",
      [
        "export const direct = (value: number) => value + 1;",
        "export const duplicate = () => 1;",
        "export const duplicate = () => 2;",
        "export const factory = () => () => 3;",
        "function localFactory() { const local = () => 4; return local(); }",
      ].join("\n"),
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run() { direct(1); duplicate(); factory(); local(); }",
    );
    const callSites = callerFile.callSiteShapeFacts?.callSites;
    expect(callSites?.map(({ calleeName }) => calleeName)).toEqual([
      "direct",
      "duplicate",
      "factory",
      "local",
    ]);
    if (!callSites) throw new Error("worker omitted call shapes");

    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(
      service,
      "a".repeat(64),
      [
        {
          filePath: "src/declarations.ts",
          declaredTypeFacts: declarations.declaredTypeFacts!,
        },
        {
          filePath: "src/caller.ts",
          declaredTypeFacts: callerFile.declaredTypeFacts!,
        },
      ],
      false,
    );
    const resultFor = (name: string) => {
      const callSite = callSites.find(({ calleeName }) => calleeName === name);
      expect(callSite).toEqual(expect.objectContaining({ calleeName: name }));
      if (!callSite) throw new Error(`worker omitted ${name} call shape`);
      return service.hypothesize({
        callerFilePath: "src/caller.ts",
        callSite,
        workspaceIndex,
      });
    };

    const directDeclaration = declarations.declaredTypeFacts?.declarations.find(
      ({ name, kind, owner }) =>
        name === "direct" && kind === "arrow" && owner.kind === "program",
    );
    expect(directDeclaration).toEqual(
      expect.objectContaining({
        kind: "arrow",
        name: "direct",
        owner: expect.objectContaining({ kind: "program" }),
      }),
    );
    if (!directDeclaration) throw new Error("parser omitted direct arrow fact");

    const direct = resultFor("direct");
    expect(direct.generatedCandidateKeys).toEqual([
      `src/declarations.ts#function:${directDeclaration.declarationSpan.start}:${directDeclaration.declarationSpan.end}#direct`,
    ]);
    expect(direct.candidates.map(({ targetKey }) => targetKey)).toEqual(
      direct.generatedCandidateKeys,
    );
    expect(direct.candidateSetComplete).toBe(false);
    expect(direct.status).toBe("ambiguous");
    expect(direct.selected).toBeNull();

    const duplicate = resultFor("duplicate");
    expect(duplicate.generatedCandidateKeys).toHaveLength(2);
    expect(new Set(duplicate.generatedCandidateKeys).size).toBe(2);
    expect(duplicate.candidates.map(({ targetKey }) => targetKey)).toEqual(
      duplicate.generatedCandidateKeys,
    );
    expect(duplicate.status).toBe("ambiguous");
    expect(duplicate.selected).toBeNull();

    const factoryFacts = declarations.declaredTypeFacts?.declarations.filter(
      ({ kind }) => kind === "arrow",
    );
    expect(
      factoryFacts?.some(
        ({ name, owner }) => name === null && owner.kind === "function",
      ),
    ).toBe(true);
    expect(resultFor("factory").generatedCandidateKeys).toHaveLength(1);
    expect(resultFor("local").generatedCandidateKeys).toEqual([]);

    const baseFacts = declarations.declaredTypeFacts!;
    const unsupportedArrowFacts = {
      ...baseFacts,
      declarations: baseFacts.declarations.map((declaration) =>
        declaration.name === "direct" && declaration.kind === "arrow"
          ? { ...declaration, unsupportedReason: "syntax-error" as const }
          : declaration,
      ),
    };
    const unsupportedArrowService = new CallResolutionHypothesisService();
    const unsupportedArrowIndex = indexWorkspace(
      unsupportedArrowService,
      "b".repeat(64),
      [
        {
          filePath: "src/declarations.ts",
          declaredTypeFacts: unsupportedArrowFacts,
        },
        {
          filePath: "src/caller.ts",
          declaredTypeFacts: callerFile.declaredTypeFacts!,
        },
      ],
      false,
    );
    const directCall = callSites.find(
      ({ calleeName }) => calleeName === "direct",
    );
    if (!directCall) throw new Error("worker omitted direct call shape");
    const unsupportedArrowResult = unsupportedArrowService.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite: directCall,
      workspaceIndex: unsupportedArrowIndex,
    });
    expect(unsupportedArrowResult.generatedCandidateKeys).toEqual([]);

    const unsupportedLanguageFacts = {
      ...baseFacts,
      language: "python" as unknown as typeof baseFacts.language,
    };
    const unsupportedLanguageService = new CallResolutionHypothesisService();
    const unsupportedLanguageIndex = indexWorkspace(
      unsupportedLanguageService,
      "c".repeat(64),
      [
        {
          filePath: "src/declarations.ts",
          declaredTypeFacts: unsupportedLanguageFacts,
        },
        {
          filePath: "src/caller.ts",
          declaredTypeFacts: callerFile.declaredTypeFacts!,
        },
      ],
      false,
    );
    const unsupportedLanguageResult = unsupportedLanguageService.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite: directCall,
      workspaceIndex: unsupportedLanguageIndex,
    });
    expect(unsupportedLanguageResult.generatedCandidateKeys).toEqual([]);
  });

  it("[happy] proves a complete, unique member declared on the exact this owner", async () => {
    const code =
      "class Service { close(): void {} call(): void { this.close(); } }";
    const callerFile = await parseFile("src/service.ts", code);
    const callSite = callerFile.callSiteShapeFacts?.callSites.find(
      (call) => call.calleeName === "close",
    );
    if (!callSite) throw new Error("worker omitted the this call shape");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(service, "0".repeat(64), [
      {
        filePath: "src/service.ts",
        sourceContentHash: createSha256(code),
        callSiteShapeFacts: callerFile.callSiteShapeFacts!,
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ]);

    const result = service.hypothesize({
      callerFilePath: "src/service.ts",
      callSite,
      callerSourceContentHash: createSha256(code),
      workspaceIndex,
    });

    expect(result.strictProof).toMatchObject({
      status: "proven",
      ruleSignature: "single-candidate-this-v1",
      targetKey: expect.any(String),
      reason: "unique-this-owner-member",
    });
    expect(result.strictProof.targetKey).toBe(result.candidates[0]?.targetKey);
  });

  it("[negative] abstains when overload declarations share one candidate target key", async () => {
    const code = [
      "class Service {",
      "  close(value: string): void;",
      "  close(value: number): void {}",
      '  call(): void { this.close("x"); }',
      "}",
    ].join("\n");
    const callerFile = await parseFile("src/service.ts", code);
    const callSite = callerFile.callSiteShapeFacts?.callSites.find(
      (call) => call.calleeName === "close",
    );
    if (!callSite) throw new Error("worker omitted the overloaded this call");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(service, "9".repeat(64), [
      {
        filePath: "src/service.ts",
        sourceContentHash: createSha256(code),
        callSiteShapeFacts: callerFile.callSiteShapeFacts!,
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ]);

    const result = service.hypothesize({
      callerFilePath: "src/service.ts",
      callerSourceContentHash: createSha256(code),
      callSite,
      workspaceIndex,
    });

    expect(result.strictProof).toEqual({
      status: "abstained",
      targetKey: null,
      ruleSignature: null,
      reason: "ambiguous-owner-declaration",
    });
  });

  it("[error-handling] abstains for this calls inside static methods", async () => {
    const code =
      "class Service { close(): void {} static call(): void { this.close(); } }";
    const callerFile = await parseFile("src/service.ts", code);
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    if (!callSite) throw new Error("worker omitted the static this call shape");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(service, "d".repeat(64), [
      {
        filePath: "src/service.ts",
        sourceContentHash: createSha256(code),
        callSiteShapeFacts: callerFile.callSiteShapeFacts!,
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ]);

    const result = service.hypothesize({
      callerFilePath: "src/service.ts",
      callerSourceContentHash: createSha256(code),
      callSite,
      workspaceIndex,
    });

    expect(result.strictProof).toEqual({
      status: "abstained",
      targetKey: null,
      ruleSignature: null,
      reason: "unsupported-call-shape",
    });
  });

  it("[state-diff] abstains when the caller shape and indexed source hashes differ", async () => {
    const previousCode =
      "class Service { reset(): void {} close(): void {} call(): void { this.reset(); } }";
    const currentCode =
      "class Service { reset(): void {} close(): void {} call(): void { this.close(); } }";
    expect(previousCode).toHaveLength(currentCode.length);
    const previousFile = await parseFile("src/service.ts", previousCode);
    const currentFile = await parseFile("src/service.ts", currentCode);
    const staleCallSite = previousFile.callSiteShapeFacts?.callSites.find(
      (call) => call.calleeName === "reset",
    );
    if (!staleCallSite)
      throw new Error("worker omitted the previous call shape");
    const sourceFile = {
      filePath: "src/service.ts",
      declaredTypeFacts: currentFile.declaredTypeFacts!,
      sourceContentHash: createSha256(currentCode),
    };
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = service.indexWorkspace({
      sourceFingerprint: "a".repeat(64),
      sourceIndexComplete: true,
      sourceFiles: [sourceFile],
    });
    const request = {
      callerFilePath: "src/service.ts",
      callSite: staleCallSite,
      callerSourceContentHash: createSha256(previousCode),
      workspaceIndex,
    };

    const result = service.hypothesize(request);

    expect(result.strictProof).toEqual({
      status: "abstained",
      targetKey: null,
      ruleSignature: null,
      reason: "source-snapshot-mismatch",
    });
  });

  it("[error-handling] abstains when a stale call-site fact is paired with the current hash", async () => {
    const previousCode =
      "class Service { reset(): void {} close(): void {} call(): void { this.reset(); } }";
    const currentCode =
      "class Service { reset(): void {} close(): void {} call(): void { this.close(); } }";
    const previousFile = await parseFile("src/service.ts", previousCode);
    const currentFile = await parseFile("src/service.ts", currentCode);
    const staleCallSite = previousFile.callSiteShapeFacts?.callSites.find(
      (call) => call.calleeName === "reset",
    );
    if (!staleCallSite)
      throw new Error("worker omitted the previous call shape");
    const sourceFile = {
      filePath: "src/service.ts",
      declaredTypeFacts: currentFile.declaredTypeFacts!,
      callSiteShapeFacts: currentFile.callSiteShapeFacts!,
      sourceContentHash: createSha256(currentCode),
    };
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = service.indexWorkspace({
      sourceFingerprint: "b".repeat(64),
      sourceIndexComplete: true,
      sourceFiles: [sourceFile],
    });
    const request = {
      callerFilePath: "src/service.ts",
      callSite: staleCallSite,
      callerSourceContentHash: createSha256(currentCode),
      workspaceIndex,
    };

    const result = service.hypothesize(request);

    expect(result.strictProof).toEqual({
      status: "abstained",
      targetKey: null,
      ruleSignature: null,
      reason: "call-site-not-in-indexed-source",
    });
  });

  it("[invalid-input] abstains when the indexed caller file has no source hash", async () => {
    const code =
      "class Service { close(): void {} call(): void { this.close(); } }";
    const callerFile = await parseFile("src/service.ts", code);
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    if (!callSite) throw new Error("worker omitted the this call shape");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(service, "c".repeat(64), [
      {
        filePath: "src/service.ts",
        callSiteShapeFacts: callerFile.callSiteShapeFacts!,
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ]);

    const result = service.hypothesize({
      callerFilePath: "src/service.ts",
      callerSourceContentHash: createSha256(code),
      callSite,
      workspaceIndex,
    });

    expect(result.strictProof).toEqual({
      status: "abstained",
      targetKey: null,
      ruleSignature: null,
      reason: "source-snapshot-unbound",
    });
  });

  it("[invalid-input] abstains from strict proof when the workspace inventory is incomplete", async () => {
    const callerFile = await parseFile(
      "src/service.ts",
      "class Service { close(): void {} call(): void { this.close(); } }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites.find(
      (call) => call.calleeName === "close",
    );
    if (!callSite) throw new Error("worker omitted the this call shape");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(
      service,
      "1".repeat(64),
      [
        {
          filePath: "src/service.ts",
          declaredTypeFacts: callerFile.declaredTypeFacts!,
        },
      ],
      false,
    );

    const result = service.hypothesize({
      callerFilePath: "src/service.ts",
      callSite,
      workspaceIndex,
    });

    expect(result.strictProof).toEqual({
      status: "abstained",
      targetKey: null,
      ruleSignature: null,
      reason: "incomplete-inventory",
    });
  });

  it("[state-diff] abstains when the bounded candidate list is truncated", async () => {
    const callerFile = await parseFile(
      "src/service.ts",
      "class Service { close(): void {} call(): void { this.close(); } }",
    );
    const otherFile = await parseFile(
      "src/other.ts",
      "class Other { close(): void {} }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites.find(
      (call) => call.calleeName === "close",
    );
    if (!callSite) throw new Error("worker omitted the this call shape");
    const service = new CallResolutionHypothesisService({ maxCandidates: 1 });
    const workspaceIndex = indexWorkspace(service, "2".repeat(64), [
      {
        filePath: "src/service.ts",
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
      {
        filePath: "src/other.ts",
        declaredTypeFacts: otherFile.declaredTypeFacts!,
      },
    ]);

    const result = service.hypothesize({
      callerFilePath: "src/service.ts",
      callSite,
      workspaceIndex,
    });

    expect(result.truncated).toBe(true);
    expect(result.strictProof).toEqual({
      status: "abstained",
      targetKey: null,
      ruleSignature: null,
      reason: "candidate-list-truncated",
    });
  });

  it("[error-handling] abstains for member calls whose receiver binding is not direct this", async () => {
    const serviceCode = "class Service { close(): void {} }";
    const otherCode = "class Other { close(): void {} }";
    const callerCode = "function run(service: Service) { service.close(); }";
    const serviceFile = await parseFile("src/service.ts", serviceCode);
    const otherFile = await parseFile("src/other.ts", otherCode);
    const callerFile = await parseFile("src/caller.ts", callerCode);
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    if (!callSite) throw new Error("worker omitted the member call shape");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(service, "3".repeat(64), [
      {
        filePath: "src/service.ts",
        sourceContentHash: createSha256(serviceCode),
        declaredTypeFacts: serviceFile.declaredTypeFacts!,
      },
      {
        filePath: "src/other.ts",
        sourceContentHash: createSha256(otherCode),
        declaredTypeFacts: otherFile.declaredTypeFacts!,
      },
      {
        filePath: "src/caller.ts",
        sourceContentHash: createSha256(callerCode),
        callSiteShapeFacts: callerFile.callSiteShapeFacts!,
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ]);

    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callerSourceContentHash: createSha256(callerCode),
      callSite,
      workspaceIndex,
    });

    expect(result.strictProof).toEqual({
      status: "abstained",
      targetKey: null,
      ruleSignature: null,
      reason: "unresolved-type-binding",
    });
  });

  it("[happy] proves a typed receiver bound to one same-file class", async () => {
    const code =
      "class Logger { close(): void {} } function run(logger: Logger): void { logger.close(); }";
    const callerFile = await parseFile("src/caller.ts", code);
    const callSite = callerFile.callSiteShapeFacts?.callSites.find(
      (call) => call.calleeName === "close",
    );
    if (!callSite)
      throw new Error("worker omitted the typed member call shape");
    const sourceContentHash = createSha256(code);
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(service, "8".repeat(64), [
      {
        filePath: "src/caller.ts",
        sourceContentHash,
        callSiteShapeFacts: callerFile.callSiteShapeFacts!,
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ]);

    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callerSourceContentHash: sourceContentHash,
      callSite,
      workspaceIndex,
    });

    const closeDeclaration = callerFile.declaredTypeFacts?.declarations.find(
      (declaration) =>
        declaration.kind === "method" && declaration.name === "close",
    );
    if (!closeDeclaration)
      throw new Error("AST worker omitted the same-file class method");
    const targetKey = candidateTargetKeyForDeclaration(
      "src/caller.ts",
      closeDeclaration,
    );
    if (!targetKey) throw new Error("Could not key the same-file class method");
    expect(result.strictProof).toEqual({
      status: "proven",
      targetKey,
      ruleSignature: "q3:typed-receiver:v1",
      reason: "unique-typed-receiver-member",
      targetFilePath: "src/caller.ts",
      targetName: "close",
      targetOwnerName: "Logger",
      dependencies: [
        { filePath: "src/caller.ts", contentHash: sourceContentHash },
      ],
    });
  });

  it("[happy][invalid-input] proves same-file class bindings and abstains on collision or unsupported re-export", async () => {
    const abstainedForUnresolvedType = {
      status: "abstained",
      targetKey: null,
      ruleSignature: null,
      reason: "unresolved-type-binding",
    } as const;
    const scenarios = [
      {
        name: "type alias",
        files: [
          {
            filePath: "src/caller.ts",
            code: "class Logger { close(): void {} } type LoggerAlias = Logger; function run(logger: LoggerAlias) { logger.close(); }",
          },
        ],
        expected: {
          status: "proven",
          targetFilePath: "src/caller.ts",
          targetOwnerName: "Logger",
          dependencyPaths: ["src/caller.ts"],
        },
      },
      {
        name: "same-name declaration collision",
        files: [
          {
            filePath: "src/caller.ts",
            code: "class Logger { close(): void {} } function outer() { class Logger { close(): void {} } function run(logger: Logger) { logger.close(); } }",
          },
        ],
        expected: { status: "abstained" },
      },
      {
        name: "import alias across a re-export",
        files: [
          {
            filePath: "src/service.ts",
            code: "export class Logger { close(): void {} }",
          },
          {
            filePath: "src/barrel.ts",
            code: 'export { Logger as PublicLogger } from "./service";',
          },
          {
            filePath: "src/caller.ts",
            code: 'import { PublicLogger as LocalLogger } from "./barrel"; function run(logger: LocalLogger) { logger.close(); }',
          },
        ],
        expected: { status: "abstained" },
      },
      {
        name: "inherited receiver member",
        files: [
          {
            filePath: "src/caller.ts",
            code: "class Base { close(): void {} } class Logger extends Base {} function run(logger: Logger) { logger.close(); }",
          },
        ],
        expected: {
          status: "proven",
          targetFilePath: "src/caller.ts",
          targetOwnerName: "Base",
          dependencyPaths: ["src/caller.ts"],
        },
      },
    ] as const;

    for (const scenario of scenarios) {
      const result = await hypothesizeCallFromSources(
        scenario.files,
        "src/caller.ts",
        "close",
        {
          includeReexports: scenario.name === "import alias across a re-export",
        },
      );
      if (scenario.expected.status === "abstained") {
        expect(result.strictProof, scenario.name).toEqual(
          abstainedForUnresolvedType,
        );
        continue;
      }
      const proof = result.strictProof;
      expect(proof.status, scenario.name).toEqual("proven");
      if (
        proof.status !== "proven" ||
        proof.ruleSignature !== "q3:typed-receiver:v1"
      )
        throw new Error(`${scenario.name}: expected a typed receiver proof`);
      expect(
        {
          ruleSignature: proof.ruleSignature,
          reason: proof.reason,
          targetFilePath: proof.targetFilePath,
          targetName: proof.targetName,
          targetOwnerName: proof.targetOwnerName,
          dependencyPaths: proof.dependencies
            .map(({ filePath }) => filePath)
            .sort(),
        },
        scenario.name,
      ).toEqual({
        ruleSignature: "q3:typed-receiver:v1",
        reason: "unique-typed-receiver-member",
        targetFilePath: scenario.expected.targetFilePath,
        targetName: "close",
        targetOwnerName: scenario.expected.targetOwnerName,
        dependencyPaths: scenario.expected.dependencyPaths,
      });
    }
  });

  it("[invalid-input] abstains for bare calls whose import or re-export bindings are unavailable", async () => {
    const serviceFile = {
      filePath: "src/service.ts",
      code: "export function shutdown(): void {}",
    };
    const serviceAndCaller = (callerCode: string) => [
      serviceFile,
      { filePath: "src/caller.ts", code: callerCode },
    ];
    const scenarios = [
      {
        name: "barrel re-export and import alias",
        files: [
          serviceFile,
          {
            filePath: "src/barrel.ts",
            code: 'export { shutdown as stop } from "./service";',
          },
          {
            filePath: "src/caller.ts",
            code: 'import { stop as finish } from "./barrel"; function run() { finish(); }',
          },
        ],
        calleeName: "finish",
        reason: "incomplete-inventory",
      },
      {
        name: "namespace import member call",
        files: serviceAndCaller(
          'import * as service from "./service"; function run() { service.shutdown(); }',
        ),
        calleeName: "shutdown",
        reason: "unresolved-call-binding",
      },
    ] as const;

    for (const scenario of scenarios) {
      const result = await hypothesizeCallFromSources(
        scenario.files,
        "src/caller.ts",
        scenario.calleeName,
      );
      expect(result.strictProof.status, scenario.name).toBe("abstained");
      expect(result.strictProof.targetKey, scenario.name).toBeNull();
      expect(result.strictProof.reason, scenario.name).toBe(scenario.reason);
    }
  });

  it("[happy] indexes once and applies typed receiver, peer, and arity evidence in order", async () => {
    const serviceFile = await parseFile(
      "src/service.ts",
      "export class Service { close(): void {} open(value: string): void {} }",
    );
    const otherFile = await parseFile(
      "src/other.ts",
      "export class Service { close(): void {} open(value: number, second: number): void {} }",
    );
    const incompletePeerFile = await parseFile(
      "src/service-alt.ts",
      "export class Service { open(value: string): void {} }",
    );
    const unrelatedFile = await parseFile(
      "src/unrelated.ts",
      "export class Other { open(value: number): void {} }",
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      [
        "function run(service: Service) {",
        "  service.close();",
        '  service.open("value");',
        "}",
      ].join("\n"),
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites.find(
      (call) => call.calleeName === "open",
    );
    expect(callSite?.peerMemberNames).toContain("close");
    if (!callSite) throw new Error("worker omitted the open call shape");

    const factory = new DocuviaFactory();
    registerCoreProviders(factory);
    const service = factory.resolve(TOKENS.CallResolutionHypothesisService);
    const workspaceIndex = service.indexWorkspace({
      sourceFingerprint: "a".repeat(64),
      sourceIndexComplete: true,
      sourceFiles: [
        {
          filePath: "src/service.ts",
          declaredTypeFacts: serviceFile.declaredTypeFacts!,
        },
        {
          filePath: "src/other.ts",
          declaredTypeFacts: otherFile.declaredTypeFacts!,
        },
        {
          filePath: "src/service-alt.ts",
          declaredTypeFacts: incompletePeerFile.declaredTypeFacts!,
        },
        {
          filePath: "src/unrelated.ts",
          declaredTypeFacts: unrelatedFile.declaredTypeFacts!,
        },
        {
          filePath: "src/caller.ts",
          declaredTypeFacts: callerFile.declaredTypeFacts!,
        },
      ],
    });
    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex,
    });

    expect(result.generatedCandidateKeys).toHaveLength(4);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.filePath).toBe("src/service.ts");
    expect(result.filterStages).toMatchObject({
      explicitReceiverType: { inputCount: 4, outputCount: 3, applied: true },
      peerMembers: { inputCount: 3, outputCount: 2, applied: true },
      argumentShape: { inputCount: 2, outputCount: 1, applied: true },
    });
    expect(result.status).toBe("ambiguous");
    expect(result.selected).toBeNull();
    expect(result.confidence).toBeNull();
    expect(result.reason).toBe("uncalibrated-signature");
  });

  it("[happy][state-diff] captures ordered filter identities without changing decisions", async () => {
    const serviceFile = await parseFile(
      "src/service.ts",
      "export class Service { close(): void {} open(value: string): void {} }",
    );
    const otherFile = await parseFile(
      "src/other.ts",
      "export class Service { close(): void {} open(value: number, second: number): void {} }",
    );
    const peerMismatchFile = await parseFile(
      "src/peer-mismatch.ts",
      "export class Service { open(value: string): void {} }",
    );
    const privateFile = await parseFile(
      "src/private.ts",
      "export class Service { close(): void {} private open(value: string): void {} }",
    );
    const unrelatedFile = await parseFile(
      "src/unrelated.ts",
      "export class Other { open(value: string): void {} }",
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      [
        "function run(service: Service) {",
        '  service.close(); service.open("value");',
        "}",
      ].join("\n"),
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites.find(
      (call) => call.calleeName === "open",
    );
    if (!callSite) throw new Error("worker omitted the open call shape");
    const files = [
      {
        filePath: "src/service.ts",
        declaredTypeFacts: serviceFile.declaredTypeFacts!,
      },
      {
        filePath: "src/other.ts",
        declaredTypeFacts: otherFile.declaredTypeFacts!,
      },
      {
        filePath: "src/peer-mismatch.ts",
        declaredTypeFacts: peerMismatchFile.declaredTypeFacts!,
      },
      {
        filePath: "src/private.ts",
        declaredTypeFacts: privateFile.declaredTypeFacts!,
      },
      {
        filePath: "src/unrelated.ts",
        declaredTypeFacts: unrelatedFile.declaredTypeFacts!,
      },
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ];
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(service, "a".repeat(64), files);
    const request = {
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex,
    };
    const ordinaryResult = service.hypothesize(request);
    const traced = (
      service as CallResolutionHypothesisService & {
        hypothesizeWithCandidateStageTrace: (input: typeof request) => {
          result: CallResolutionHypothesisResultLike;
          candidateStageTrace: {
            beforeVisibility: readonly string[];
            afterVisibility: readonly string[];
            afterExplicitReceiverType: readonly string[];
            afterPeerMembers: readonly string[];
            afterArgumentShape: readonly string[];
            beforeMaxCandidates: readonly string[];
            afterMaxCandidates: readonly string[];
          };
        };
      }
    ).hypothesizeWithCandidateStageTrace(request);
    const parsedFiles = [
      { filePath: "src/service.ts", data: serviceFile },
      { filePath: "src/other.ts", data: otherFile },
      { filePath: "src/peer-mismatch.ts", data: peerMismatchFile },
      { filePath: "src/private.ts", data: privateFile },
      { filePath: "src/unrelated.ts", data: unrelatedFile },
    ];
    const serviceKey = parsedMemberTargetKey(
      parsedFiles,
      "src/service.ts",
      "Service",
      "open",
    );
    const otherKey = parsedMemberTargetKey(
      parsedFiles,
      "src/other.ts",
      "Service",
      "open",
    );
    const peerMismatchKey = parsedMemberTargetKey(
      parsedFiles,
      "src/peer-mismatch.ts",
      "Service",
      "open",
    );
    const privateKey = parsedMemberTargetKey(
      parsedFiles,
      "src/private.ts",
      "Service",
      "open",
    );
    const unrelatedKey = parsedMemberTargetKey(
      parsedFiles,
      "src/unrelated.ts",
      "Other",
      "open",
    );
    const generated = ordinaryResult.generatedCandidateKeys;

    expect(traced.result).toEqual(ordinaryResult);
    expect([...traced.candidateStageTrace.beforeVisibility].sort()).toEqual(
      [...generated].sort(),
    );
    expect(traced.candidateStageTrace.afterVisibility).toEqual(
      traced.candidateStageTrace.beforeVisibility.filter(
        (targetKey) => targetKey !== privateKey,
      ),
    );
    expect(traced.candidateStageTrace.afterExplicitReceiverType).toEqual(
      traced.candidateStageTrace.afterVisibility.filter((targetKey) =>
        [serviceKey, otherKey, peerMismatchKey].includes(targetKey),
      ),
    );
    expect(traced.candidateStageTrace.afterPeerMembers).toEqual(
      traced.candidateStageTrace.afterExplicitReceiverType.filter((targetKey) =>
        [serviceKey, otherKey].includes(targetKey),
      ),
    );
    expect(traced.candidateStageTrace.afterArgumentShape).toEqual([serviceKey]);
    expect(traced.candidateStageTrace.beforeMaxCandidates).toEqual([
      serviceKey,
    ]);
    expect(traced.candidateStageTrace.afterMaxCandidates).toEqual([serviceKey]);
    expect(generated).toContain(unrelatedKey);
    expect(ordinaryResult.filterStages).toMatchObject({
      visibility: { inputCount: 5, outputCount: 4, applied: true },
      explicitReceiverType: { inputCount: 4, outputCount: 3, applied: true },
      peerMembers: { inputCount: 3, outputCount: 2, applied: true },
      argumentShape: { inputCount: 2, outputCount: 1, applied: true },
    });
  });

  it("[happy][state-diff] records exact identities before and after the candidate cap", async () => {
    const targetFiles = await Promise.all(
      ["Alpha", "Beta", "Gamma"].map(async (name) => ({
        name,
        data: await parseFile(
          `src/${name}.ts`,
          `export class ${name} { open(): void {} }`,
        ),
      })),
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run(target: unknown) { target.open(); }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    if (!callSite) throw new Error("worker omitted the open call shape");
    const service = new CallResolutionHypothesisService({ maxCandidates: 1 });
    const workspaceIndex = indexWorkspace(service, "b".repeat(64), [
      ...targetFiles.map(({ name, data }) => ({
        filePath: `src/${name}.ts`,
        declaredTypeFacts: data.declaredTypeFacts!,
      })),
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ]);
    const request = {
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex,
    };
    const ordinaryResult = service.hypothesize(request);
    const traced = (
      service as CallResolutionHypothesisService & {
        hypothesizeWithCandidateStageTrace: (input: typeof request) => {
          result: CallResolutionHypothesisResultLike;
          candidateStageTrace: {
            beforeVisibility: readonly string[];
            afterArgumentShape: readonly string[];
            beforeMaxCandidates: readonly string[];
            afterMaxCandidates: readonly string[];
          };
        };
      }
    ).hypothesizeWithCandidateStageTrace(request);

    expect(traced.result).toEqual(ordinaryResult);
    expect([...traced.candidateStageTrace.beforeVisibility].sort()).toEqual(
      [...ordinaryResult.generatedCandidateKeys].sort(),
    );
    expect(traced.candidateStageTrace.beforeMaxCandidates).toEqual(
      traced.candidateStageTrace.afterArgumentShape,
    );
    expect(traced.candidateStageTrace.beforeMaxCandidates).toHaveLength(3);
    expect(traced.candidateStageTrace.afterMaxCandidates).toEqual(
      ordinaryResult.candidates.map(({ targetKey }) => targetKey),
    );
    expect(traced.candidateStageTrace.afterMaxCandidates).toHaveLength(1);
    expect(ordinaryResult.truncated).toBe(true);
    expect(ordinaryResult.reason).toBe("candidate-list-truncated");
  });

  it("[invalid-input] preserves recall proposals but fails closed for incomplete inventories", async () => {
    expect(
      () =>
        new CallResolutionHypothesisService({
          minimumConfidenceLowerBound: Number.NaN,
        }),
    ).toThrowError(
      expect.objectContaining({ code: ErrorCodes.SEMANTIC_INVALID_REQUEST }),
    );
    const knownFile = await parseFile(
      "src/known.ts",
      "export class Known { open(): void {} }",
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run(service: Missing) { service.open(); }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    expect(callSite?.calleeName).toBe("open");
    if (!callSite) throw new Error("worker omitted the call shape");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(
      service,
      "b".repeat(64),
      [
        {
          filePath: "src/known.ts",
          declaredTypeFacts: knownFile.declaredTypeFacts!,
        },
        {
          filePath: "src/caller.ts",
          declaredTypeFacts: callerFile.declaredTypeFacts!,
        },
      ],
      false,
    );
    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex,
    });

    expect(result.generatedCandidateKeys).toHaveLength(1);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidateSetComplete).toBe(false);
    expect(result.status).toBe("ambiguous");
    expect(result.selected).toBeNull();
    expect(result.reason).toBe("uncalibrated-signature");
  });

  it("[error-handling] rejects private members outside their declaring type", async () => {
    const privateFile = await parseFile(
      "src/private.ts",
      "export class PrivateService { private open(): void {} }",
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run(service: PrivateService) { service.open(); }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    expect(callSite?.calleeName).toBe("open");
    if (!callSite) throw new Error("worker omitted the call shape");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(service, "c".repeat(64), [
      {
        filePath: "src/private.ts",
        declaredTypeFacts: privateFile.declaredTypeFacts!,
      },
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ]);
    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex,
    });

    expect(result.generatedCandidateKeys).toHaveLength(1);
    expect(result.candidates).toHaveLength(0);
    expect(result.filterStages.visibility).toMatchObject({
      applied: true,
      outputCount: 0,
    });
    expect(result.status).toBe("ambiguous");
    expect(result.reason).toBe("no-supported-candidates");
  });

  it("[stress] truncates display proposals without truncating recall candidates", async () => {
    const parsed = await Promise.all(
      ["Alpha", "Beta", "Gamma"].map((name) =>
        parseFile(`src/${name}.ts`, `export class ${name} { open(): void {} }`),
      ),
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run(service: unknown) { service.open(); }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    expect(callSite?.calleeName).toBe("open");
    if (!callSite) throw new Error("worker omitted the call shape");
    const service = new CallResolutionHypothesisService({ maxCandidates: 1 });
    const workspaceIndex = indexWorkspace(service, "d".repeat(64), [
      ...parsed.map((file, index) => ({
        filePath: `src/${["Alpha", "Beta", "Gamma"][index]}.ts`,
        declaredTypeFacts: file.declaredTypeFacts!,
      })),
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ]);
    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex,
    });

    expect(result.generatedCandidateKeys).toHaveLength(3);
    expect(result.candidates).toHaveLength(1);
    expect(result.truncated).toBe(true);
    expect(result.selected).toBeNull();
    expect(result.reason).toBe("candidate-list-truncated");
  });

  it("[state-diff] separates per-site feature hashes from reusable rule patterns", async () => {
    const source = await parseFile(
      "src/caller.ts",
      "function run(service: Service) { service.open(); }",
    );
    const changed = await parseFile(
      "src/caller.ts",
      "function run(service: Other) { service.open(); }",
    );
    const firstCall = source.callSiteShapeFacts?.callSites[0];
    const changedCall = changed.callSiteShapeFacts?.callSites[0];
    expect(firstCall?.calleeName).toBe("open");
    expect(changedCall?.calleeName).toBe("open");
    if (!firstCall || !changedCall)
      throw new Error("worker omitted a call shape");
    const service = new CallResolutionHypothesisService();
    const firstIndex = indexWorkspace(service, "e".repeat(64), [
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: source.declaredTypeFacts!,
      },
    ]);
    const changedIndex = indexWorkspace(service, "e".repeat(64), [
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: changed.declaredTypeFacts!,
      },
    ]);
    const firstResult = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite: firstCall,
      workspaceIndex: firstIndex,
    });
    const changedResult = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite: changedCall,
      workspaceIndex: changedIndex,
    });

    expect(firstResult.featureInputHash).not.toBe(
      changedResult.featureInputHash,
    );
    expect(firstResult.ruleSignature).toBe(changedResult.ruleSignature);
    expect(firstResult.configurationHash).toMatch(/^[a-f0-9]{64}$/);
    expect(firstResult.sourceFingerprint).not.toBe(
      changedResult.sourceFingerprint,
    );
    expect(firstResult.status).toBe("ambiguous");
    expect(changedResult.status).toBe("ambiguous");
  });

  it("[state-diff] freezes indexed facts and rejects a handle from another service", async () => {
    const targetFile = await parseFile(
      "src/target.ts",
      "export class Target { open(): void {} }",
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run(target: Target) { target.open(); }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    expect(callSite).toMatchObject({ calleeName: "open" });
    if (!callSite) throw new Error("worker omitted the call shape");
    const files = [
      {
        filePath: "src/target.ts",
        declaredTypeFacts: targetFile.declaredTypeFacts!,
      },
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ];
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(service, "f".repeat(64), files);
    const before = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex,
    });
    expect(() =>
      (targetFile.declaredTypeFacts!.facts as unknown[]).push({
        malformed: true,
      }),
    ).toThrow(TypeError);
    expect(() =>
      files.push({
        filePath: "src/injected.ts",
        declaredTypeFacts: targetFile.declaredTypeFacts!,
      }),
    ).toThrow(TypeError);
    const after = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex,
    });

    expect(after.featureInputHash).toBe(before.featureInputHash);
    expect(after.generatedCandidateKeys).toEqual(before.generatedCandidateKeys);
    expect(() =>
      new CallResolutionHypothesisService().hypothesize({
        callerFilePath: "src/caller.ts",
        callSite,
        workspaceIndex,
      }),
    ).toThrowError(
      expect.objectContaining({ code: ErrorCodes.SEMANTIC_INVALID_REQUEST }),
    );
  });

  it("[positive] accepts a hash-valid calibration record that meets support and macro gates", async () => {
    const targetFile = await parseFile(
      "src/target.ts",
      "export class Target { open(): void {} }",
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run(target: Target) { target.open(); }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    expect(callSite).toBeDefined();
    if (!callSite) throw new Error("worker omitted the call shape");
    const files = [
      {
        filePath: "src/target.ts",
        declaredTypeFacts: targetFile.declaredTypeFacts!,
      },
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ];
    const calibrationBuilder = new CallResolutionHypothesisService();
    const builderIndex = indexWorkspace(
      calibrationBuilder,
      "1".repeat(64),
      files,
    );
    const baseline = calibrationBuilder.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex: builderIndex,
    });
    const record = makeCalibrationRecord(baseline);
    const service = new CallResolutionHypothesisService({
      calibrationRecords: [record],
    });
    const workspaceIndex = indexWorkspace(service, "1".repeat(64), files);
    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex,
    });

    expect(result.status).toBe("likely");
    expect(result.selected?.owner.name).toBe("Target");
    expect(result.confidence).toBe(record.confidenceLowerBound);
    expect(Number.isFinite(result.confidence)).toBe(true);
    expect(result.reason).toBe("calibrated-likely");
  });

  it("[positive] allows calibrated likely selection with an incomplete inventory while strict proof abstains", async () => {
    const targetFile = await parseFile(
      "src/target.ts",
      "export class Target { open(): void {} }",
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run(target: Target) { target.open(); }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    expect(callSite).toBeDefined();
    if (!callSite) throw new Error("worker omitted the call shape");
    const files = [
      {
        filePath: "src/target.ts",
        declaredTypeFacts: targetFile.declaredTypeFacts!,
      },
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ];
    const calibrationBuilder = new CallResolutionHypothesisService();
    const builderIndex = indexWorkspace(
      calibrationBuilder,
      "6".repeat(64),
      files,
      false,
    );
    const baseline = calibrationBuilder.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex: builderIndex,
    });
    expect(baseline.candidateSetComplete).toBe(false);
    const record = makeCalibrationRecord(baseline);
    const service = new CallResolutionHypothesisService({
      calibrationRecords: [record],
    });
    const workspaceIndex = indexWorkspace(
      service,
      "6".repeat(64),
      files,
      false,
    );
    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex,
    });

    expect(result.candidateSetComplete).toBe(false);
    expect(result.status).toBe("likely");
    expect(result.selected?.owner.name).toBe("Target");
    expect(result.confidence).toBe(record.confidenceLowerBound);
    expect(result.reason).toBe("calibrated-likely");
    expect(result.strictProof).toMatchObject({
      status: "abstained",
      targetKey: null,
    });
  });

  it("[negative] rejects bad calibration hash, support, macro, ties, truncation, and incomplete input", async () => {
    const targetFile = await parseFile(
      "src/target.ts",
      "export class Target { open(): void {} }",
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run(target: Target) { target.open(); }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    expect(callSite).toBeDefined();
    if (!callSite) throw new Error("worker omitted the call shape");
    const oneCandidateFiles = [
      {
        filePath: "src/target.ts",
        declaredTypeFacts: targetFile.declaredTypeFacts!,
      },
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ];
    const baselineService = new CallResolutionHypothesisService();
    const baselineIndex = indexWorkspace(
      baselineService,
      "2".repeat(64),
      oneCandidateFiles,
    );
    const baseline = baselineService.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex: baselineIndex,
    });
    const valid = makeCalibrationRecord(baseline);
    const invalidCases = [
      {
        name: "previous generator version",
        record: makeCalibrationRecord(baseline, {
          candidateGeneratorVersion: "declared-member-hypothesis-v4",
        }),
      },
      {
        name: "tampered hash",
        record: { ...valid, calibrationRecordHash: "0".repeat(64) },
      },
      {
        name: "non-finite confidence",
        record: makeCalibrationRecord(baseline, {
          confidenceLowerBound: Number.NaN,
        }),
      },
      {
        name: "support mismatch",
        record: makeCalibrationRecord(baseline, {
          minimumIndependentGroups: 99,
        }),
      },
      {
        name: "family macro below target",
        record: makeCalibrationRecord(baseline, {
          familyMetrics: [
            {
              family: "seen-family",
              eligibleSiteCount: 100,
              top1Accuracy: 0.89,
            },
          ],
        }),
      },
    ];
    for (const invalidCase of invalidCases) {
      const service = new CallResolutionHypothesisService({
        calibrationRecords: [invalidCase.record],
      });
      const workspaceIndex = indexWorkspace(
        service,
        "2".repeat(64),
        oneCandidateFiles,
      );
      const result = service.hypothesize({
        callerFilePath: "src/caller.ts",
        callSite,
        workspaceIndex,
      });
      expect(result.status, invalidCase.name).toBe("ambiguous");
      expect(result.confidence, invalidCase.name).toBeNull();
      expect(result.reason, invalidCase.name).toBe("calibration-rejected");
    }

    const multipleFile = await parseFile(
      "src/other.ts",
      "export class Other { open(): void {} }",
    );
    const tieCallerFile = await parseFile(
      "src/tie-caller.ts",
      "function run(target: unknown) { target.open(); }",
    );
    const tieCallSite = tieCallerFile.callSiteShapeFacts?.callSites[0];
    expect(tieCallSite).toBeDefined();
    if (!tieCallSite) throw new Error("worker omitted the tie call shape");
    const tieFiles = [
      ...oneCandidateFiles,
      {
        filePath: "src/other.ts",
        declaredTypeFacts: multipleFile.declaredTypeFacts!,
      },
      {
        filePath: "src/tie-caller.ts",
        declaredTypeFacts: tieCallerFile.declaredTypeFacts!,
      },
    ];
    const tieBuilder = new CallResolutionHypothesisService();
    const tieBuilderIndex = indexWorkspace(
      tieBuilder,
      "3".repeat(64),
      tieFiles,
    );
    const tieBaseline = tieBuilder.hypothesize({
      callerFilePath: "src/tie-caller.ts",
      callSite: tieCallSite,
      workspaceIndex: tieBuilderIndex,
    });
    const tieService = new CallResolutionHypothesisService({
      calibrationRecords: [makeCalibrationRecord(tieBaseline)],
    });
    const tieIndex = indexWorkspace(tieService, "3".repeat(64), tieFiles);
    const tied = tieService.hypothesize({
      callerFilePath: "src/tie-caller.ts",
      callSite: tieCallSite,
      workspaceIndex: tieIndex,
    });
    expect(tied.status).toBe("ambiguous");
    expect(tied.selected).toBeNull();
    expect(tied.reason).toBe("calibration-rejected");

    const truncationBuilder = new CallResolutionHypothesisService({
      maxCandidates: 1,
    });
    const truncationBuilderIndex = indexWorkspace(
      truncationBuilder,
      "3".repeat(64),
      tieFiles,
    );
    const truncationBaseline = truncationBuilder.hypothesize({
      callerFilePath: "src/tie-caller.ts",
      callSite: tieCallSite,
      workspaceIndex: truncationBuilderIndex,
    });
    const truncationService = new CallResolutionHypothesisService({
      maxCandidates: 1,
      calibrationRecords: [makeCalibrationRecord(truncationBaseline)],
    });
    const truncationIndex = indexWorkspace(
      truncationService,
      "3".repeat(64),
      tieFiles,
    );
    const truncated = truncationService.hypothesize({
      callerFilePath: "src/tie-caller.ts",
      callSite: tieCallSite,
      workspaceIndex: truncationIndex,
    });
    expect(truncated.status).toBe("ambiguous");
    expect(truncated.reason).toBe("candidate-list-truncated");

    const incompleteService = new CallResolutionHypothesisService({
      calibrationRecords: [valid],
    });
    const incompleteIndex = indexWorkspace(
      incompleteService,
      "2".repeat(64),
      oneCandidateFiles,
      false,
    );
    const incomplete = incompleteService.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex: incompleteIndex,
    });
    expect(incomplete.status).toBe("ambiguous");
    expect(incomplete.confidence).toBeNull();
    expect(incomplete.reason).toBe("uncalibrated-signature");
  });

  it("[identity] keeps static, instance, and same-name bare declarations distinct", async () => {
    const declarations = await parseFile(
      "src/declarations.ts",
      [
        "export class Service { open(): void {} static open(): void {} }",
        "export function open(): void;",
        "export function open(value: string): void;",
      ].join("\n"),
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run(service: Service) { service.open(); open(); }",
    );
    const calls = callerFile.callSiteShapeFacts?.callSites;
    expect(calls).toBeDefined();
    if (!calls) throw new Error("worker omitted call shapes");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(service, "4".repeat(64), [
      {
        filePath: "src/declarations.ts",
        declaredTypeFacts: declarations.declaredTypeFacts!,
      },
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ]);
    const memberCall = calls.find(({ calleeKind }) => calleeKind === "member");
    const bareCall = calls.find(({ calleeKind }) => calleeKind === "bare");
    expect(memberCall).toBeDefined();
    expect(bareCall).toBeDefined();
    if (!memberCall || !bareCall)
      throw new Error("worker omitted expected calls");
    const memberResult = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite: memberCall,
      workspaceIndex,
    });
    const bareResult = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite: bareCall,
      workspaceIndex,
    });

    expect(memberResult.generatedCandidateKeys).toHaveLength(2);
    expect(
      new Set(memberResult.candidates.map(({ isStatic }) => isStatic)),
    ).toEqual(new Set([false, true]));
    expect(bareResult.generatedCandidateKeys).toHaveLength(2);
    expect(new Set(bareResult.generatedCandidateKeys).size).toBe(2);
    expect(memberResult.status).toBe("ambiguous");
    expect(bareResult.status).toBe("ambiguous");
  });

  it("[negative] keeps a bare call out of the member-call shape", async () => {
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run() { open(); }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];

    expect({
      calleeName: callSite?.calleeName,
      calleeKind: callSite?.calleeKind,
      receiverText: callSite?.receiverText,
    }).toStrictEqual({
      calleeName: "open",
      calleeKind: "bare",
      receiverText: null,
    });
  });

  it("[identity] scopes heritage evidence to its source file and exact owner", async () => {
    const implemented = await parseFile(
      "src/implemented.ts",
      "export class Same implements Contract { open(): void {} }",
    );
    const unrelated = await parseFile(
      "src/unrelated.ts",
      "export class Same { open(): void {} }",
    );
    const contract = await parseFile(
      "src/contract.ts",
      "export interface Contract { open(): void }",
    );
    const callerFile = await parseFile(
      "src/caller.ts",
      "function run(value: Contract) { value.open(); }",
    );
    const callSite = callerFile.callSiteShapeFacts?.callSites[0];
    expect(callSite).toBeDefined();
    if (!callSite) throw new Error("worker omitted the call shape");
    const service = new CallResolutionHypothesisService();
    const workspaceIndex = indexWorkspace(service, "5".repeat(64), [
      {
        filePath: "src/implemented.ts",
        declaredTypeFacts: implemented.declaredTypeFacts!,
      },
      {
        filePath: "src/unrelated.ts",
        declaredTypeFacts: unrelated.declaredTypeFacts!,
      },
      {
        filePath: "src/contract.ts",
        declaredTypeFacts: contract.declaredTypeFacts!,
      },
      {
        filePath: "src/caller.ts",
        declaredTypeFacts: callerFile.declaredTypeFacts!,
      },
    ]);
    const result = service.hypothesize({
      callerFilePath: "src/caller.ts",
      callSite,
      workspaceIndex,
    });

    expect(result.filterStages.explicitReceiverType.outputCount).toBe(2);
    expect(result.candidates.map(({ filePath }) => filePath)).toContain(
      "src/implemented.ts",
    );
    expect(result.candidates.map(({ filePath }) => filePath)).toContain(
      "src/contract.ts",
    );
    expect(result.candidates.map(({ filePath }) => filePath)).not.toContain(
      "src/unrelated.ts",
    );
  });

  it("[stress] proving every call in a file does not hash the file again for each call (#623)", async () => {
    const callCount = 200;
    const original = crypto.createHash;
    let hashes = 0;
    crypto.createHash = ((...args: Parameters<typeof original>) => {
      hashes++;
      return original(...args);
    }) as typeof original;
    syncBuiltinESMExports();
    try {
      const outcomes = await hypothesizeAllNamedCallsFromSources(
        [
          { filePath: "src/target.ts", code: "export function run(): void {}" },
          {
            filePath: "src/caller.ts",
            code: `import { run } from "./target.js";\n${"run();\n".repeat(callCount)}`,
          },
        ],
        "src/caller.ts",
        "run",
      );
      expect(outcomes).toHaveLength(callCount);
      expect(hashes).toBeGreaterThan(callCount);
      expect(hashes).toBeLessThan(callCount * 10);

      const [first] = outcomes;
      const before = hashes;
      expect(first?.result.featureInputHash).toMatch(/^[a-f0-9]{64}$/);
      expect(first?.result.featureInputHash).toBe(
        first?.result.featureInputHash,
      );
      expect(hashes).toBe(before + 1);
    } finally {
      crypto.createHash = original;
      syncBuiltinESMExports();
    }
  });
});

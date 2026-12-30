import type {
  CallsProjectionCallerPolicy,
  ICallResolutionHypothesisService,
  IGraphPersister,
  ParsedAstFileResult,
} from "@workspace/contracts";
import { resolveDirectRelativeImportPath } from "../semantic/call-resolution-hypothesis-index.js";
import { simpleNewReceiverName } from "../semantic/call-resolution-q3-receiver-proof.js";
import { DEFAULT_CALLS_PROJECTION_CALLER_POLICY as DEFAULT_CALLER_POLICY } from "@workspace/contracts";
import { GraphPersisterService as Phase6GraphPersisterService } from "./phase6-graph-persister.js";
import { persistDynamicDependencyEvidence } from "../impact/dynamic-dependency-evidence.js";
function calledBindings(result: ParsedAstFileResult) {
  const names = new Set<string>();
  for (const call of result.data.callSiteShapeFacts?.callSites ?? []) {
    names.add(call.calleeName);
    const type = simpleNewReceiverName(call.receiverText);
    if (type) names.add(type);
  }
  return names;
}

function proofBindings(result: ParsedAstFileResult) {
  const facts = result.data.declaredTypeFacts;
  const names = new Set<string>();
  for (const fact of facts?.facts ?? []) names.add(fact.typeName);
  const receiver = facts?.q3ReceiverFacts;
  if (receiver) {
    for (const fact of receiver.typeAliases) names.add(fact.typeName);
    for (const fact of receiver.newReceiverBindings) names.add(fact.typeName);
  }
  for (const name of calledBindings(result)) names.add(name);
  return names;
}

/**
 * Issue #393 evidence layer around the Phase 6 graph persister.
 *
 * Confirmed static dependencies remain the Phase 6 persister's responsibility. This wrapper scans
 * TS/JS source for runtime `import(expr)` boundaries after the normal graph write completes and
 * stores their bounded/unresolved evidence separately in `docuvia_meta`. No candidate is promoted
 * to a confirmed `node_links` edge.
 */
export class GraphPersisterService implements IGraphPersister {
  private readonly base: Phase6GraphPersisterService;

  constructor(
    hypothesisService?: ICallResolutionHypothesisService,
    callerPolicy: CallsProjectionCallerPolicy = DEFAULT_CALLER_POLICY,
  ) {
    this.base = new Phase6GraphPersisterService(
      hypothesisService,
      callerPolicy,
    );
  }

  readonly proofInventoryKeyPrefix =
    Phase6GraphPersisterService.proofInventoryKeyPrefix;

  public proofDependencies(
    result: ParsedAstFileResult,
    paths: readonly string[],
  ): string[] {
    const names = proofBindings(result);
    // `import { x } from "./impl"; export { x }` passes x on under the name of the import.
    for (const item of result.data.reexports ?? []) {
      if ("localName" in item && item.localName) names.add(item.localName);
    }
    const routes = [
      ...result.data.imports.filter(
        (item) => item.viaReexport || names.has(item.localName),
      ),
      ...(result.data.reexports ?? []),
    ];
    return routes.flatMap((route) => {
      if (!("modulePath" in route)) return [];
      const target = resolveDirectRelativeImportPath(
        result.file,
        route.modulePath,
        paths,
        true,
      );
      return target ? [target] : [];
    });
  }

  public async persist(
    input: Parameters<IGraphPersister["persist"]>[0],
  ): Promise<Awaited<ReturnType<Phase6GraphPersisterService["persist"]>>> {
    const result = await this.base.persist(input);
    await input.store.withWriteLock(() =>
      input.store.withTransaction(() => {
        persistDynamicDependencyEvidence(
          input.store,
          input.workspaceRoot,
          input.projectId,
          input.parsedResults,
        );
      }),
    );
    return result;
  }
}

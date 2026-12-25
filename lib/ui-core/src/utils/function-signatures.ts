import type { IAstProcessor, ParsedAstFileResult } from "@workspace/contracts";

export interface FunctionSignature {
  /** `Container.name(parameters)`. */
  signature: string;
  startRow: number;
  endRow: number;
}

/**
 * The functions of one version of a file, or `null` when it could not be parsed. Only functions
 * whose parameters are known count, because a name alone does not say what is offered.
 */
export async function readFunctionSignatures(
  parser: IAstProcessor,
  workspaceRoot: string,
  file: string,
  code: string,
): Promise<FunctionSignature[] | null> {
  let parsed: ParsedAstFileResult[];
  try {
    ({ parsed } = await parser.processFiles(workspaceRoot, [
      { file, hash: "", code },
    ]));
  } catch {
    // Extra knowledge about a decision; losing it must not lose the decision.
    return null;
  }
  if (parsed.length === 0) return null;
  return parsed[0].data.functions.flatMap(
    ({ name, containerName, parameters, startLine, endLine }) =>
      parameters === undefined ||
      !/^[\p{ID_Start}$_#][\p{ID_Continue}$]*$/u.test(name) ||
      name === "anonymous"
        ? []
        : [
            {
              signature: `${containerName ? `${containerName}.` : ""}${name}${parameters}`,
              startRow: startLine,
              endRow: endLine,
            },
          ],
  );
}

/** Signatures of the functions that share at least one row with the region. */
export function signaturesTouching(
  functions: FunctionSignature[],
  { startRow, endRow }: { startRow: number; endRow: number },
): string[] {
  return functions
    .filter((f) => f.startRow <= endRow && f.endRow >= startRow)
    .map((f) => f.signature);
}

import { docuviaFactory, TOKENS } from "@workspace/contracts";

/** Submodules that are not checked out, so the graph cannot contain their files (#626). */
export async function listMissingSubmodules(
  workspaceRoot: string,
): Promise<string[]> {
  try {
    if (!docuviaFactory.has(TOKENS.GitProvider)) return [];
    const git = docuviaFactory.resolve(TOKENS.GitProvider);
    return (await git.listMissingSubmodules?.(workspaceRoot)) ?? [];
  } catch {
    return [];
  }
}

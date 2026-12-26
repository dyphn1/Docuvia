import crypto from "node:crypto";
import { docuviaMemory, MemoryKeys } from "@workspace/contracts";
import {
  ConflictKinds,
  docuviaApi,
  type DocumentConflict,
} from "@workspace/ui-core";
import { z } from "zod";
import "../registration.js";
import { CLI_ERROR_MESSAGES } from "../constants/cli-errors.js";
import { ui } from "../ui/wizard.js";
import { renderConflictsHtml } from "../utils/render-conflicts-html.js";

const QuoteSchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  text: z.string().min(1),
});
const ConflictsSchema = z.object({
  conflicts: z.array(
    z.object({
      topic: z.string().min(1),
      kind: z.nativeEnum(ConflictKinds),
      a: QuoteSchema,
      b: QuoteSchema,
      note: z.string().optional(),
    }),
  ),
});

function parseConflicts(text: string): DocumentConflict[] {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch (error: unknown) {
    throw new Error(
      CLI_ERROR_MESSAGES.CONFLICTS_INVALID((error as Error).message),
    );
  }
  const parsed = ConflictsSchema.safeParse(payload);
  if (parsed.success) return parsed.data.conflicts;
  const [issue] = parsed.error.issues;
  throw new Error(
    CLI_ERROR_MESSAGES.CONFLICTS_INVALID(
      `${issue.path.join(".")}: ${issue.message}`,
    ),
  );
}

/** `doctor --conflicts=<file>`: prints one page on which a person settles each contradiction. */
export async function conflictsCommand(
  workspaceRoot: string,
  text: string,
): Promise<void> {
  const conflicts = parseConflicts(text);
  const scopeId = crypto.randomUUID();
  docuviaMemory.createScope(scopeId);
  docuviaMemory.set(scopeId, MemoryKeys.WORKSPACE_ROOT, workspaceRoot);
  try {
    ui.log(
      renderConflictsHtml(await docuviaApi.checkConflicts(scopeId, conflicts)),
    );
  } finally {
    docuviaMemory.deleteScope(scopeId);
  }
}

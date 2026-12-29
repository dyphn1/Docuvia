import path from "node:path";
import { readTextFile } from "../../utils/read-text-file.js";
import { CLI_FLAGS } from "../../constants/cli-flags.js";
import crypto from "node:crypto";
import { z } from "zod";
import { docuviaMemory, MemoryKeys } from "@workspace/contracts";
import { docuviaApi } from "@workspace/ui-core";
import type { McpTool } from "./types.js";
import { withErrorHandling } from "./wrapper.js";
import { mcpWorkspaceRoot } from "../workspace-root.js";
import { MCP_TOOL_MESSAGES } from "./messages.js";
import { MCP_CONTENT_TYPE_TEXT } from "../constants.js";
import { createPinoBackedLogger } from "../../logging/create-logger.js";

const DetectChangesToolInputSchema = z
  .object({
    baseRef: z.string().min(1).optional(),
    head: z.string().min(1).optional(),
    intent: z.string().min(1).optional(),
  })
  .strict();

const DOCUVIA_DETECT_CHANGES_TOOL_NAME = "docuvia_detect_changes";

export const detectChangesTool: McpTool = {
  definition: {
    name: DOCUVIA_DETECT_CHANGES_TOOL_NAME,
    description: MCP_TOOL_MESSAGES.DETECT_CHANGES_TOOL_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        head: {
          type: "string",
          description:
            "Review committed changes up to this ref. Requires baseRef and must match the checked-out HEAD.",
        },
        intent: {
          type: "string",
          description:
            "Path to the issue or plan text file, relative to the workspace or absolute, as for review --intent.",
        },
        baseRef: {
          type: "string",
          description:
            "Git ref to diff against (branch name, tag, or SHA). Without it, the tool reviews the working tree, new files included.",
        },
      },
    },
  },
  handler: withErrorHandling(
    MCP_TOOL_MESSAGES.ERROR_DETECTING_CHANGES,
    async (args) => {
      const input = DetectChangesToolInputSchema.parse(args ?? {});

      const scopeId = crypto.randomUUID();
      const logger = createPinoBackedLogger();
      const workspaceRoot = mcpWorkspaceRoot();
      const request = input.intent
        ? readTextFile(
            path.resolve(workspaceRoot, input.intent),
            CLI_FLAGS.INTENT.slice(0, -1),
          )
        : undefined;
      docuviaMemory.createScope(scopeId);
      docuviaMemory.set(scopeId, MemoryKeys.WORKSPACE_ROOT, workspaceRoot);
      if (input.head)
        docuviaMemory.set(scopeId, MemoryKeys.HEAD_REF, input.head);
      if (request !== undefined)
        docuviaMemory.set(scopeId, MemoryKeys.REQUEST, request);
      if (input.baseRef) {
        docuviaMemory.set(scopeId, MemoryKeys.BASE_REF, input.baseRef);
      }

      try {
        // Mirrors the CLI `review --format=json` contract: the structured ChangeDetectionResult
        // verbatim, so both surfaces share one machine-readable shape.
        const result = await docuviaApi.review(scopeId, logger);
        return {
          content: [
            {
              type: MCP_CONTENT_TYPE_TEXT,
              text: JSON.stringify(result, null, 2),
            },
            {
              type: MCP_CONTENT_TYPE_TEXT,
              text: MCP_TOOL_MESSAGES.REVIEW_NEXT_STEP_HINT,
            },
          ],
        };
      } finally {
        docuviaMemory.deleteScope(scopeId);
      }
    },
  ),
};

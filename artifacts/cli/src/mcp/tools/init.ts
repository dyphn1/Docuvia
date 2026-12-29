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
import { withInitCommandLock } from "../../utils/init-command-lock.js";

/** Boundary validation (design-spirit.md #4) — `docuvia_init` takes no arguments today, but every MCP tool input is parsed regardless so a future field addition can't silently skip validation. */
const InitToolInputSchema = z.object({}).strict();

const DOCUVIA_INIT_TOOL_NAME = "docuvia_init";
const PLATFORM_NOTICE =
  "No platform integration is installed by this tool. Run docuvia init to install integrations.";
const DOCUVIA_INIT_TOOL_DESCRIPTION = `Initialize the local graph and Git hooks. ${PLATFORM_NOTICE}`;
const JSON_SCHEMA_TYPE_OBJECT = "object";

export const initTool: McpTool = {
  definition: {
    name: DOCUVIA_INIT_TOOL_NAME,
    description: DOCUVIA_INIT_TOOL_DESCRIPTION,
    inputSchema: {
      type: JSON_SCHEMA_TYPE_OBJECT,
      properties: {},
    },
  },
  handler: withErrorHandling(
    MCP_TOOL_MESSAGES.ERROR_INITIALIZING,
    async (args) => {
      InitToolInputSchema.parse(args ?? {});

      const scopeId = crypto.randomUUID();
      const logger = createPinoBackedLogger();
      const workspaceRoot = mcpWorkspaceRoot();
      docuviaMemory.createScope(scopeId);
      docuviaMemory.set(scopeId, MemoryKeys.WORKSPACE_ROOT, workspaceRoot);

      try {
        const result = await withInitCommandLock(workspaceRoot, () =>
          docuviaApi.init(scopeId, logger),
        );
        return {
          content: [
            {
              type: MCP_CONTENT_TYPE_TEXT,
              text: `${result.message}\n${PLATFORM_NOTICE}`,
            },
          ],
        };
      } finally {
        docuviaMemory.deleteScope(scopeId);
      }
    },
  ),
};

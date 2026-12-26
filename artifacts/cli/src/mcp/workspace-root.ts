import fs from "node:fs";
import process from "node:process";
import { DocuviaError, ErrorCodes } from "@workspace/contracts";
import { DOCUVIA_WORKSPACE_ROOT_ENV_VAR } from "../constants/init-templates.js";
import { MCP_TOOL_MESSAGES } from "./tools/messages.js";

/**
 * The project the tools answer for. A client such as Claude Desktop starts the server in a folder
 * of its own and names the project in the environment, the way `init` tells the user to (#695).
 */
export function mcpWorkspaceRoot(): string {
  const named = process.env[DOCUVIA_WORKSPACE_ROOT_ENV_VAR]?.trim();
  if (!named) return process.cwd();
  if (fs.statSync(named, { throwIfNoEntry: false })?.isDirectory()) {
    return named;
  }
  throw new DocuviaError(
    ErrorCodes.INVALID_INPUT,
    MCP_TOOL_MESSAGES.WORKSPACE_ROOT_MISSING(
      DOCUVIA_WORKSPACE_ROOT_ENV_VAR,
      named,
    ),
  );
}

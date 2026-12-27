import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import "../registration.js";
import { allTools, toolDefinitions } from "./tools/index.js";
import { createPinoBackedLogger } from "../logging/create-logger.js";
import {
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  MCP_SERVER_INSTRUCTIONS,
  MCP_SERVER_READY_MESSAGE,
  MCP_TOOL_NOT_FOUND_MESSAGE,
} from "./constants.js";

export async function runMcpServer() {
  const server = new Server(
    {
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
      instructions: MCP_SERVER_INSTRUCTIONS,
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: toolDefinitions,
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    if (Object.hasOwn(allTools, name)) {
      return allTools[name].handler(args);
    }

    throw new Error(MCP_TOOL_NOT_FOUND_MESSAGE(name));
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  const logger = createPinoBackedLogger();
  logger.info(MCP_SERVER_READY_MESSAGE);
}

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../support/sandbox.js";

/** The unit tests of the tools call their handlers directly; only this one starts the server. */
describe("docuvia mcp, over stdio", () => {
  let sandbox: TestSandbox;
  let client: Client;

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({
      initGit: true,
      files: { "src/greet.ts": "export function greet() {}\n" },
    });
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-m", "initial"]);
    await sandbox.runCli(["init", "--platform="]);
    client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          resolve(__dirname, "../../node_modules/tsx/dist/cli.mjs"),
          resolve(__dirname, "../../src/cli.ts"),
          "mcp",
        ],
        cwd: sandbox.dir,
        stderr: "ignore",
      }),
    );
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  afterEach(async () => {
    await client.close();
    await sandbox.teardown();
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy] lists its tools and answers a call from the graph",
    async () => {
      const { tools } = await client.listTools();
      expect(tools.map(({ name }) => name).sort()).toEqual([
        "docuvia_apply_decision",
        "docuvia_detect_changes",
        "docuvia_impact",
        "docuvia_init",
        "docuvia_query",
        "docuvia_status",
      ]);

      const answer = await client.callTool({
        name: "docuvia_query",
        arguments: { target: "greet" },
      });
      expect(JSON.stringify(answer.content)).toContain("src/greet.ts");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each(["docuvia_nothing", "toString"])(
    "[invalid-input] says that the tool %s does not exist",
    async (name) => {
      await expect(client.callTool({ name, arguments: {} })).rejects.toThrow(
        /not found/i,
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

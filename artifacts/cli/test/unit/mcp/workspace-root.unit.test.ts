import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { docuviaMemory, MemoryKeys } from "@workspace/contracts";
import "../../../src/registration.js";
import { mcpWorkspaceRoot } from "../../../src/mcp/workspace-root.js";
import { applyDecisionTool } from "../../../src/mcp/tools/apply-decision.js";
import { detectChangesTool } from "../../../src/mcp/tools/detect-changes.js";
import { impactTool } from "../../../src/mcp/tools/impact.js";
import { initTool } from "../../../src/mcp/tools/init.js";
import { queryTool } from "../../../src/mcp/tools/query.js";
import { statusTool } from "../../../src/mcp/tools/status.js";

/** Every workflow only reports which project it was asked about. */
const asked = vi.hoisted(() => [] as unknown[]);
vi.mock("@workspace/ui-core", () => ({
  docuviaApi: new Proxy(
    {},
    {
      get: () => async (scopeId: string) => {
        asked.push(docuviaMemory.get(scopeId, MemoryKeys.WORKSPACE_ROOT));
        throw new Error("asked");
      },
    },
  ),
}));

const VARIABLE = "DOCUVIA_WORKSPACE_ROOT";
const decision = {
  title: "t",
  content: "c",
  nodeType: "decision",
  confidence: 0.9,
};
const TOOLS = [
  [statusTool, {}],
  [queryTool, { target: "x" }],
  [impactTool, { target: "x" }],
  [detectChangesTool, {}],
  [initTool, {}],
  [applyDecisionTool, { targetPath: "a.ts", decisions: [decision] }],
] as const;

describe("mcpWorkspaceRoot() (#695)", () => {
  let project: string;

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-root-"));
    asked.length = 0;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(project, { recursive: true, force: true });
  });

  it.each(TOOLS)(
    "[happy] a tool answers for the project named in the environment ($definition.name)",
    async (tool, args) => {
      vi.stubEnv(VARIABLE, project);
      await tool.handler(args);
      expect(asked).toEqual([project]);
    },
  );

  it.each(["", "  "])(
    "[boundary] uses the current folder when nothing is named (%j)",
    (value) => {
      vi.stubEnv(VARIABLE, value);
      expect(mcpWorkspaceRoot()).toBe(process.cwd());
    },
  );

  it("[error-handling] reports a folder that does not exist instead of an empty graph", async () => {
    const missing = path.join(project, "gone");
    vi.stubEnv(VARIABLE, missing);
    const answer = await statusTool.handler({});
    expect(answer.isError).toBe(true);
    expect(answer.content[0].text).toContain(missing);
    expect(asked).toEqual([]);
  });

  it("[invalid-input] rejects a file", () => {
    const file = path.join(project, "file");
    fs.writeFileSync(file, "");
    vi.stubEnv(VARIABLE, file);
    expect(() => mcpWorkspaceRoot()).toThrow(file);
  });
});

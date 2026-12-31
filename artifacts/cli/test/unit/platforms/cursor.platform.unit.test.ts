import { describe, it, expect, vi, beforeEach } from "vitest";
import { CursorPlatform } from "../../../src/platforms/cursor.platform.js";
import * as fs from "fs/promises";
import * as path from "path";
import { ui } from "../../../src/ui/wizard.js";

import {
  HOOK_MATCHER,
  HOOKS_JSON,
  OLD_HOOK_MATCHER,
} from "../../../src/constants/init-templates.js";

const missing = () => Object.assign(new Error("ENOENT"), { code: "ENOENT" });

function stockHooksJson(matcher: string): string {
  const current = HOOKS_JSON.replace(
    /\$\{HOOKS_DIR\}/g,
    "${CURSOR_PLUGIN_ROOT}/hooks",
  ).replace(".js", ".cjs");
  return matcher === OLD_HOOK_MATCHER
    ? current.replaceAll('\\"', "").replace(HOOK_MATCHER, matcher)
    : current.replace(HOOK_MATCHER, matcher);
}

vi.mock("fs/promises");
vi.mock("../../../src/ui/wizard.js", () => ({
  ui: {
    success: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock("../../../src/utils/fs-utils.js", async (original) => ({
  ...(await original<typeof import("../../../src/utils/fs-utils.js")>()),
  writeOrAppend: vi.fn(),
  removeBlock: vi.fn(),
}));

describe("CursorPlatform", () => {
  let platform: CursorPlatform;

  beforeEach(() => {
    vi.clearAllMocks();
    platform = new CursorPlatform();
  });

  describe("installHooks", () => {
    it("creates directories and files for cursor hooks", async () => {
      vi.mocked(fs.mkdir).mockResolvedValue(undefined);
      vi.mocked(fs.writeFile).mockResolvedValue(undefined);
      vi.mocked(fs.readFile).mockResolvedValue(
        JSON.stringify({ mcpServers: {} }),
      );

      await platform.installHooks("/workspace");

      expect(fs.mkdir).toHaveBeenCalledWith(
        path.join("/workspace", ".cursor", "hooks"),
        { recursive: true },
      );
      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join("/workspace", ".cursor", "hooks", "docuvia-hook.cjs"),
        expect.any(String),
        { mode: 0o755 },
      );
    });

    it("[state-diff] updates the hooks.json of a version before #647", async () => {
      vi.mocked(fs.mkdir).mockResolvedValue(undefined);
      vi.mocked(fs.writeFile).mockResolvedValue(undefined);
      vi.mocked(fs.readFile).mockResolvedValue(
        stockHooksJson(OLD_HOOK_MATCHER),
      );

      await platform.installHooks("/workspace");

      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join("/workspace", ".cursor", "hooks", "hooks.json"),
        stockHooksJson(HOOK_MATCHER),
      );
    });

    it("configures MCP server successfully", async () => {
      vi.mocked(fs.mkdir).mockResolvedValue(undefined);
      vi.mocked(fs.writeFile).mockResolvedValue(undefined);
      vi.mocked(fs.readFile).mockResolvedValue(
        JSON.stringify({ mcpServers: {} }),
      );

      await platform.installHooks("/workspace");

      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join("/workspace", ".cursor", "mcp.json"),
        expect.stringContaining("docuvia"),
      );
      expect(ui.success).toHaveBeenCalled();
    });

    it("handles missing MCP config file by creating it", async () => {
      vi.mocked(fs.readFile).mockRejectedValue(missing());
      vi.mocked(fs.mkdir).mockResolvedValue(undefined);
      vi.mocked(fs.writeFile).mockResolvedValue(undefined);

      await platform.installHooks("/workspace");

      expect(fs.mkdir).toHaveBeenCalledWith(
        path.join("/workspace", ".cursor"),
        { recursive: true },
      );
      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join("/workspace", ".cursor", "mcp.json"),
        expect.stringContaining("docuvia"),
      );
    });

    it("[data-consistency] never replaces an mcp.json that is not valid JSON (#785)", async () => {
      vi.mocked(fs.readFile).mockResolvedValue(
        '{ "mcpServers": { "mine": {} }, }',
      );

      await platform.installHooks("/workspace");

      expect(fs.writeFile).not.toHaveBeenCalledWith(
        path.join("/workspace", ".cursor", "mcp.json"),
        expect.anything(),
      );
      expect(ui.warn).toHaveBeenCalled();
    });

    it("warns if MCP configuration fails entirely", async () => {
      vi.mocked(fs.readFile).mockRejectedValue(missing());
      vi.mocked(fs.mkdir).mockResolvedValue(undefined);
      vi.mocked(fs.writeFile).mockImplementation((filePath) => {
        if (filePath.toString().includes("mcp.json")) {
          return Promise.reject(new Error("Permission denied"));
        }
        return Promise.resolve(undefined);
      });

      await platform.installHooks("/workspace");

      expect(ui.warn).toHaveBeenCalledWith(
        expect.stringContaining("Permission denied"),
      );
    });
  });

  describe("uninstallHooks", () => {
    it("removes hook files", async () => {
      vi.mocked(fs.unlink).mockResolvedValue(undefined);
      vi.mocked(fs.readFile).mockRejectedValue(missing());

      await platform.uninstallHooks("/workspace");

      expect(fs.unlink).toHaveBeenCalledWith(
        path.join("/workspace", ".cursor", "hooks", "docuvia-hook.cjs"),
      );
      expect(ui.success).toHaveBeenCalledWith(
        expect.stringContaining("Removed"),
      );
    });

    it.each([
      ["this version", HOOK_MATCHER],
      ["a version before #647", OLD_HOOK_MATCHER],
    ])(
      "removes the hooks.json that %s wrote, and its folder",
      async (_version, matcher) => {
        vi.mocked(fs.readFile).mockResolvedValue(stockHooksJson(matcher));
        vi.mocked(fs.unlink).mockResolvedValue(undefined);
        vi.mocked(fs.rmdir).mockResolvedValue(undefined);

        await platform.uninstallHooks("/workspace");

        const hooksDir = path.join("/workspace", ".cursor", "hooks");
        expect(fs.unlink).toHaveBeenCalledWith(
          path.join(hooksDir, "hooks.json"),
        );
        expect(fs.rmdir).toHaveBeenCalledWith(hooksDir);
      },
    );

    it("keeps a hooks.json that the user changed", async () => {
      vi.mocked(fs.readFile).mockResolvedValue(stockHooksJson("Bash"));
      vi.mocked(fs.unlink).mockResolvedValue(undefined);

      await platform.uninstallHooks("/workspace");

      expect(fs.unlink).not.toHaveBeenCalledWith(
        path.join("/workspace", ".cursor", "hooks", "hooks.json"),
      );
      expect(fs.rmdir).not.toHaveBeenCalled();
    });

    it("handles rmdir failure gracefully", async () => {
      const hooksJsonContent = HOOKS_JSON.replace(
        /\$\{HOOKS_DIR\}/g,
        "${CURSOR_PLUGIN_ROOT}/hooks",
      ).replace(".js", ".cjs");

      vi.mocked(fs.readFile).mockResolvedValue(hooksJsonContent);
      vi.mocked(fs.unlink).mockResolvedValue(undefined);
      vi.mocked(fs.rmdir).mockRejectedValue(new Error("ENOTEMPTY"));

      await platform.uninstallHooks("/workspace");
      expect(fs.rmdir).toHaveBeenCalled();
    });

    it("[error-handling] names every file that cannot be removed (#769)", async () => {
      vi.mocked(fs.unlink).mockRejectedValue(new Error("EPERM: hook"));
      vi.mocked(fs.readFile).mockRejectedValue(new Error("EACCES: config"));

      await expect(platform.uninstallHooks("/workspace")).rejects.toThrow(
        /EPERM: hook.*EACCES: config/,
      );
    });

    it("skips hooks.json removal if content mismatches", async () => {
      vi.mocked(fs.unlink).mockResolvedValue(undefined);
      vi.mocked(fs.readFile).mockResolvedValue("different content");
      await platform.uninstallHooks("/workspace");
      expect(fs.rmdir).not.toHaveBeenCalled();
    });

    it("removes MCP server from config", async () => {
      const mcpContent = JSON.stringify({
        mcpServers: {
          "docuvia-local": { command: "npx" },
          mine: { command: "x" },
        },
      });
      // Important: fs.readFile is called multiple times in uninstallHooks (for hooks.json and mcp.json).
      // We must make sure it returns the correct content for mcp.json.
      vi.mocked(fs.readFile).mockImplementation(async (filePath) => {
        if (filePath.toString().includes("mcp.json")) {
          return mcpContent;
        }
        throw missing();
      });
      vi.mocked(fs.writeFile).mockResolvedValue(undefined);
      vi.mocked(fs.unlink).mockResolvedValue(undefined);

      await platform.uninstallHooks("/workspace");

      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join("/workspace", ".cursor", "mcp.json"),
        JSON.stringify({ mcpServers: { mine: { command: "x" } } }, null, 2),
      );
      expect(ui.success).toHaveBeenCalledWith(
        expect.stringContaining("Removed MCP server"),
      );
    });
  });
});

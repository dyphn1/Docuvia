import * as fs from "fs/promises";
import * as path from "path";
import { BasePlatform } from "./base.platform.js";
import { ui } from "../ui/wizard.js";
import { UI_MESSAGES } from "../constants/ui-messages.js";
import {
  AGENT_INSTRUCTIONS_END_MARKER,
  AGENT_INSTRUCTIONS_MARKER,
  CURSOR_HOOKS_DIR,
  CURSOR_PLUGIN_HOOKS_DIR,
  DOCUVIA_HOOK_JS,
  HOOKS_JSON,
  outdatedHooksJsons,
  DOCUVIA_HOOK_CJS_FILENAME,
  HOOKS_CONFIG_FILENAME,
  CURSOR_MCP_CONFIG_PATH,
  CURSOR_RULES_FILENAME,
  MCP_SERVER_ALIAS,
  PLATFORM_NAME_CURSOR,
  PLATFORM_SLUG_CURSOR,
  NPX_COMMAND,
  NPX_NO_INSTALL_FLAG,
  DOCUVIA_MCP_LAUNCH_ARGS,
} from "../constants/init-templates.js";
import { UTF8_ENCODING } from "@workspace/contracts";
import {
  readIfPresent,
  readJsonToPrune,
  removeBlock,
  removeFile,
  runEveryStep,
  writeHookScript,
  writeOrAppend,
} from "../utils/fs-utils.js";

const HOOK_JS_EXTENSION = ".js";
const HOOK_CJS_EXTENSION = ".cjs";

const STOCK_HOOKS_JSON = HOOKS_JSON.replace(
  /\${HOOKS_DIR}/g,
  CURSOR_PLUGIN_HOOKS_DIR,
).replace(HOOK_JS_EXTENSION, HOOK_CJS_EXTENSION);
const OUTDATED_STOCK_HOOKS_JSONS = outdatedHooksJsons(STOCK_HOOKS_JSON);

export class CursorPlatform extends BasePlatform {
  readonly name = PLATFORM_NAME_CURSOR;
  readonly slug = PLATFORM_SLUG_CURSOR;

  async installHooks(cwd: string): Promise<void> {
    await this.configureHooks(cwd);
    await this.configureMcpServer(cwd);
  }

  private async configureHooks(cwd: string): Promise<void> {
    const cursorHooksPath = path.join(cwd, CURSOR_HOOKS_DIR);
    await writeHookScript(
      path.join(cursorHooksPath, DOCUVIA_HOOK_CJS_FILENAME),
      DOCUVIA_HOOK_JS,
    );

    const hooksJsonPath = path.join(cursorHooksPath, HOOKS_CONFIG_FILENAME);
    const existing = await fs
      .readFile(hooksJsonPath, UTF8_ENCODING)
      .catch(() => "");
    if (OUTDATED_STOCK_HOOKS_JSONS.includes(existing.trim())) {
      await fs.writeFile(hooksJsonPath, STOCK_HOOKS_JSON);
    }
    await writeOrAppend(
      hooksJsonPath,
      STOCK_HOOKS_JSON,
      DOCUVIA_HOOK_CJS_FILENAME,
    );
  }

  private async configureMcpServer(cwd: string): Promise<void> {
    const cursorMcpPath = path.join(cwd, CURSOR_MCP_CONFIG_PATH);
    try {
      // Never replaces a file that cannot be read: it holds the other servers of the user.
      const existing = await readIfPresent(cursorMcpPath);
      const cursorMcp: any = existing?.trim() ? JSON.parse(existing) : {};
      await fs.mkdir(path.dirname(cursorMcpPath), { recursive: true });
      cursorMcp.mcpServers = cursorMcp.mcpServers || {};
      cursorMcp.mcpServers[MCP_SERVER_ALIAS] = {
        command: NPX_COMMAND,
        args: [NPX_NO_INSTALL_FLAG, ...DOCUVIA_MCP_LAUNCH_ARGS],
      };
      await fs.writeFile(cursorMcpPath, JSON.stringify(cursorMcp, null, 2));
      ui.success(UI_MESSAGES.INIT_HOOKS_REGISTERED_MCP + cursorMcpPath);
    } catch (e: unknown) {
      const errorMessage = e instanceof Error ? e.message : String(e);
      ui.warn(UI_MESSAGES.INIT_HOOKS_FAIL_CURSOR_MCP + errorMessage);
    }
  }

  async uninstallHooks(cwd: string): Promise<void> {
    const cursorHooksPath = path.join(cwd, CURSOR_HOOKS_DIR);
    await runEveryStep([
      () => this.removeHookFile(cursorHooksPath),
      () =>
        removeBlock(
          path.join(cwd, CURSOR_RULES_FILENAME),
          `<!-- ${AGENT_INSTRUCTIONS_MARKER} -->`,
          `<!-- ${AGENT_INSTRUCTIONS_END_MARKER} -->`,
        ),
      () => this.removeHooksConfig(cursorHooksPath),
      () => this.removeMcpServer(path.join(cwd, CURSOR_MCP_CONFIG_PATH)),
    ]);
  }

  private async removeHookFile(cursorHooksPath: string): Promise<void> {
    if (
      await removeFile(path.join(cursorHooksPath, DOCUVIA_HOOK_CJS_FILENAME))
    ) {
      ui.success(
        `${UI_MESSAGES.UNINSTALL_REMOVED_FILE_PREFIX}${DOCUVIA_HOOK_CJS_FILENAME}`,
      );
    }
  }

  /** Only what this or an earlier version wrote, unchanged by the user. */
  private async removeHooksConfig(cursorHooksPath: string): Promise<void> {
    const hooksJsonPath = path.join(cursorHooksPath, HOOKS_CONFIG_FILENAME);
    const content = await readIfPresent(hooksJsonPath);
    const stock = [STOCK_HOOKS_JSON, ...OUTDATED_STOCK_HOOKS_JSONS];
    if (content === undefined || !stock.includes(content.trim())) return;
    await removeFile(hooksJsonPath);
    try {
      await fs.rmdir(cursorHooksPath);
    } catch {
      // It may hold files of the user.
    }
  }

  private async removeMcpServer(cursorMcpPath: string): Promise<void> {
    const cursorMcp = await readJsonToPrune(cursorMcpPath, MCP_SERVER_ALIAS);
    if (!cursorMcp?.mcpServers?.[MCP_SERVER_ALIAS]) return;
    delete cursorMcp.mcpServers[MCP_SERVER_ALIAS];
    const isEmpty =
      Object.keys(cursorMcp).length === 1 &&
      Object.keys(cursorMcp.mcpServers).length === 0;
    if (isEmpty) await removeFile(cursorMcpPath);
    else await fs.writeFile(cursorMcpPath, JSON.stringify(cursorMcp, null, 2));
    ui.success(
      `${UI_MESSAGES.UNINSTALL_REMOVED_MCP_SERVER_PREFIX}${cursorMcpPath}`,
    );
  }
}

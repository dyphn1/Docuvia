import * as fs from "fs/promises";
import * as path from "path";
import process from "process";
import { BasePlatform } from "./base.platform.js";
import { ui } from "../ui/wizard.js";
import { UI_MESSAGES } from "../constants/ui-messages.js";
import {
  CLAUDE_DIR,
  CLAUDE_HOOKS_DIR,
  CLAUDE_PLUGIN_HOOKS_DIR,
  CLAUDE_PROJECT_HOOKS_DIR,
  DOCUVIA_HOOK_JS,
  HOOKS_JSON,
  DOCUVIA_HOOK_JS_FILENAME,
  HOOKS_CONFIG_FILENAME,
  SETTINGS_JSON_FILENAME,
  HOOK_EVENT_PRE_TOOL_USE,
  HOOK_MATCHER,
  OLD_HOOK_MATCHER,
  outdatedHooksJsons,
  CLAUDE_DESKTOP_CONFIG_FILENAME,
  MCP_SERVER_ALIAS,
  PLATFORM_NAME_CLAUDE,
  PLATFORM_SLUG_CLAUDE,
  NPX_COMMAND,
  NPX_YES_FLAG,
  DOCUVIA_MCP_LAUNCH_ARGS,
  DOCUVIA_WORKSPACE_ROOT_ENV_VAR,
} from "../constants/init-templates.js";
import { ERRNO_ENOENT, UTF8_ENCODING } from "@workspace/contracts";
import {
  readIfPresent,
  readJsonToPrune,
  removeFile,
  runEveryStep,
  writeHookScript,
  writeOrAppend,
} from "../utils/fs-utils.js";

const NODE_PLATFORM_WIN32 = "win32";
const NODE_PLATFORM_DARWIN = "darwin";
const MACOS_LIBRARY_DIR = "Library";
const MACOS_APPLICATION_SUPPORT_DIR = "Application Support";
const XDG_CONFIG_DIR = ".config";

async function removeClaudeHookFile(claudeHooksPath: string): Promise<void> {
  if (await removeFile(path.join(claudeHooksPath, DOCUVIA_HOOK_JS_FILENAME))) {
    ui.success(
      `${UI_MESSAGES.UNINSTALL_REMOVED_FILE_PREFIX}${DOCUVIA_HOOK_JS_FILENAME}`,
    );
  }
}

const STOCK_HOOKS_JSON = HOOKS_JSON.replace(
  /\$\{HOOKS_DIR\}/g,
  CLAUDE_PLUGIN_HOOKS_DIR,
);
const OUTDATED_STOCK_HOOKS_JSONS = outdatedHooksJsons(STOCK_HOOKS_JSON);

/** True for the content that this or an earlier version wrote, unchanged by the user. */
function isStockHooksJson(content: string): boolean {
  return [STOCK_HOOKS_JSON, ...OUTDATED_STOCK_HOOKS_JSONS].includes(
    content.trim(),
  );
}

/** Removes the shared hooks config file, but only if it still matches Docuvia's stock content. */
async function removeClaudeHooksConfig(
  claudeHooksPath: string,
): Promise<boolean> {
  const hooksJsonPath = path.join(claudeHooksPath, HOOKS_CONFIG_FILENAME);
  const content = await readIfPresent(hooksJsonPath);
  return (
    content !== undefined &&
    isStockHooksJson(content) &&
    (await removeFile(hooksJsonPath))
  );
}

async function removeClaudeHooksDirIfEmpty(
  claudeHooksPath: string,
): Promise<void> {
  try {
    await fs.rmdir(claudeHooksPath);
  } catch {
    // Best-effort removal — directory may be non-empty or already gone.
  }
}

/** Builds the single PreToolUse hook entry ClaudePlatform merges into the project-level
 *  `.claude/settings.json` (roadmap item 26) — the same shape/matcher/timeout as the plugin-style
 *  `hooks.json` entry, just pointed at `${CLAUDE_PROJECT_DIR}/...` instead of
 *  `${CLAUDE_PLUGIN_ROOT}/...`, since only the former resolves in a plain (non-plugin) checkout. */
function buildDocuviaProjectHookEntry(): Record<string, unknown> {
  const projectHooksJson = HOOKS_JSON.replace(
    /\${HOOKS_DIR}/g,
    CLAUDE_PROJECT_HOOKS_DIR,
  );
  const parsed = JSON.parse(projectHooksJson) as Record<
    string,
    Record<string, unknown>[]
  >;
  return parsed[HOOK_EVENT_PRE_TOOL_USE][0];
}

/** Extracts the (fully resolved, un-templated) command string off a hook entry built by
 *  buildDocuviaProjectHookEntry — used both to detect an already-installed entry (merge) and to
 *  identify Docuvia's own entry for removal (prune), so both sides always agree on what "Docuvia's
 *  hook" means. */
function docuviaProjectHookCommand(hookEntry: Record<string, unknown>): string {
  const hooks = hookEntry.hooks;
  const command = Array.isArray(hooks)
    ? (hooks[0] as Record<string, unknown> | undefined)?.command
    : undefined;
  return typeof command === "string" ? command : "";
}

/** The hooks of a `hooks.PreToolUse[]` entry that run `command`, also as written before #772,
 *  without quotes around the path. */
function docuviaHooksOf(
  entry: Record<string, unknown>,
  command: string,
): Record<string, unknown>[] {
  if (!Array.isArray(entry?.hooks)) return [];
  const commands = [command, command.replaceAll('"', "")];
  return (entry.hooks as Record<string, unknown>[]).filter((hook) =>
    commands.includes(hook?.command as string),
  );
}

/** Reads `.claude/settings.json` best-effort. ENOENT yields a fresh `{}` (proceed). Any other
 *  read/parse failure warns and yields `aborted: true` — a file we can't safely parse is never
 *  overwritten. */
async function readProjectSettingsFile(
  settingsPath: string,
): Promise<{ settings: any; aborted: boolean }> {
  try {
    const content = await fs.readFile(settingsPath, UTF8_ENCODING);
    return { settings: JSON.parse(content), aborted: false };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== ERRNO_ENOENT) {
      ui.warn(
        `${UI_MESSAGES.FS_READ_ERROR}${settingsPath} (${(err as NodeJS.ErrnoException)?.code ?? UI_MESSAGES.FS_READ_ERROR_UNKNOWN_CODE}); leaving it untouched`,
      );
      return { settings: {}, aborted: true };
    }
    return { settings: {}, aborted: false };
  }
}

/** Changes what an earlier version wrote; false when there was nothing to change. */
function bringUpToDate(
  installed: Record<string, unknown>[],
  command: string,
): boolean {
  const before = JSON.stringify(installed);
  for (const entry of installed) {
    // A matcher that the user changed stays as it is.
    if (entry.matcher === OLD_HOOK_MATCHER) entry.matcher = HOOK_MATCHER;
    for (const hook of docuviaHooksOf(entry, command)) hook.command = command;
  }
  return JSON.stringify(installed) !== before;
}

/** Merges Docuvia's PreToolUse hook entry into Claude Code's project-level `.claude/settings.json`
 *  (roadmap item 26 — `${CLAUDE_PROJECT_DIR}` resolves here today, unlike the plugin-only
 *  `${CLAUDE_PLUGIN_ROOT}` in hooks.json). Unlike our own dedicated hooks.json, this file is
 *  commonly user-owned/shared, so every other top-level key and every other PreToolUse matcher is
 *  left untouched, and a file that can't be safely parsed is never overwritten. Idempotent: safe
 *  to call on every `docuvia init`. */
async function mergeDocuviaHookIntoProjectSettings(
  settingsPath: string,
  hookEntry: Record<string, unknown>,
): Promise<void> {
  const { settings, aborted } = await readProjectSettingsFile(settingsPath);
  if (aborted) return;

  settings.hooks = settings.hooks ?? {};
  if (
    settings.hooks[HOOK_EVENT_PRE_TOOL_USE] !== undefined &&
    !Array.isArray(settings.hooks[HOOK_EVENT_PRE_TOOL_USE])
  ) {
    ui.warn(
      UI_MESSAGES.FS_UNEXPECTED_SHAPE(HOOK_EVENT_PRE_TOOL_USE, settingsPath),
    );
    return;
  }
  settings.hooks[HOOK_EVENT_PRE_TOOL_USE] =
    settings.hooks[HOOK_EVENT_PRE_TOOL_USE] ?? [];
  const preToolUse: Record<string, unknown>[] =
    settings.hooks[HOOK_EVENT_PRE_TOOL_USE];

  const command = docuviaProjectHookCommand(hookEntry);
  const installed = preToolUse.filter(
    (entry) => docuviaHooksOf(entry, command).length > 0,
  );
  if (installed.length > 0 && !bringUpToDate(installed, command)) return;

  if (installed.length === 0) preToolUse.push(hookEntry);

  await fs.mkdir(path.dirname(settingsPath), { recursive: true });
  await fs.writeFile(
    settingsPath,
    `${JSON.stringify(settings, null, 2)}\n`,
    UTF8_ENCODING,
  );
  ui.success(UI_MESSAGES.INIT_HOOK_REGISTERED + settingsPath);
}

/** Mirror-image of mergeDocuviaHookIntoProjectSettings — prunes only the PreToolUse entry whose
 *  command matches `command` from `.claude/settings.json`, leaving every other top-level key and
 *  hook matcher untouched. A file that is not valid JSON is never written; it throws when that
 *  leaves Docuvia's hook in it. */
async function pruneDocuviaHookFromProjectSettings(
  settingsPath: string,
  command: string,
): Promise<void> {
  const settings = await readJsonToPrune(
    settingsPath,
    DOCUVIA_HOOK_JS_FILENAME,
  );

  const preToolUse = settings?.hooks?.[HOOK_EVENT_PRE_TOOL_USE];
  if (!Array.isArray(preToolUse)) return;

  // An entry can also have hooks of the user, which stay.
  const filtered = preToolUse.flatMap((entry: Record<string, unknown>) => {
    const ours = docuviaHooksOf(entry, command);
    if (ours.length === 0) return [entry];
    const hooks = (entry.hooks as Record<string, unknown>[]).filter(
      (hook) => !ours.includes(hook),
    );
    return hooks.length > 0 ? [{ ...entry, hooks }] : [];
  });
  if (JSON.stringify(filtered) === JSON.stringify(preToolUse)) return;

  if (filtered.length === 0) {
    delete settings.hooks[HOOK_EVENT_PRE_TOOL_USE];
  } else {
    settings.hooks[HOOK_EVENT_PRE_TOOL_USE] = filtered;
  }
  if (Object.keys(settings.hooks).length === 0) {
    delete settings.hooks;
  }

  if (Object.keys(settings).length === 0) {
    await fs.unlink(settingsPath);
    ui.success(
      UI_MESSAGES.UNINSTALL_REMOVED_FILE_PREFIX + SETTINGS_JSON_FILENAME,
    );
    return;
  }

  await fs.writeFile(
    settingsPath,
    `${JSON.stringify(settings, null, 2)}\n`,
    UTF8_ENCODING,
  );
  ui.success(
    UI_MESSAGES.UNINSTALL_REMOVED_HOOK_FROM_SETTINGS_PREFIX + settingsPath,
  );
}

/** IFCE-002: Docuvia never writes machine-global state. Print a reminder naming the path
 *  instead of reading/editing Claude Desktop's own config file outside the repository. */
function printMcpServerRemovalReminder(claudeConfigDir: string): void {
  const claudeMcpPath = path.join(
    claudeConfigDir,
    CLAUDE_DESKTOP_CONFIG_FILENAME,
  );
  ui.info(
    `${UI_MESSAGES.UNINSTALL_CLAUDE_MCP_MANUAL_REMINDER} (${claudeMcpPath}).`,
  );
}

function resolveClaudeDesktopConfigDir(): string {
  if (process.platform === NODE_PLATFORM_WIN32) {
    return path.join(process.env.APPDATA || "", PLATFORM_NAME_CLAUDE);
  }
  if (process.platform === NODE_PLATFORM_DARWIN) {
    return path.join(
      process.env.HOME || "",
      MACOS_LIBRARY_DIR,
      MACOS_APPLICATION_SUPPORT_DIR,
      PLATFORM_NAME_CLAUDE,
    );
  }
  return path.join(
    process.env.HOME || "",
    XDG_CONFIG_DIR,
    PLATFORM_NAME_CLAUDE,
  );
}

export class ClaudePlatform extends BasePlatform {
  readonly name = PLATFORM_NAME_CLAUDE;
  readonly slug = PLATFORM_SLUG_CLAUDE;

  async installHooks(cwd: string): Promise<void> {
    await this.configureHooks(cwd);
    this.printMcpServerSnippet(cwd);
  }

  /** IFCE-002: Docuvia never writes machine-global state. Print the snippet the user would need
   *  to add to Claude Desktop's own config and let them copy-paste it, instead of editing a file
   *  outside the repository. */
  private printMcpServerSnippet(cwd: string): void {
    const claudeConfigDir = resolveClaudeDesktopConfigDir();
    if (!claudeConfigDir) return;
    const claudeMcpPath = path.join(
      claudeConfigDir,
      CLAUDE_DESKTOP_CONFIG_FILENAME,
    );

    const snippet = JSON.stringify(
      {
        mcpServers: {
          [MCP_SERVER_ALIAS]: {
            command: NPX_COMMAND,
            args: [NPX_YES_FLAG, ...DOCUVIA_MCP_LAUNCH_ARGS],
            env: { [DOCUVIA_WORKSPACE_ROOT_ENV_VAR]: cwd },
          },
        },
      },
      null,
      2,
    );

    ui.info(
      `${UI_MESSAGES.INIT_CLAUDE_MCP_MANUAL_SNIPPET} (${claudeMcpPath}):\n${snippet}`,
    );
  }

  private async configureHooks(cwd: string): Promise<void> {
    const claudeHooksPath = path.join(cwd, CLAUDE_HOOKS_DIR);
    await writeHookScript(
      path.join(claudeHooksPath, DOCUVIA_HOOK_JS_FILENAME),
      DOCUVIA_HOOK_JS,
    );

    const hooksJsonPath = path.join(claudeHooksPath, HOOKS_CONFIG_FILENAME);
    const existing = await fs
      .readFile(hooksJsonPath, UTF8_ENCODING)
      .catch(() => "");
    if (OUTDATED_STOCK_HOOKS_JSONS.includes(existing.trim())) {
      await fs.writeFile(hooksJsonPath, STOCK_HOOKS_JSON);
    }
    await writeOrAppend(
      hooksJsonPath,
      STOCK_HOOKS_JSON,
      DOCUVIA_HOOK_JS_FILENAME,
    );

    // Roadmap item 26: also register a project-level hook via `.claude/settings.json`, since
    // `${CLAUDE_PROJECT_DIR}` (unlike the plugin-only `${CLAUDE_PLUGIN_ROOT}` above) resolves in a
    // plain checkout today.
    await mergeDocuviaHookIntoProjectSettings(
      path.join(cwd, CLAUDE_DIR, SETTINGS_JSON_FILENAME),
      buildDocuviaProjectHookEntry(),
    );
  }

  async uninstallHooks(cwd: string): Promise<void> {
    const claudeHooksPath = path.join(cwd, CLAUDE_HOOKS_DIR);

    const claudeConfigDir = resolveClaudeDesktopConfigDir();
    if (claudeConfigDir) {
      printMcpServerRemovalReminder(claudeConfigDir);
    }

    await runEveryStep([
      () => removeClaudeHookFile(claudeHooksPath),
      async () => {
        if (await removeClaudeHooksConfig(claudeHooksPath)) {
          await removeClaudeHooksDirIfEmpty(claudeHooksPath);
        }
      },
      () =>
        pruneDocuviaHookFromProjectSettings(
          path.join(cwd, CLAUDE_DIR, SETTINGS_JSON_FILENAME),
          docuviaProjectHookCommand(buildDocuviaProjectHookEntry()),
        ),
    ]);
  }
}

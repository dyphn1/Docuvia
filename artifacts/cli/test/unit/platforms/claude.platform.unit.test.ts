import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import process from "process";

const spinnerNoop = { start: vi.fn().mockReturnThis() };

vi.mock("../../../src/ui/wizard.js", () => ({
  ui: {
    header: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    askConfirm: vi.fn(),
    askCheckbox: vi.fn(),
    spinner: vi.fn(() => spinnerNoop),
  },
}));

import { ClaudePlatform } from "../../../src/platforms/claude.platform.js";
import { ui } from "../../../src/ui/wizard.js";
import { CLAUDE_DESKTOP_CONFIG_FILENAME } from "../../../src/constants/init-templates.js";

// IFCE-002 tests must redirect wherever *this platform's* Claude Desktop config resolver actually
// reads (`resolveClaudeDesktopConfigDir()`: APPDATA on win32, HOME on darwin/linux) — redirecting
// only APPDATA leaves HOME intact on macOS/Linux, so the resolver (correctly) targets the machine's
// real config path and the assertion against the temp dir fails (issue #5).
const IS_WIN32 = process.platform === "win32";
const IS_DARWIN = process.platform === "darwin";

function globalConfigEnvVar(): "APPDATA" | "HOME" {
  return IS_WIN32 ? "APPDATA" : "HOME";
}

/** Mirrors `resolveClaudeDesktopConfigDir()`'s per-platform join against a redirected root, so
 *  assertions point at the temp dir instead of the machine's real global config. */
function globalConfigPathFor(root: string): string {
  if (IS_WIN32)
    return path.join(root, "Claude", CLAUDE_DESKTOP_CONFIG_FILENAME);
  if (IS_DARWIN)
    return path.join(
      root,
      "Library",
      "Application Support",
      "Claude",
      CLAUDE_DESKTOP_CONFIG_FILENAME,
    );
  return path.join(root, ".config", "Claude", CLAUDE_DESKTOP_CONFIG_FILENAME);
}

// Roadmap item 26 — project-level `.claude/settings.json` PreToolUse hook (the `${CLAUDE_PLUGIN_ROOT}`
// hooks.json path above is inert outside formal plugin packaging; `${CLAUDE_PROJECT_DIR}` resolves
// in a plain checkout today).
describe("ClaudePlatform — project-level .claude/settings.json hook (roadmap item 26)", () => {
  let repoDir: string;
  let globalConfigDir: string;
  let originalConfigVar: string | undefined;

  beforeEach(async () => {
    repoDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "docuvia-claude-platform-settings-"),
    );
    globalConfigDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "docuvia-claude-platform-settings-global-"),
    );
    originalConfigVar = process.env[globalConfigEnvVar()];
    process.env[globalConfigEnvVar()] = globalConfigDir;
    vi.clearAllMocks();
  });

  afterEach(async () => {
    if (originalConfigVar === undefined)
      delete process.env[globalConfigEnvVar()];
    else process.env[globalConfigEnvVar()] = originalConfigVar;
    await fs.rm(repoDir, { recursive: true, force: true });
    await fs.rm(globalConfigDir, { recursive: true, force: true });
  });

  function settingsPath(): string {
    return path.join(repoDir, ".claude", "settings.json");
  }

  async function readSettings(): Promise<any> {
    return JSON.parse(await fs.readFile(settingsPath(), "utf-8"));
  }

  it("installHooks writes .claude/settings.json with a PreToolUse entry referencing ${CLAUDE_PROJECT_DIR}/.claude/hooks/docuvia-hook.js", async () => {
    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);

    const settings = await readSettings();
    const preToolUse = settings.hooks.PreToolUse;
    expect(Array.isArray(preToolUse)).toBe(true);
    const docuviaEntry = preToolUse.find((entry: any) =>
      entry.hooks?.some((h: any) =>
        h.command?.includes("${CLAUDE_PROJECT_DIR}"),
      ),
    );
    expect(docuviaEntry).toBeDefined();
    const command = docuviaEntry.hooks[0].command as string;
    // In quotes, for a project whose path has a space (#772).
    expect(command).toBe(
      'node "${CLAUDE_PROJECT_DIR}/.claude/hooks/docuvia-hook.js"',
    );
  });

  it("is idempotent — calling installHooks twice does not duplicate the PreToolUse entry", async () => {
    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);
    await platform.installHooks(repoDir);

    const settings = await readSettings();
    const preToolUse = settings.hooks.PreToolUse;
    const docuviaEntries = preToolUse.filter((entry: any) =>
      entry.hooks?.some((h: any) =>
        h.command?.includes("${CLAUDE_PROJECT_DIR}"),
      ),
    );
    expect(docuviaEntries).toHaveLength(1);
  });

  it.each([
    ["without quotes (#772)", (text: string) => text.replaceAll('\\"', "")],
    [
      "without the PowerShell tool (#647)",
      (text: string) => text.replaceAll('\\"', "").replace("|PowerShell", ""),
    ],
  ])(
    "[state-diff] an older installation %s is updated, and removed completely",
    async (_version, older) => {
      const platform = new ClaudePlatform();
      await platform.installHooks(repoDir);
      const hooksJson = path.join(repoDir, ".claude", "hooks", "hooks.json");
      const current = await fs.readFile(hooksJson, "utf-8");
      const settings = await fs.readFile(settingsPath(), "utf-8");
      expect((await readSettings()).hooks.PreToolUse[0].matcher).toContain(
        "PowerShell",
      );
      const makeOlder = async () => {
        await fs.writeFile(hooksJson, older(current));
        await fs.writeFile(settingsPath(), older(settings));
      };

      await makeOlder();
      await platform.installHooks(repoDir);
      expect(await fs.readFile(hooksJson, "utf-8")).toBe(current);
      expect(await fs.readFile(settingsPath(), "utf-8")).toBe(settings);

      await makeOlder();
      await platform.uninstallHooks(repoDir);
      await expect(fs.access(hooksJson)).rejects.toThrow();
      await expect(fs.access(settingsPath())).rejects.toThrow();
    },
  );

  // TDD-SOURCE: issue #769 a hook file that could not be deleted was reported as removed
  it("[error-handling] names a hook file that cannot be removed, and still removes the rest", async () => {
    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);
    const hookFile = path.join(repoDir, ".claude", "hooks", "docuvia-hook.js");
    // `unlink` fails for a folder on every system, like for a file that is locked on Windows.
    await fs.rm(hookFile);
    await fs.mkdir(hookFile);

    await expect(platform.uninstallHooks(repoDir)).rejects.toThrow(
      "docuvia-hook.js",
    );
    await expect(fs.access(settingsPath())).rejects.toThrow();
  });

  it("[data-consistency] keeps a hook that the user put next to Docuvia's", async () => {
    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);
    const settings = await readSettings();
    const mine = { type: "command", command: "echo mine" };
    settings.hooks.PreToolUse[0].hooks.unshift(mine);
    await fs.writeFile(settingsPath(), JSON.stringify(settings));

    await platform.uninstallHooks(repoDir);

    const [entry, ...others] = (await readSettings()).hooks.PreToolUse;
    expect(entry.hooks).toEqual([mine]);
    expect(others).toEqual([]);
  });

  it("[boundary] a comment that names the hook is no hook", async () => {
    const text = '{ "hooks": {} } // docuvia-hook.js was here\n';
    await fs.mkdir(path.dirname(settingsPath()), { recursive: true });
    await fs.writeFile(settingsPath(), text);

    await new ClaudePlatform().uninstallHooks(repoDir);

    expect(await fs.readFile(settingsPath(), "utf-8")).toBe(text);
  });

  it("[error-handling] says that the hook stays in a settings.json that is not valid JSON", async () => {
    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);
    const broken = `${await fs.readFile(settingsPath(), "utf-8")},`;
    await fs.writeFile(settingsPath(), broken);

    await expect(platform.uninstallHooks(repoDir)).rejects.toThrow(
      "not valid JSON",
    );
    expect(await fs.readFile(settingsPath(), "utf-8")).toBe(broken);
  });

  it("[boundary] keeps a matcher that the user changed (#647)", async () => {
    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);
    const settings = await readSettings();
    settings.hooks.PreToolUse[0].matcher = "Grep";
    await fs.writeFile(settingsPath(), JSON.stringify(settings));
    await platform.installHooks(repoDir);
    expect((await readSettings()).hooks.PreToolUse[0].matcher).toBe("Grep");
  });

  const seedContent = {
    permissions: { allow: ["Bash(git *)"] },
    hooks: {
      PreToolUse: [
        {
          matcher: "SomeOtherTool",
          hooks: [{ type: "command", command: "echo hi" }],
        },
      ],
    },
  };

  async function seedSettings(): Promise<void> {
    await fs.mkdir(path.dirname(settingsPath()), { recursive: true });
    await fs.writeFile(settingsPath(), JSON.stringify(seedContent, null, 2));
  }

  it("installHooks preserves pre-existing unrelated content in .claude/settings.json", async () => {
    await seedSettings();

    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);

    const settings = await readSettings();
    expect(settings.permissions).toEqual({ allow: ["Bash(git *)"] });
    const preToolUse = settings.hooks.PreToolUse;
    expect(
      preToolUse.some((entry: any) => entry.matcher === "SomeOtherTool"),
    ).toBe(true);
    expect(
      preToolUse.some((entry: any) =>
        entry.hooks?.some((h: any) =>
          h.command?.includes("${CLAUDE_PROJECT_DIR}"),
        ),
      ),
    ).toBe(true);
  });

  it("uninstallHooks removes only Docuvia's entry from .claude/settings.json, leaving other pre-existing content intact", async () => {
    await seedSettings();

    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);
    await platform.uninstallHooks(repoDir);

    const settings = await readSettings();
    expect(settings.permissions).toEqual({ allow: ["Bash(git *)"] });
    const preToolUse = settings.hooks.PreToolUse;
    expect(
      preToolUse.some((entry: any) => entry.matcher === "SomeOtherTool"),
    ).toBe(true);
    expect(
      preToolUse.some((entry: any) =>
        entry.hooks?.some((h: any) =>
          h.command?.includes("${CLAUDE_PROJECT_DIR}"),
        ),
      ),
    ).toBe(false);
  });

  it("uninstallHooks deletes .claude/settings.json entirely when Docuvia's entry was the only content", async () => {
    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);
    await platform.uninstallHooks(repoDir);

    const exists = await fs.access(settingsPath()).then(
      () => true,
      () => false,
    );
    expect(exists).toBe(false);
  });

  it("uninstallHooks is a safe no-op when .claude/settings.json does not exist", async () => {
    const platform = new ClaudePlatform();
    await expect(platform.uninstallHooks(repoDir)).resolves.not.toThrow();

    const exists = await fs.access(settingsPath()).then(
      () => true,
      () => false,
    );
    expect(exists).toBe(false);
  });

  it("uninstallHooks is a safe no-op when .claude/settings.json contains invalid JSON, and never overwrites it", async () => {
    await fs.mkdir(path.dirname(settingsPath()), { recursive: true });
    await fs.writeFile(settingsPath(), "{ not valid json");

    const platform = new ClaudePlatform();
    await expect(platform.uninstallHooks(repoDir)).resolves.not.toThrow();

    const after = await fs.readFile(settingsPath(), "utf-8");
    expect(after).toBe("{ not valid json");
  });

  it("installHooks warns and does not overwrite .claude/settings.json when it contains invalid JSON", async () => {
    await fs.mkdir(path.dirname(settingsPath()), { recursive: true });
    await fs.writeFile(settingsPath(), "{ not valid json");

    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);

    const after = await fs.readFile(settingsPath(), "utf-8");
    expect(after).toBe("{ not valid json");
    expect(ui.warn).toHaveBeenCalled();
  });

  it("installHooks warns and does not overwrite .claude/settings.json when PreToolUse is present but not an array", async () => {
    const malformedContent = { hooks: { PreToolUse: {} } };
    await fs.mkdir(path.dirname(settingsPath()), { recursive: true });
    await fs.writeFile(
      settingsPath(),
      JSON.stringify(malformedContent, null, 2),
    );

    const platform = new ClaudePlatform();
    await expect(platform.installHooks(repoDir)).resolves.not.toThrow();

    const after = await readSettings();
    expect(after.hooks.PreToolUse).toEqual({});
    expect(ui.warn).toHaveBeenCalled();
  });
});

// IFCE-002: Docuvia never writes machine-global state. `installHooks` must only touch the
// repo-scoped `.claude/hooks/` directory and print a copy-pasteable MCP snippet — it must never
// write to Claude Desktop's own (machine-global) config file, regardless of TTY or flags.
describe("ClaudePlatform.installHooks — no machine-global writes (IFCE-002)", () => {
  let repoDir: string;
  let globalConfigDir: string;
  let originalConfigVar: string | undefined;

  beforeEach(async () => {
    repoDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "docuvia-claude-platform-repo-"),
    );
    globalConfigDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "docuvia-claude-platform-global-"),
    );
    originalConfigVar = process.env[globalConfigEnvVar()];
    process.env[globalConfigEnvVar()] = globalConfigDir;
    vi.clearAllMocks();
  });

  afterEach(async () => {
    if (originalConfigVar === undefined)
      delete process.env[globalConfigEnvVar()];
    else process.env[globalConfigEnvVar()] = originalConfigVar;
    await fs.rm(repoDir, { recursive: true, force: true });
    await fs.rm(globalConfigDir, { recursive: true, force: true });
  });

  function globalConfigPath(): string {
    // resolveClaudeDesktopConfigDir() joins <redirected root> with the platform name subfolder
    // before the config filename — mirror that here for assertions.
    return globalConfigPathFor(globalConfigDir);
  }

  async function globalConfigExists(): Promise<boolean> {
    try {
      await fs.access(globalConfigPath());
      return true;
    } catch {
      return false;
    }
  }

  it("never writes Claude Desktop's global config file", async () => {
    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);

    expect(await globalConfigExists()).toBe(false);
  });

  it("always configures the repo-scoped hooks", async () => {
    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);

    expect(
      await fs
        .access(path.join(repoDir, ".claude", "hooks", "docuvia-hook.js"))
        .then(
          () => true,
          () => false,
        ),
    ).toBe(true);
  });

  it("prints a copy-pasteable MCP snippet naming the global config path, instead of writing it", async () => {
    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);

    expect(ui.info).toHaveBeenCalledWith(
      expect.stringContaining(globalConfigPath()),
    );
    expect(ui.info).toHaveBeenCalledWith(
      expect.stringContaining('"mcpServers"'),
    );
  });

  it("never prompts for confirmation", async () => {
    const platform = new ClaudePlatform();
    await platform.installHooks(repoDir);

    expect(ui.askConfirm).not.toHaveBeenCalled();
  });
});

// IFCE-002: `uninstallHooks` must never read or write Claude Desktop's own (machine-global)
// config file either — even when it already exists with a Docuvia entry present. It must only
// clean up the repo-scoped `.claude/hooks/` directory and print an informational reminder
// telling the user to remove the entry manually.
describe("ClaudePlatform.uninstallHooks — no machine-global writes (IFCE-002)", () => {
  let repoDir: string;
  let globalConfigDir: string;
  let originalConfigVar: string | undefined;

  beforeEach(async () => {
    repoDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "docuvia-claude-platform-repo-"),
    );
    globalConfigDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "docuvia-claude-platform-global-"),
    );
    originalConfigVar = process.env[globalConfigEnvVar()];
    process.env[globalConfigEnvVar()] = globalConfigDir;
    vi.clearAllMocks();
  });

  afterEach(async () => {
    if (originalConfigVar === undefined)
      delete process.env[globalConfigEnvVar()];
    else process.env[globalConfigEnvVar()] = originalConfigVar;
    await fs.rm(repoDir, { recursive: true, force: true });
    await fs.rm(globalConfigDir, { recursive: true, force: true });
  });

  function globalConfigPath(): string {
    // resolveClaudeDesktopConfigDir() joins <redirected root> with the platform name subfolder
    // before the config filename — mirror that here for assertions.
    return globalConfigPathFor(globalConfigDir);
  }

  const fakeGlobalConfig = {
    mcpServers: {
      "docuvia-local": {
        command: "npx",
        args: ["-y", "docuvia", "mcp"],
      },
    },
  };

  async function seedGlobalConfig(): Promise<void> {
    await fs.mkdir(path.dirname(globalConfigPath()), { recursive: true });
    await fs.writeFile(
      globalConfigPath(),
      JSON.stringify(fakeGlobalConfig, null, 2),
    );
  }

  it("never modifies Claude Desktop's global config file, even when a Docuvia entry pre-exists", async () => {
    await seedGlobalConfig();
    const before = await fs.readFile(globalConfigPath(), "utf-8");

    const platform = new ClaudePlatform();
    await platform.uninstallHooks(repoDir);

    const after = await fs.readFile(globalConfigPath(), "utf-8");
    expect(after).toBe(before);
  });

  it("prints an informational reminder naming the global config path instead of editing it", async () => {
    await seedGlobalConfig();

    const platform = new ClaudePlatform();
    await platform.uninstallHooks(repoDir);

    expect(ui.info).toHaveBeenCalledWith(
      expect.stringContaining(globalConfigPath()),
    );
  });

  it("never prompts for confirmation", async () => {
    await seedGlobalConfig();

    const platform = new ClaudePlatform();
    await platform.uninstallHooks(repoDir);

    expect(ui.askConfirm).not.toHaveBeenCalled();
  });
});

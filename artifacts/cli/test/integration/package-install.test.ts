import { execa } from "execa";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  access,
  cp,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  writeFile,
} from "fs/promises";
import { delimiter, join, resolve } from "path";
import { tmpdir } from "os";
import { setTimeout as sleep } from "timers/promises";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { buildDistCli } from "../support/sandbox.js";
import { removeTempDir } from "../support/integration-env.js";

const CLI_PACKAGE_DIR = resolve(import.meta.dirname, "../..");
const CLI_DIST_PATH = join(CLI_PACKAGE_DIR, "dist", "cli.js");
const NPM_COMMAND = process.platform === "win32" ? "npm.cmd" : "npm";
const NPX_COMMAND = process.platform === "win32" ? "npx.cmd" : "npx";

async function readCliVersion(
  manifestPath = join(CLI_PACKAGE_DIR, "package.json"),
): Promise<string> {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
    version?: unknown;
  };
  if (typeof manifest.version !== "string") {
    throw new Error("CLI package.json must contain a string version");
  }
  return manifest.version;
}

describe("packed npm distribution", () => {
  let tempDir: string | undefined;

  beforeAll(async () => {
    // CI already runs the package build before the test suite. Rebuilding here would run tsup with
    // clean:true against the shared dist/ directory and can temporarily delete cli.js while another
    // compiled-CLI integration test is using it. Only build as a standalone-test fallback when the
    // expected artifact does not exist.
    try {
      await access(CLI_DIST_PATH);
    } catch {
      await buildDistCli();
    }
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  afterEach(() => {
    // npm's child processes can still hold handles in the consumer dir on Windows (EBUSY);
    // removeTempDir() retries longer and never turns a cleanup race into a test failure.
    removeTempDir(tempDir);
    tempDir = undefined;
  });

  it("[invalid-input] rejects a package manifest whose version is not a string", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "docuvia-package-manifest-"));
    const manifestPath = join(tempDir, "package.json");
    await writeFile(manifestPath, JSON.stringify({ version: 123 }));

    await expect(readCliVersion(manifestPath)).rejects.toThrow(
      "CLI package.json must contain a string version",
    );
  });

  it("[error-handling] propagates malformed package manifest JSON", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "docuvia-package-manifest-"));
    const manifestPath = join(tempDir, "package.json");
    await writeFile(manifestPath, "{not-json");

    await expect(readCliVersion(manifestPath)).rejects.toThrow(SyntaxError);
  });

  it(
    "[happy] keeps the CLI bin valid through npm publish normalization",
    async () => {
      tempDir = await mkdtemp(join(tmpdir(), "docuvia-publish-dry-run-"));
      const stagedPackageDir = join(tempDir, "package");
      await mkdir(stagedPackageDir);

      const manifest = JSON.parse(
        await readFile(join(CLI_PACKAGE_DIR, "package.json"), "utf8"),
      ) as Record<string, unknown>;
      manifest.version = `0.0.0-publish-dry-run.${process.pid}`;
      await writeFile(
        join(stagedPackageDir, "package.json"),
        JSON.stringify(manifest, null, 2),
      );
      await cp(join(CLI_PACKAGE_DIR, "dist"), join(stagedPackageDir, "dist"), {
        recursive: true,
      });

      const publishResult = await execa(
        NPM_COMMAND,
        ["publish", "--dry-run", "--ignore-scripts", "--json"],
        {
          cwd: stagedPackageDir,
          reject: false,
          env: { ...process.env, npm_config_update_notifier: "false" },
        },
      );

      const publishOutput = `${publishResult.stdout}\n${publishResult.stderr}`;
      expect(publishResult.exitCode, publishOutput).toBe(0);
      expect(publishOutput).not.toContain("bin[docuvia]");
      expect(publishOutput).not.toContain("invalid and removed");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[happy] installs the packed CLI in a clean npm consumer and runs its binary",
    async () => {
      tempDir = await mkdtemp(join(tmpdir(), "docuvia-package-install-"));
      const consumerDir = join(tempDir, "consumer");
      await mkdir(consumerDir);
      await writeFile(
        join(consumerDir, "package.json"),
        JSON.stringify({
          name: "docuvia-install-test",
          version: "1.0.0",
          private: true,
        }),
      );

      const packResult = await execa(
        NPM_COMMAND,
        ["pack", "--pack-destination", tempDir],
        { cwd: CLI_PACKAGE_DIR, reject: false },
      );
      expect(packResult.exitCode, packResult.stderr).toBe(0);

      const tarballName = (await readdir(tempDir)).find((entry) =>
        entry.endsWith(".tgz"),
      );
      expect(tarballName).toBeDefined();

      const installResult = await execa(
        NPM_COMMAND,
        [
          "install",
          "--no-audit",
          "--no-fund",
          "--package-lock=false",
          join(tempDir, tarballName!),
        ],
        {
          cwd: consumerDir,
          reject: false,
          env: { ...process.env, npm_config_update_notifier: "false" },
        },
      );

      expect(installResult.exitCode, installResult.stderr).toBe(0);
      expect(`${installResult.stdout}\n${installResult.stderr}`).not.toContain(
        "EUNSUPPORTEDPROTOCOL",
      );

      const installedManifest = JSON.parse(
        await readFile(
          join(consumerDir, "node_modules", "docuvia", "package.json"),
          "utf8",
        ),
      ) as {
        bin?: unknown;
        dependencies?: Record<string, string>;
      };
      expect(installedManifest.bin).toEqual({ docuvia: "dist/cli.js" });
      expect(
        Object.values(installedManifest.dependencies ?? {}).some((value) =>
          value.startsWith("workspace:"),
        ),
      ).toBe(false);

      const npxResult = await execa(
        NPX_COMMAND,
        ["--no-install", "docuvia", "--version"],
        { cwd: consumerDir, reject: false },
      );
      expect(npxResult.exitCode, npxResult.stderr).toBe(0);
      expect(npxResult.stdout.trim()).toBe(await readCliVersion());
    },
    // Downloads every dependency from the registry; on Windows that alone comes close to one budget.
    SUBPROCESS_TEST_TIMEOUT_MS * 3,
  );

  it(
    "[happy] a global install updates a superproject with spaces in its path from the commit hook",
    async () => {
      tempDir = await mkdtemp(join(tmpdir(), "docuvia-global-install-"));
      const prefix = join(tempDir, "global");
      const app = join(tempDir, "my app");
      const core = join(tempDir, "core lib");
      const isWindows = process.platform === "win32";
      const binDir = isWindows ? prefix : join(prefix, "bin");
      const pathKey =
        Object.keys(process.env).find((key) => /^path$/i.test(key)) ?? "PATH";
      const env = {
        npm_config_prefix: prefix,
        npm_config_update_notifier: "false",
        [pathKey]: `${binDir}${delimiter}${process.env[pathKey]}`,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
        GIT_ALLOW_PROTOCOL: "file",
      };
      const git = (cwd: string, ...args: string[]) =>
        execa("git", args, { cwd, env });
      const docuvia = (...args: string[]) =>
        execa(NPX_COMMAND, ["--no-install", "docuvia", ...args], {
          cwd: app,
          env,
        });

      await mkdir(prefix);
      await execa(NPM_COMMAND, ["pack", "--pack-destination", tempDir], {
        cwd: CLI_PACKAGE_DIR,
      });
      const tarball = (await readdir(tempDir)).find((f) => f.endsWith(".tgz"))!;
      await execa(
        NPM_COMMAND,
        ["install", "-g", "--no-audit", "--no-fund", join(tempDir, tarball)],
        { cwd: tempDir, env },
      );

      for (const [dir, file] of [
        [core, "auth.go"],
        [app, "main.go"],
      ] as const) {
        await mkdir(dir);
        await git(dir, "init", "-q", "-b", "main");
        await writeFile(join(dir, file), "package p\n\nfunc First() {}\n");
        await git(dir, "add", "-A");
        await git(dir, "commit", "-qm", "first");
      }
      await git(app, "submodule", "add", "-q", core, "libs/core lib");
      await git(app, "commit", "-qm", "add submodule");
      await docuvia("init", "--platform=");
      expect((await git(app, "status", "--porcelain")).stdout).toBe("");

      const inner = join(app, "libs", "core lib");
      await writeFile(
        join(inner, "new.go"),
        "package p\n\nfunc Hooked() {}\n\nfunc Uses() {\n\tHooked()\n}\n",
      );
      await git(inner, "add", "-A");
      await git(inner, "commit", "-qm", "new");
      await git(app, "commit", "-qam", "update submodule");

      // The hook works in the background.
      const deadline = Date.now() + 60_000;
      let found = "";
      while (!found.includes("new.go") && Date.now() < deadline) {
        await sleep(1_000);
        const args = ["--ignore-uncommitted", "--format=json"];
        found = (await docuvia("impact", "Hooked", ...args)).stdout;
      }
      const log = join(app, ".docuvia", "logs", "post-commit-hook.log");
      expect(found, await readFile(log, "utf8")).toContain(
        "libs/core lib/new.go",
      );
      const doctor = await execa(
        NPX_COMMAND,
        ["--no-install", "docuvia", "doctor", "--skip-lsp", "--skip-llm"],
        { cwd: app, env, reject: false },
      );
      expect(doctor.stdout).toMatch(/git_hook\s*│\s*✓ PASS/);
      expect(doctor.stdout).toMatch(/pre_push_hook\s*│\s*✓ PASS/);

      // The installed Claude Code hook answers a search through the globally installed package.
      await docuvia("init", "--platform=claude");
      const askHook = async (tool_name: string, tool_input: object) => {
        const { stdout } = await execa(
          process.execPath,
          [join(app, ".claude", "hooks", "docuvia-hook.js")],
          {
            cwd: inner,
            env: { ...env, CLAUDE_PROJECT_DIR: app },
            input: JSON.stringify({
              hook_event_name: "PreToolUse",
              session_id: "install-test",
              tool_name,
              tool_input,
            }),
          },
        );
        return stdout;
      };
      // The tool that Claude Code prefers on Windows (#647).
      const command = "gci -r *.go | Select-String -Pattern 'Hooked'";
      expect(
        JSON.parse(await askHook("PowerShell", { command })).hookSpecificOutput
          .additionalContext,
      ).toMatch(/libs\/core lib\/new\.go[^]*<caller name="Uses"/);
      expect(await askHook("Grep", { pattern: "Hooked" })).toBe("");
    },
    SUBPROCESS_TEST_TIMEOUT_MS * 2,
  );
});

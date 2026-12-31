import fs from "node:fs";
import path from "node:path";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { AGENT_INSTRUCTIONS } from "../../src/constants/init-templates.js";
import { TestSandbox } from "../support/sandbox.js";

/** TDD-SOURCE: what the test on Windows of 2026-12-31 found, each through the real command. */
describe("findings of 2026-12-31", () => {
  let sandbox: TestSandbox;
  const at = (file: string) => path.join(sandbox.dir, file);
  const read = (file: string) => fs.readFileSync(at(file), "utf8");
  const run = async (...args: string[]) => {
    const { stdout, stderr, exitCode } = await sandbox.runDistCli(args, {
      reject: false,
    });
    return { stdout, text: stdout + stderr, exitCode };
  };
  const commit = async () => {
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-qm", "change"]);
  };

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({
      initGit: true,
      files: {
        "a.ts": "export function alpha() {\n  return 1;\n}\n",
        "b.ts":
          'import { alpha } from "./a";\nexport function beta() {\n  return alpha();\n}\n',
      },
    });
    await sandbox.runGit(["config", "core.hooksPath", "no-hooks"]);
    await commit();
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it.skipIf(process.platform === "win32")(
    "[error-handling] init explains a failed snapshot in a sentence (#817)",
    async () => {
      const real = (await execa("which", ["git"])).stdout;
      fs.mkdirSync(at(".git/bin"));
      fs.writeFileSync(
        at(".git/bin/git"),
        `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = fast-import ]; then
    if [ -f "${at(".git/packed")}" ]; then
      cat > /dev/null
      echo "fatal: disk full" >&2
      exit 128
    fi
    touch "${at(".git/packed")}"
  fi
done
exec "${real}" "$@"
`,
        { mode: 0o755 },
      );
      const env = { PATH: `${at(".git/bin")}:${process.env.PATH}` };
      const init = await sandbox.runDistCli(["init", "--platform="], { env });
      expect(init.stderr).toContain("Warning: The graph is ready to use");
      expect(init.stderr).toContain("docuvia snapshot");
      expect(init.stderr).toContain("disk full");
      const later = [
        init,
        await sandbox.runDistCli(["status"], { env }),
        await sandbox.runDistCli(["impact", "alpha"], { env }),
      ];
      for (const { stdout, stderr } of later)
        expect(stdout + stderr).not.toContain('{"level"');
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each([
    [["query"], "docuvia query --help"],
    [["impact"], "docuvia impact --help"],
    [["hooks", "enable"], "docuvia hooks --help"],
    [["analyze", "--agent-authored"], "docuvia analyze --help"],
  ])(
    "[invalid-input] %j points to its help (#819)",
    async (args, help) => {
      const { text, exitCode } = await run(...args);
      expect(exitCode).toBe(1);
      expect(text).toContain(help);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[happy] impact explains how each call was resolved (#820)",
    async () => {
      await run("init", "--platform=");
      const plain = await run("impact", "alpha", "--format=json");
      expect(plain.stdout).not.toContain('"evidence"');
      const { stdout } = await run(
        "impact",
        "alpha",
        "--format=json",
        "--explain-resolution",
      );
      const beta = JSON.parse(stdout).blastRadius.find(
        ({ name }: { name: string }) => name === "beta",
      );
      expect(beta.callResolutions[0].evidence).toMatchObject({
        filePath: "b.ts",
        calleeName: "alpha",
      });
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] uninstall leaves nothing that init made, and keeps what the project wrote (#821)",
    async () => {
      await run("init");
      await run("uninstall");
      const { stdout } = await sandbox.runGit([
        "status",
        "--porcelain",
        "-uall",
      ]);
      expect(stdout).toBe("");

      fs.writeFileSync(at("AGENTS.md"), "# Mine\n");
      await run("init", "--platform=codex");
      expect(read("AGENTS.md")).toContain("docuvia:start");
      await run("uninstall");
      expect(read("AGENTS.md")).toBe("# Mine\n");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-transition] init brings the instructions up to date, and saves edited ones (#828)",
    async () => {
      expect(AGENT_INSTRUCTIONS).toContain("npx.cmd");
      const old = AGENT_INSTRUCTIONS.replace(/In Windows PowerShell.*\n\n/, "");
      fs.writeFileSync(at("AGENTS.md"), `# Mine\n${old}after\n`);
      await run("init", "--platform=codex");
      expect(read("AGENTS.md")).toBe(`# Mine\n${AGENT_INSTRUCTIONS}after\n`);
      expect(fs.existsSync(at("AGENTS.md.bak"))).toBe(false);

      const edited = AGENT_INSTRUCTIONS.replace(
        "Find code",
        "Ask us. Find code",
      );
      fs.writeFileSync(at("AGENTS.md"), edited);
      await run("init", "--platform=codex");
      expect(read("AGENTS.md")).toBe(AGENT_INSTRUCTIONS);
      expect(read("AGENTS.md.bak")).toBe(edited);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each([
    ["the document has the short form", "cli -o out.txt", true],
    ["the document has the long form", "cli --out out.txt", true],
    ["another program has a flag of that name", "curl -o out.txt", false],
  ])(
    "[boundary] review and a lost short flag, when %s (#822)",
    async (_name, example, isReported) => {
      const option = (flags: string) =>
        fs.writeFileSync(at("src/cli.js"), `program.option("${flags}");\n`);
      fs.mkdirSync(at("src"));
      fs.writeFileSync(
        at("package.json"),
        '{"name":"cli","version":"1.0.0","bin":{"cli":"src/cli.js"}}\n',
      );
      fs.writeFileSync(at("README.md"), `Run \`${example}\`\n`);
      option("-o, --out <file>");
      await commit();
      await run("init", "--platform=");
      option("--out <file>");
      await commit();
      const { text } = await run("review", "HEAD~1");
      expect(text.includes("short form -o")).toBe(isReported);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

import fs from "node:fs";
import path from "node:path";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_INSTRUCTIONS } from "../../src/constants/init-templates.js";
import { GitConstants } from "@workspace/contracts";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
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

      // The first backup stays, also when uninstall makes another one.
      fs.writeFileSync(at("AGENTS.md"), `# Mine\n${AGENT_INSTRUCTIONS}`);
      await run("uninstall", "--keep-db");
      expect(read("AGENTS.md.bak")).toBe(edited);
      expect(read("AGENTS.md")).toBe("# Mine\n");

      // Without a backup, nothing that somebody wrote is replaced or removed.
      fs.rmSync(at("AGENTS.md.bak"));
      fs.mkdirSync(at("AGENTS.md.bak"));
      fs.writeFileSync(at("AGENTS.md"), edited);
      await run("init", "--platform=codex");
      expect(read("AGENTS.md")).toBe(edited);
      await run("uninstall", "--keep-db");
      expect(read("AGENTS.md")).toBe(edited);

      // A doubled block goes completely.
      fs.writeFileSync(
        at("AGENTS.md"),
        `${AGENT_INSTRUCTIONS}MIDDLE\n${AGENT_INSTRUCTIONS}`,
      );
      await run("uninstall", "--keep-db");
      expect(read("AGENTS.md")).toBe("MIDDLE\n");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each([
    ["the document has the short form", "cli -o out.txt", true],
    ["the document has the long form", "cli --out out.txt", true],
    ["another program has a flag of that name", "curl -o out.txt", false],
    ["only a longer word has the name", "curl -o out.txt client", false],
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

const SHARING_STEPS = [
  "hooks check tier-b-c-prepush",
  "analyze --escalate-to-lsp --fallback-ast",
  "snapshot",
  "sync-knowledge",
];

/** TDD-SOURCE: #818, #831 and #832. The project had its own hooks before `init`; they are started by
 *  a real commit and a real push. */
describe("Docuvia next to the hooks of the project", () => {
  let sandbox: TestSandbox;
  let calls: string;

  const at = (file: string) => path.join(sandbox.dir, file);
  const hookFile = (name: string) => at(`.git/hooks/${name}`);
  const readHook = (name: string) => fs.readFileSync(hookFile(name), "utf8");
  const writeHook = (name: string, text: string) =>
    fs.writeFileSync(hookFile(name), text, { mode: 0o755 });
  const init = () => sandbox.runDistCli(["init", "--platform="]);
  const ran = () => fs.readFileSync(calls, "utf8").split("\n").filter(Boolean);
  const git = (...args: string[]) =>
    execa("git", args, {
      cwd: sandbox.dir,
      reject: false,
      all: true,
      env: { DOCUVIA_TEST_CALLS: calls.replaceAll("\\", "/") },
    });
  const push = () => git("push", "origin", "HEAD:main");
  const isPushed = async () =>
    (await git("ls-remote", "origin", "main")).stdout !== "";
  const doctor = async (...flags: string[]) => {
    const result = await sandbox.runDistCli(["doctor", ...flags], {
      reject: false,
    });
    return result.stdout + result.stderr;
  };

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({
      initGit: true,
      files: { "a.ts": "export const a = 1;\n", ".git/calls": "" },
    });
    calls = at(".git/calls");
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-qm", "initial"]);
    await sandbox.runGit(["init", "-q", "--bare", ".git/remote"]);
    await sandbox.runGit(["remote", "add", "origin", ".git/remote"]);
    fs.mkdirSync(at("node_modules/.bin"), { recursive: true });
    fs.writeFileSync(
      at("node_modules/.bin/docuvia"),
      `#!/bin/sh\necho "$*" >> "$DOCUVIA_TEST_CALLS"\n`,
      { mode: 0o755 },
    );
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it.each([
    ["exits with 0", "echo own-check\nexit 0\n", 0],
    ["has no exit", "echo own-check\n", 0],
    ["ends with a failed check", "echo own-check\nfalse\n", 1],
    ["exits with 3", "echo own-check\nexit 3\n", 1],
    ["stops at a failed check", "set -e\necho own-check\nfalse\ntrue\n", 1],
    ["is in another folder", "echo own-check\ncd .git\n", 0],
  ])(
    "[state-diff] a pre-push hook that %s decides about the push, and Docuvia shares only after it",
    async (_name, body, exitCode) => {
      writeHook("pre-push", `#!/bin/sh\n${body}`);
      await init();

      const result = await push();

      expect(result.exitCode).toBe(exitCode);
      expect(result.all).toContain("own-check");
      expect(await isPushed()).toBe(exitCode === 0);
      expect(ran()).toEqual(exitCode === 0 ? SHARING_STEPS : []);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each(["exit 0", "exec true", "false"])(
    "[state-diff] a commit updates the graph when the hook of the project says: %s",
    async (body) => {
      writeHook("post-commit", `#!/bin/sh\n${body}\n`);
      await init();
      await git("commit", "-q", "--allow-empty", "-m", "next");
      await vi.waitFor(
        () => expect(ran()).toEqual(["analyze", "analyze --flush-staged-l3"]),
        10_000,
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each(["init", "doctor --fix"])(
    "[state-transition] doctor reports hooks that an earlier version put at the end, and %s repairs them",
    async (repair) => {
      const own = "#!/bin/sh\necho own-check\nexit 0\n";
      const blocks = {
        "post-commit": GitConstants.POST_COMMIT_HOOK_CONTENT,
        "post-merge": GitConstants.POST_MERGE_HOOK_CONTENT,
        "pre-push": GitConstants.APPENDED_PRE_PUSH_HOOK_CONTENT,
      };
      await init();
      for (const [name, block] of Object.entries(blocks))
        writeHook(name, own + block);
      const before = await doctor();
      expect(before).toMatch(/ git_hook[^\n]*FAIL/);
      expect(before).toMatch(/pre_push_hook[^\n]*FAIL/);

      await sandbox.runDistCli(repair.split(" "), { reject: false });
      // One repair at a time is reported; the second run reaches the merge hook.
      await sandbox.runDistCli(repair.split(" "), { reject: false });

      const after = await doctor();
      expect(after).toMatch(/ git_hook[^\n]*PASS/);
      expect(after).toMatch(/pre_push_hook[^\n]*PASS/);
      for (const name of Object.keys(blocks)) {
        expect(readHook(name)).toMatch(/^#!\/bin\/sh\n# Docuvia /);
        expect(readHook(name).split("# Docuvia ")).toHaveLength(2);
      }
      await sandbox.runDistCli(["uninstall", "--keep-db"]);
      for (const name of Object.keys(blocks)) expect(readHook(name)).toBe(own);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] leaves a hook in another language alone, says so, and restores a broken one",
    async () => {
      const own = `#!/usr/bin/env node\nconsole.log("own-check");\n`;
      writeHook("pre-push", own);
      writeHook("post-commit", own);

      const { stdout, stderr } = await init();

      expect(readHook("pre-push")).toBe(own);
      expect(readHook("post-commit")).toBe(own);
      expect(stdout + stderr).toContain("pre-push hook is not a shell script");
      expect(stdout + stderr).not.toContain('"level"');
      expect(await doctor()).toMatch(/ git_hook[^\n]*FAIL/);
      expect((await push()).exitCode).toBe(0);

      writeHook("pre-push", own + GitConstants.APPENDED_PRE_PUSH_HOOK_CONTENT);
      expect((await push()).exitCode).toBe(1);
      expect(await doctor()).toMatch(/pre_push_hook[^\n]*FAIL/);
      await init();
      expect(readHook("pre-push")).toBe(own);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each([
    ["exec", "exec true\n"],
    ["its own EXIT trap", "trap 'echo mine' EXIT\n"],
  ])(
    "[error-handling] doctor fails for a pre-push hook with %s once sharing is on",
    async (_name, body) => {
      writeHook("pre-push", `#!/bin/sh\n${body}`);
      await init();
      expect(await doctor()).toMatch(/pre_push_hook[^\n]*PASS/);
      await sandbox.runDistCli(["hooks", "enable", "tier-b-c-prepush"]);
      expect(await doctor()).toMatch(/pre_push_hook[^\n]*FAIL/);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

/** TDD-SOURCE: #824 and #825. */
describe("answers while the working tree changes or cannot be written", () => {
  let sandbox: TestSandbox;
  const at = (file: string) => path.join(sandbox.dir, file);
  const query = async (...flags: string[]) =>
    JSON.parse(
      (await sandbox.runDistCli(["query", "alpha", "--format=json", ...flags]))
        .stdout,
    );
  const callers = (result: { context: { incoming: { name: string }[] } }) =>
    result.context.incoming.map(({ name }) => name).sort();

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
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-qm", "initial"]);
    await sandbox.runDistCli(["init", "--platform=claude"]);
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  const change = () =>
    fs.writeFileSync(
      at("c.ts"),
      'import { alpha } from "./a";\nexport function gamma() {\n  return alpha();\n}\n',
    );

  it(
    "[state-transition] a quick query answers from the last commit, and the next one knows the change",
    async () => {
      change();
      const first = await query("--quick");
      expect(callers(first)).toContain("beta");
      expect(callers(first)).not.toContain("gamma");
      expect(first.uncommittedNotIncluded).toMatchObject({ changedFiles: 1 });

      await vi.waitFor(
        async () => {
          const later = await query("--quick");
          expect(callers(later)).toContain("gamma");
          expect(later.uncommittedNotIncluded).toBeUndefined();
        },
        { timeout: 60_000, interval: 500 },
      );
      const left = fs.readdirSync(at(".docuvia/worktree"));
      expect(left.filter((file) => /tmp|lock|failed/.test(file))).toEqual([]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.skipIf(process.platform === "win32")(
    "[error-handling] the search hook says so when no answer came in time",
    async () => {
      fs.mkdirSync(at("node_modules/.bin"), { recursive: true });
      fs.writeFileSync(
        at("node_modules/.bin/docuvia"),
        "#!/bin/sh\nexec sleep 30\n",
        { mode: 0o755 },
      );
      const { stdout } = await execa(
        "node",
        [".claude/hooks/docuvia-hook.js"],
        {
          cwd: sandbox.dir,
          env: { CLAUDE_PROJECT_DIR: sandbox.dir },
          input: JSON.stringify({
            tool_name: "Grep",
            tool_input: { pattern: "alpha" },
          }),
        },
      );
      expect(JSON.parse(stdout).hookSpecificOutput.additionalContext).toContain(
        "unknown here, not absent",
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each(["impact alpha", "query alpha", "status", "review HEAD", "doctor"])(
    "[error-handling] %s answers when its log cannot be written",
    async (command) => {
      const name = command.split(" ")[0];
      const log = at(`.docuvia/logs/${name}.log`);
      fs.rmSync(log, { force: true });
      fs.mkdirSync(log);
      const { stdout, stderr } = await sandbox.runDistCli(command.split(" "), {
        reject: false,
      });
      expect(stdout + stderr).not.toMatch(/✖ [^\n]*failed: /i);
      expect(stdout.length).toBeGreaterThan(100);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // Windows has no permission bits, and root ignores them.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "[error-handling] a folder that may only be read still gives answers, also with changes",
    async () => {
      change();
      await execa("chmod", ["-R", "a-w", at(".docuvia")]);
      try {
        const result = await query();
        expect(callers(result)).toContain("beta");
        expect(result.uncommittedNotIncluded).toMatchObject({
          changedFiles: 1,
        });
        for (const command of ["impact alpha", "status", "review HEAD"]) {
          const { exitCode } = await sandbox.runDistCli(command.split(" "), {
            reject: false,
          });
          expect([command, exitCode]).toEqual([command, 0]);
        }
      } finally {
        await execa("chmod", ["-R", "u+w", at(".docuvia")]);
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

/** TDD-SOURCE: #815. The owner decided on 2026-12-31: an update never adds a wrong link; after a very
 *  large change some may be missing, and then `status` and `impact` say so. */
describe("an update against a new graph of the same commit", () => {
  let sandbox: TestSandbox;
  const write = (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files))
      fs.writeFileSync(path.join(sandbox.dir, name), text);
  };
  const commit = async () => {
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-qm", "change"]);
  };
  const callersOf = async (name: string, file: string) => {
    const { stdout } = await sandbox.runDistCli([
      "query",
      name,
      `--path=${file}`,
      "--format=json",
    ]);
    const { context } = JSON.parse(stdout);
    return (context?.incoming ?? [])
      .filter((edge: { linkType: string }) => edge.linkType === "calls")
      .map((edge: { name: string }) => edge.name)
      .sort();
  };
  const status = async () => (await sandbox.runDistCli(["status"])).stdout;

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({ initGit: true, files: {} });
    await sandbox.runGit(["config", "core.hooksPath", "no-hooks"]);
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[boundary] a method with a common name keeps its callers, because the type of the receiver is known",
    async () => {
      write({
        "client.ts":
          "export class Client {\n  start() {\n    return 1;\n  }\n}\n",
        "use.ts":
          'import { Client } from "./client";\nexport function run(client: Client) {\n  return client.start();\n}\n',
        ...Object.fromEntries(
          Array.from({ length: 30 }, (_, i) => [
            `other${i}.ts`,
            `export class Other${i} {\n  start() {\n    return ${i};\n  }\n}\n`,
          ]),
        ),
      });
      await commit();
      await sandbox.runDistCli(["init", "--platform="]);
      expect(await callersOf("start", "client.ts")).toEqual(["run"]);

      write({
        "client.ts":
          "export class Client {\n  start() {\n    return 2;\n  }\n}\n",
      });
      await commit();
      await sandbox.runDistCli(["analyze"]);
      expect(await callersOf("start", "client.ts")).toEqual(["run"]);
      expect(await status()).not.toContain("Calls Not Checked Again");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[stress][state-transition] a very large change adds no wrong link, says what may be missing, and --force ends that",
    async () => {
      const callers = Object.fromEntries(
        Array.from({ length: 135 }, (_, i) => [
          `use${i}.ts`,
          `import { Hub } from "./hub";\nexport function use${i}(hub: Hub) {\n  return hub.work();\n}\n`,
        ]),
      );
      const own =
        'import { Hub } from "./hub";\nfunction work() {\n  return 0;\n}\nexport function mine(hub: Hub) {\n  return hub.work() + work();\n}\nexport function other(hub: Hub) {\n  return hub.work();\n}\n';
      write({
        ...callers,
        "own.ts": own,
        "hub.ts": "export class Hub {\n  work() {\n    return 1;\n  }\n}\n",
      });
      await commit();
      await sandbox.runDistCli(["init", "--platform="]);
      expect(await callersOf("work", "hub.ts")).toHaveLength(137);

      write({
        "own.ts": `${own}// changed\n`,
        "hub.ts":
          "export class Hub {\n  work() {\n    return 2;\n  }\n  more() {}\n}\n",
      });
      await commit();
      await sandbox.runDistCli(["analyze"]);

      const { stdout } = await sandbox.runDistCli([
        "query",
        "work",
        "--path=own.ts",
        "--format=json",
      ]);
      const names = JSON.parse(stdout).context.incoming.map(
        (edge: { name: string }) => edge.name,
      );
      expect(names).not.toContain("other");
      expect(await status()).toContain("Calls Not Checked Again");
      const impact = await sandbox.runDistCli([
        "impact",
        "Hub",
        "--format=json",
      ]);
      expect(
        JSON.parse(impact.stdout).lowerBoundReasons.map(
          ({ code }: { code: string }) => code,
        ),
      ).toContain("large-update");

      await sandbox.runDistCli(["analyze", "--force"]);
      expect(await callersOf("work", "hub.ts")).toHaveLength(137);
      expect(await status()).not.toContain("Calls Not Checked Again");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[happy] a call through a renamed export leads to the function, in a new graph and after an update",
    async () => {
      write({
        "origin.ts": "export function detect() {\n  return 1;\n}\n",
        "shim.ts":
          'import { detect as detectOriginal } from "./origin";\nexport { detectOriginal as detect };\n',
        "use.ts":
          'import { detect } from "./shim";\nexport function run() {\n  return detect();\n}\n',
      });
      await commit();
      await sandbox.runDistCli(["init", "--platform="]);
      expect(await callersOf("detect", "origin.ts")).toEqual(["run"]);
      fs.appendFileSync(path.join(sandbox.dir, "use.ts"), "// changed\n");
      await commit();
      await sandbox.runDistCli(["analyze"]);
      expect(await callersOf("detect", "origin.ts")).toEqual(["run"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

describe("line endings", () => {
  let sandbox: TestSandbox;
  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({ initGit: true, files: {} });
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  // TDD-SOURCE: #827, the first graph took its hashes from CRLF on the disk, an update from LF in Git
  it(
    "[state-diff] an unchanged file keeps its place in the shared graph, whatever its line endings on disk",
    async () => {
      const write = (name: string, text: string) =>
        fs.writeFileSync(
          path.join(sandbox.dir, name),
          text.replaceAll("\n", "\r\n"),
        );
      const commit = async (message: string) => {
        await sandbox.runGit(["add", "-A"]);
        await sandbox.runGit(["commit", "-qm", message]);
      };
      const shared = async (file: string) => {
        await sandbox.runDistCli(["snapshot"]);
        const { stdout } = await sandbox.runGit([
          "show",
          `docuvia-knowledge:graph/${file}`,
        ]);
        return stdout.split("\n").filter((line) => line.includes("b.ts"));
      };
      await sandbox.runGit(["config", "core.autocrlf", "true"]);
      await sandbox.runGit(["config", "core.hooksPath", "no-hooks"]);
      write("a.ts", "export function alpha() {\n  return 1;\n}\n");
      write(
        "b.ts",
        'import { alpha } from "./a";\n\nexport function beta() {\n  return alpha();\n}\n',
      );
      await commit("initial");
      await sandbox.runDistCli(["init", "--platform="]);
      const calls = await shared("call-resolutions.jsonl");
      expect(calls.join()).toContain("callSiteKey");
      const sites = calls.map((line) => JSON.parse(line).callSiteKey);

      write("a.ts", "export function alpha() {\n  return 2;\n}\n");
      await commit("body");
      await sandbox.runDistCli(["analyze"]);

      const later = await shared("call-resolutions.jsonl");
      expect(later.map((line) => JSON.parse(line).callSiteKey)).toEqual(sites);
      expect(JSON.parse(later[0]!).sourceContentHash).toBe(
        JSON.parse(calls[0]!).sourceContentHash,
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

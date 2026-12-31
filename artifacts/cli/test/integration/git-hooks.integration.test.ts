import fs from "node:fs";
import path from "node:path";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitConstants } from "@workspace/contracts";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../support/sandbox.js";

const withoutFirstLine = (block: string) => block.replace(/^#!.*\n/, "");

/** The hooks that `init` installs, started by a real commit and a real push. Only `npx` is a stand-in
 *  that writes down what it was asked to run. */
describe("the installed Git hooks", () => {
  let sandbox: TestSandbox;
  let bin: string;

  /** @param failing the commands that end with an error */
  const writeNpx = (failing: string) =>
    fs.writeFileSync(
      path.join(bin, "npx"),
      `#!/bin/sh\necho "$*" >> "$DOCUVIA_TEST_CALLS"\ncase "$*" in\n  ${failing}) exit 1 ;;\nesac\n`,
      { mode: 0o755 },
    );
  /** A real docuvia on the PATH, as on the Windows machines of CI, goes before `npx`. */
  const withoutDocuvia = (list: string) =>
    list
      .split(path.delimiter)
      .filter((dir) => !fs.existsSync(path.join(dir, "docuvia")));
  const calls = () =>
    fs
      .readFileSync(path.join(bin, "calls"), "utf8")
      .trim()
      .split("\n")
      .map((line) => line.replace("--no-install docuvia ", ""));
  const git = (...args: string[]) => {
    const PATH = Object.keys(process.env).find((k) => /^path$/i.test(k))!;
    return execa("git", args, {
      cwd: sandbox.dir,
      env: {
        [PATH]: [bin, ...withoutDocuvia(process.env[PATH]!)].join(
          path.delimiter,
        ),
        DOCUVIA_TEST_CALLS: path.join(bin, "calls").replaceAll("\\", "/"),
      },
    });
  };

  beforeEach(async () => {
    sandbox = new TestSandbox();
    await sandbox.setup({
      initGit: true,
      files: { "a.ts": "export const a = 1;\n", ".git/test/calls": "" },
    });
    bin = path.join(sandbox.dir, ".git/test");
    await sandbox.runGit(["add", "-A"]);
    await sandbox.runGit(["commit", "-qm", "initial"]);
    await sandbox.runGit(["init", "-q", "--bare", ".git/remote"]);
    await sandbox.runGit(["remote", "add", "origin", ".git/remote"]);
    const result = await sandbox.runDistCli(["init", "--platform="]);
    expect(result.stdout + result.stderr).not.toContain("Git does not track");
  }, SUBPROCESS_TEST_TIMEOUT_MS);
  afterEach(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  const hooks = ["post-commit", "post-merge", "pre-push"];
  const at = (file: string) => path.join(sandbox.dir, file);
  const init = () => sandbox.runDistCli(["init", "--platform="]);
  const doctor = async (cwd: string, fix = false) => {
    const result = await sandbox.runDistCli(
      ["doctor", ...(fix ? ["--fix"] : [])],
      { cwd, reject: false },
    );
    return result.stdout + result.stderr;
  };

  async function startIncoming(delay = false, root = sandbox.dir) {
    const other = at(".git/incoming");
    await sandbox.runGit(["worktree", "add", "-b", "incoming", other]);
    const local = path.join(root, "node_modules/.bin");
    fs.mkdirSync(local, { recursive: true });
    const cli = path.resolve(__dirname, "../../dist/cli.js");
    fs.writeFileSync(
      path.join(local, "docuvia"),
      `#!/bin/sh
echo "$*" >> "$DOCUVIA_TEST_CALLS"
${delay ? "sleep 1" : ""}
"${process.execPath.replaceAll("\\", "/")}" "${cli.replaceAll("\\", "/")}" "$@"
echo "done" >> "$DOCUVIA_TEST_CALLS"
`,
      { mode: 0o755 },
    );
    return async (name: string) => {
      const file = `${name}.ts`;
      fs.writeFileSync(path.join(other, file), `export const ${name} = 2;\n`);
      await execa("git", ["add", file], { cwd: other });
      await execa("git", ["-c", "core.hooksPath=empty", "commit", "-m", name], {
        cwd: other,
      });
    };
  }

  it.each([
    ["fast-forward pull", ["pull", "--ff-only", ".", "incoming"]],
    ["merge pull", ["pull", "--no-rebase", "--no-ff", ".", "incoming"]],
    ["merge", ["merge", "--no-ff", "incoming"]],
  ] as const)(
    "[state-diff] %s updates the graph without flushing staged decisions",
    async (name, args) => {
      const incoming = await startIncoming();
      await incoming("b");
      await git(...args);
      await vi.waitFor(
        () => expect(calls()).toEqual(["analyze", "done"]),
        15000,
      );
      expect((await sandbox.runDistCli(["status"])).stdout).toContain("fresh");
      if (name === "fast-forward pull") {
        expect(await doctor(sandbox.dir)).toMatch(
          /post_commit_ingestion[^\n]*PASS/,
        );
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] two pulls while analysis is running leave the newest graph",
    async () => {
      const incoming = await startIncoming(true);
      for (const n of [1, 2]) {
        await incoming(`file${n}`);
        await git("pull", "--ff-only", ".", "incoming");
        if (n === 1)
          await vi.waitFor(() => expect(calls()).toEqual(["analyze"]), 5000);
      }
      await vi.waitFor(
        () => expect(calls().filter((line) => line === "done")).toHaveLength(2),
        15000,
      );
      expect((await sandbox.runDistCli(["status"])).stdout).toContain("fresh");
      expect(calls()).toEqual(["analyze", "analyze", "done", "done"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  async function checkWorktree(other: string) {
    const incoming = await startIncoming(false, other);
    expect(fs.existsSync(path.join(other, ".docuvia/local.db"))).toBe(false);
    await git("-C", other, "commit", "--allow-empty", "-m", "second");
    await vi.waitFor(
      () =>
        expect(calls()).toEqual([
          "analyze",
          "done",
          "analyze --flush-staged-l3",
          "done",
        ]),
      15000,
    );
    const status = async () =>
      (await sandbox.runDistCli(["status"], { cwd: other })).stdout;
    expect(await status()).toContain("fresh");
    await incoming("b");
    await git("-C", other, "merge", "--no-ff", "incoming");
    await vi.waitFor(
      () => expect(calls().slice(4)).toEqual(["analyze", "done"]),
      15000,
    );
    expect(await status()).toContain("fresh");
  }

  it(
    "[state-diff] shared hooks build a second worktree graph without init",
    async () => {
      const other = at(".git/other");
      await sandbox.runGit(["worktree", "add", "--detach", other]);
      await checkWorktree(other);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[boundary] a second worktree without Husky dispatch reports missing hooks",
    async () => {
      const other = at(".git/other");
      const installHusky = (root: string) => {
        const dir = path.join(root, ".husky/_");
        fs.mkdirSync(dir, { recursive: true });
        for (const name of hooks) {
          fs.writeFileSync(
            path.join(dir, name),
            `#!/bin/sh\nsh -e .husky/${name} "$@"\n`,
            { mode: 0o755 },
          );
        }
      };
      installHusky(sandbox.dir);
      await sandbox.runGit(["config", "core.hooksPath", ".husky/_"]);
      const first = await init();
      await sandbox.runGit(["worktree", "add", "--detach", other]);
      const missing = await doctor(other);
      expect(missing).toContain("commits here");
      expect(missing).toContain("If the project uses husky");
      expect(
        (first.stdout + first.stderr).split("Git does not track"),
      ).toHaveLength(2);
      for (const name of hooks)
        expect(first.stdout + first.stderr).toContain(".husky/" + name);
      expect(first.stdout + first.stderr).toContain(".husky/* text eol=lf");
      // Without it, Git on Windows checks the hooks out with line endings that `sh` cannot run.
      fs.writeFileSync(at(".gitattributes"), ".husky/* text eol=lf\n");
      await sandbox.runGit([
        "add",
        ".gitattributes",
        ...hooks.map((name) => ".husky/" + name),
      ]);
      await sandbox.runGit([
        "-c",
        "core.hooksPath=.git/empty",
        "commit",
        "-m",
        "track hooks",
      ]);
      const repeated = await init();
      expect(repeated.stdout + repeated.stderr).not.toContain(
        "Git does not track",
      );
      await execa(
        "git",
        [
          "reset",
          "--hard",
          (await sandbox.runGit(["rev-parse", "HEAD"])).stdout,
        ],
        { cwd: other },
      );
      expect(await doctor(other)).toContain("commits here");
      installHusky(other);
      // husky 9 starts these files with `sh`, so they need not be executable.
      for (const name of hooks)
        fs.chmodSync(path.join(other, ".husky", name), 0o644);
      // This also installs docuvia in the worktree; a machine need not have one of its own.
      await checkWorktree(other);
      expect(await doctor(other)).toMatch(/git_hook[^\n]*PASS/);
      const clone = at(".git/clone");
      await sandbox.runGit(["clone", ".", clone]);
      installHusky(clone);
      fs.cpSync(
        path.join(other, "node_modules"),
        path.join(clone, "node_modules"),
        { recursive: true },
      );
      const before = calls();
      for (const name of hooks)
        await git(
          "-C",
          clone,
          "-c",
          "core.hooksPath=.husky/_",
          "hook",
          "run",
          name,
        );
      expect(calls()).toEqual(before);
      expect(fs.existsSync(path.join(clone, ".docuvia"))).toBe(false);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] doctor repairs a missing merge hook and uninstall preserves user lines",
    async () => {
      const file = at(".git/hooks/post-merge");
      const own = "#!/bin/sh\necho mine\n";
      const installed = `#!/bin/sh\n${withoutFirstLine(GitConstants.POST_MERGE_HOOK_CONTENT)}echo mine\n`;
      fs.writeFileSync(file, own);
      const local = at("node_modules/.bin");
      fs.mkdirSync(local, { recursive: true });
      fs.writeFileSync(path.join(local, "docuvia"), "#!/bin/sh\nexit 0\n", {
        mode: 0o755,
      });
      expect(await doctor(sandbox.dir)).toContain("post-merge");
      await doctor(sandbox.dir, true);
      expect(fs.readFileSync(file, "utf8")).toBe(installed);
      fs.writeFileSync(
        file,
        own + GitConstants.POST_MERGE_HOOK_CONTENT.replaceAll("\n", "\r\n"),
      );
      await init();
      expect(fs.readFileSync(file, "utf8")).toBe(installed);
      fs.writeFileSync(
        file,
        fs
          .readFileSync(file, "utf8")
          .replace("merge does not wait", "merge runs asynchronously"),
      );
      expect(await doctor(sandbox.dir)).toMatch(/git_hook[^\n]*PASS/);
      fs.writeFileSync(file, own + GitConstants.POST_MERGE_HOOK_CONTENT);
      const result = await sandbox.runDistCli(["uninstall", "--keep-db"]);
      expect(result.stdout + result.stderr).toContain("post-merge: removed");
      expect(fs.readFileSync(file, "utf8")).toBe(own);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  const STEPS = ["analyze", "analyze --flush-staged-l3"];

  it(
    "[happy][state-diff] a commit updates the graph, then writes the decisions that waited for it",
    async () => {
      // The one of the project, as npm and pnpm put it there.
      const local = path.join(sandbox.dir, "node_modules/.bin");
      fs.mkdirSync(local, { recursive: true });
      fs.writeFileSync(
        path.join(local, "docuvia"),
        `#!/bin/sh\necho "$*" >> "$DOCUVIA_TEST_CALLS"\nsleep 0.3\necho "end of $*" >> "$DOCUVIA_TEST_CALLS"\n`,
        { mode: 0o755 },
      );
      writeNpx("none");
      await git("commit", "-q", "--allow-empty", "-m", "next");
      // They run in the background, so that nobody waits for them; never two at once, for the memory.
      await vi.waitFor(
        () =>
          expect(calls()).toEqual(
            STEPS.flatMap((step) => [step, `end of ${step}`]),
          ),
        10_000,
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.skipIf(process.platform === "win32")(
    "[error-handling] npx looks for docuvia when it is neither in the project nor on the PATH",
    async () => {
      writeNpx("none");
      await execa("sh", ["-e", ".git/hooks/post-commit"], {
        cwd: sandbox.dir,
        extendEnv: false,
        env: {
          PATH: `${bin}:/usr/bin:/bin`,
          DOCUVIA_TEST_CALLS: path.join(bin, "calls"),
        },
      });
      await vi.waitFor(() => expect(calls()).toEqual(STEPS), 10_000);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issues #758 and #778, a graphical Git client has neither npx nor docuvia on its PATH
  it.skipIf(process.platform === "win32")(
    "[state-diff] both hooks run the docuvia of the project, also when nothing is on the PATH",
    async () => {
      const local = path.join(sandbox.dir, "node_modules/.bin");
      fs.mkdirSync(local, { recursive: true });
      fs.writeFileSync(
        path.join(local, "docuvia"),
        `#!/bin/sh\necho "$*" >> "$DOCUVIA_TEST_CALLS"\n`,
        { mode: 0o755 },
      );
      const run = (hook: string) =>
        execa("sh", ["-e", `.git/hooks/${hook}`], {
          cwd: sandbox.dir,
          extendEnv: false,
          env: {
            PATH: "/usr/bin:/bin",
            DOCUVIA_TEST_CALLS: path.join(bin, "calls"),
          },
        });
      await run("post-commit");
      await vi.waitFor(() => expect(calls()).toEqual(STEPS), 10_000);
      await run("pre-push");
      expect(calls().slice(STEPS.length)).toEqual([
        "hooks check tier-b-c-prepush",
        "analyze --escalate-to-lsp --fallback-ast",
        "snapshot",
        "sync-knowledge",
      ]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.skipIf(process.platform === "win32").each([
    ["on", 1],
    ["off", 0],
  ])(
    "[error-handling] a push without docuvia says so when sharing is %s",
    async (state, times) => {
      await sandbox.runDistCli([
        "hooks",
        state === "on" ? "enable" : "disable",
        "tier-b-c-prepush",
      ]);
      const { all, exitCode } = await execa(
        "sh",
        ["-e", ".git/hooks/pre-push"],
        {
          cwd: sandbox.dir,
          extendEnv: false,
          env: { PATH: "/usr/bin:/bin" },
          all: true,
        },
      );
      expect(exitCode).toBe(0);
      expect(all!.split("did not share the graph")).toHaveLength(times + 1);
      if (times === 0) expect(all).toBe("");
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it.each([
    ["sharing is off", "*hooks*", ["hooks check tier-b-c-prepush"], false],
    [
      "sharing is on",
      "none",
      [
        "hooks check tier-b-c-prepush",
        "analyze --escalate-to-lsp --fallback-ast",
        "snapshot",
        "sync-knowledge",
      ],
      false,
    ],
    [
      "a step fails",
      "*snapshot*",
      [
        "hooks check tier-b-c-prepush",
        "analyze --escalate-to-lsp --fallback-ast",
        "snapshot",
      ],
      true,
    ],
  ])(
    "[error-handling] a push always arrives, when %s",
    async (_when, failing, expected, warns) => {
      writeNpx(failing);
      const push = await git("push", "origin", "HEAD:main");

      expect(calls()).toEqual(expected);
      expect(`${push.stdout}${push.stderr}`.includes("docuvia doctor")).toBe(
        warns,
      );
      const { stdout } = await git("ls-remote", "origin", "main");
      expect(stdout).toContain((await git("rev-parse", "HEAD")).stdout);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  // TDD-SOURCE: issue #756, tracked hooks become CRLF on Windows
  it.each([
    ["the hook of 1.39.2", GitConstants.PARALLEL_POST_COMMIT_HOOK_CONTENT],
    ["the hook of 1.39.10", GitConstants.PATH_ONLY_POST_COMMIT_HOOK_CONTENT],
    ["the current hook", GitConstants.POST_COMMIT_HOOK_CONTENT],
  ])(
    "[state-diff][invalid-input] replaces and removes %s with CRLF line endings, and keeps the rest",
    async (_name, block) => {
      const hook = path.join(sandbox.dir, ".git/hooks/post-commit");
      const push = path.join(sandbox.dir, ".git/hooks/pre-push");
      const crlf = (text: string) => text.replaceAll("\n", "\r\n");
      const own = "#!/bin/sh\r\necho mine\r\n";
      fs.writeFileSync(hook, own + crlf(block));
      fs.writeFileSync(push, crlf(GitConstants.PRE_PUSH_HOOK_CONTENT));
      await sandbox.runDistCli(["init", "--platform="]);
      expect(fs.readFileSync(hook, "utf8")).toBe(
        `#!/bin/sh\r\n${withoutFirstLine(GitConstants.POST_COMMIT_HOOK_CONTENT)}echo mine\r\n`,
      );
      expect(fs.readFileSync(push, "utf8")).toBe(
        GitConstants.PRE_PUSH_HOOK_CONTENT,
      );
      fs.writeFileSync(hook, own + crlf(block));
      await sandbox.runDistCli(["uninstall", "--keep-db"]);
      expect(fs.readFileSync(hook, "utf8")).toBe(own);
      expect(fs.existsSync(push)).toBe(false);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import process from "process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DOCUVIA_HOOK_JS } from "../../../src/constants/init-templates.js";

// TDD-SOURCE: issue #644 the hook read a field Claude Code does not send, and printed plain text
// that Claude Code does not pass on. Inputs below have the shape Claude Code sends.

/** Stands in for npx: prints the query target back inside a real-looking answer. */
const FAKE_NPX = `#!/bin/sh
case "$4" in
  slow) sleep 20 ;;
  broken) exit 1 ;;
  unknown) printf '<docuvia_context>\\n</docuvia_context>\\n' ;;
  similar) echo '<docuvia_context><l2_module name="other" match_type="keyword"/></docuvia_context>' ;;
  quoted) echo '<docuvia_context><l2_module match_type="keyword"/><l3_decision >match_type="exact"</l3_decision></docuvia_context>' ;;
  lonely) echo '<docuvia_context><l2_module match_type="exact"/><incoming note="none"/></docuvia_context>' ;;
  copied) echo '<docuvia_context><l2_module name="copied" file="plugins/a/x.ts" match_type="exact"/><caller /></docuvia_context>' ;;
  large) printf '<docuvia_context><l2_module match_type="exact"/><caller />'; head -c 9000 /dev/zero | tr '\\0' x ;;
  *) echo "<docuvia_context><l2_module name=\\"$4\\" match_type=\\"exact\\"/><caller /></docuvia_context>" ;;
esac
`;

// A shell script cannot stand in for npx.cmd; package-install.test.ts runs the real one there.
describe.skipIf(process.platform === "win32")(
  "DOCUVIA_HOOK_JS output (#644)",
  () => {
    let dir: string;
    beforeEach(() => {
      dir = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-hook-output-")),
      );
      fs.mkdirSync(path.join(dir, "bin"));
      fs.writeFileSync(path.join(dir, "bin", "npx"), FAKE_NPX, { mode: 0o755 });
      fs.writeFileSync(path.join(dir, "hook.js"), DOCUVIA_HOOK_JS);
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    const runRaw = (input: string) =>
      execFileSync(process.execPath, [path.join(dir, "hook.js")], {
        cwd: os.tmpdir(),
        env: {
          ...process.env,
          CLAUDE_PROJECT_DIR: dir,
          // Not the PATH of this machine, which can have a real docuvia.
          PATH: [path.join(dir, "bin"), "/usr/bin", "/bin"].join(":"),
        },
        input,
        encoding: "utf-8",
      });
    const run = (tool_name: string, tool_input: object) =>
      runRaw(
        JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name,
          tool_input,
        }),
      );
    const contextOf = (output: string): string => {
      const { hookSpecificOutput } = JSON.parse(output);
      expect(hookSpecificOutput.hookEventName).toBe("PreToolUse");
      return hookSpecificOutput.additionalContext;
    };

    it.each([
      ["Grep", { pattern: "verifyToken" }, "verifyToken"],
      ["Grep", { pattern: "^verifyToken$" }, "verifyToken"],
      ["Grep", { pattern: "func\\s+verifyToken\\(" }, "verifyToken"],
      [
        "Bash",
        { command: "cd src && grep -rn 'verifyToken' ." },
        "verifyToken",
      ],
      ["Bash", { command: "rg --type=ts verifyToken" }, "verifyToken"],
      ["PowerShell", { command: "rg verifyToken src" }, "verifyToken"],
      [
        "PowerShell",
        { command: "Select-String -Path src/*.ts -Pattern 'verifyToken'" },
        "verifyToken",
      ],
      [
        "PowerShell",
        { command: 'gci -r *.ts | sls "func verifyToken" | select -First 5' },
        "verifyToken",
      ],
    ])("[happy] %s %j looks up %s", (tool, input, target) => {
      expect(contextOf(run(tool, input))).toContain(`name="${target}"`);
    });

    it.each([
      ["skills", false],
      ["plugins/a/x.ts.old", false],
      ["plugins", true],
      ["plugins/a/x.ts", true],
      [undefined, true],
      [".", true],
    ])(
      "[boundary] a search in %s gets the graph data of plugins/a/x.ts: %s",
      (folder, isShown) => {
        const output = run("Grep", { pattern: "copied", path: folder });
        expect(output.includes("plugins/a/x.ts")).toBe(isShown);
      },
    );

    // TDD-SOURCE: issue #778 without npx, or with docuvia in a folder that npx does not know,
    // the hook found nothing and did not say so
    it.each(["bin", "node_modules/.bin"])(
      "[happy] uses the docuvia in %s before it asks npx",
      (folder) => {
        fs.mkdirSync(path.join(dir, folder), { recursive: true });
        fs.writeFileSync(
          path.join(dir, folder, "docuvia"),
          FAKE_NPX.replaceAll("$4", "$2").replaceAll(
            "<caller />",
            "<caller direct />",
          ),
          { mode: 0o755 },
        );
        fs.rmSync(path.join(dir, "bin", "npx"));
        expect(contextOf(run("Grep", { pattern: "verifyToken" }))).toContain(
          "<caller direct />",
        );
      },
    );

    it("[happy] looks up a file by its path in the project, not by where the agent stands", () => {
      const file_path = path.join(dir, "src", "a b.ts");
      expect(contextOf(run("Read", { file_path }))).toContain(
        'name="src/a b.ts"',
      );
    });

    it.each([
      ["Grep", { pattern: "foo.*bar" }],
      ["Grep", { pattern: "TODO|FIXME" }],
      ["Grep", {}],
      ["Bash", { command: "npm test" }],
      ["PowerShell", { command: "Get-ChildItem -Recurse" }],
      ["PowerShell", { command: "sls -Path verifyToken.ts" }],
      ["PowerShell", { command: "sls 'verifyToken','other' a.ts" }],
      ["PowerShell", { command: "sls 'verifyToken|other' a.ts" }],
      ["Glob", { pattern: "**/*.ts" }],
      ["Read", { file_path: "/etc/hosts" }],
    ])("[boundary] %s %j is not a lookup of one name", (tool, input) => {
      expect(run(tool, input)).toBe("");
    });

    it.each(["unknown", "similar", "quoted", "lonely", "broken"])(
      "[error-handling] prints nothing when the graph answer is %s",
      (pattern) => {
        expect(run("Grep", { pattern })).toBe("");
      },
    );

    it.each([
      "",
      "not json",
      "null",
      "[]",
      '{"tool_name":"Grep"}',
      '{"tool_name":"Grep","tool_input":{"pattern":7}}',
    ])("[invalid-input] prints nothing for %j", (input) => {
      expect(runRaw(input)).toBe("");
    });

    describe("in one session (#647)", () => {
      const ask = (fields: object, pattern = "verifyToken") =>
        runRaw(
          JSON.stringify({
            session_id: "s1",
            tool_name: "Grep",
            tool_input: { pattern },
            ...fields,
          }),
        );
      const shown = () => path.join(dir, ".docuvia", "context-shown.json");
      beforeEach(() => fs.mkdirSync(path.join(dir, ".docuvia")));

      it("[state-diff] adds the same content once, and other content again", () => {
        expect(ask({})).not.toBe("");
        expect(ask({})).toBe("");
        expect(ask({}, "otherName")).not.toBe("");
        expect(ask({ session_id: "s2" })).not.toBe("");
      });

      it("[boundary] a subagent has a context of its own", () => {
        expect(ask({})).not.toBe("");
        expect(ask({ agent_id: "a1" })).not.toBe("");
        expect(ask({ agent_id: "a1" })).toBe("");
      });

      it("[boundary] adds it again after an hour, and forgets old entries", () => {
        ask({});
        const [key] = Object.keys(JSON.parse(fs.readFileSync(shown(), "utf8")));
        const old = Date.now() - 61 * 60 * 1000;
        fs.writeFileSync(shown(), JSON.stringify({ [key]: old, gone: old }));
        expect(ask({})).not.toBe("");
        expect(
          Object.keys(JSON.parse(fs.readFileSync(shown(), "utf8"))),
        ).toEqual([key]);
      });

      it.each(["not json", "null", "[]", '{"x":"y"}'])(
        "[invalid-input] still answers when its own file holds %s",
        (content) => {
          fs.writeFileSync(shown(), content);
          expect(ask({})).not.toBe("");
          expect(ask({})).toBe("");
        },
      );

      it("[error-handling] answers every time when it cannot remember", () => {
        fs.rmSync(path.join(dir, ".docuvia"), { recursive: true });
        expect(ask({})).not.toBe("");
        expect(ask({})).not.toBe("");
      });
    });

    it("[error-handling] gives up before the host's 5 second limit", () => {
      const start = Date.now();
      expect(contextOf(run("Grep", { pattern: "slow" }))).toContain(
        "unknown here, not absent",
      );
      expect(Date.now() - start).toBeLessThan(15_000);
    });

    it("[boundary] cuts a long answer and says so", () => {
      const context = contextOf(run("Grep", { pattern: "large" }));
      expect(context.length).toBeLessThan(4_300);
      expect(context).toContain("[cut;");
    });
  },
);

function toolCall(command: string, folder?: string) {
  if (command === "Grep")
    return {
      tool_name: command,
      tool_input: { pattern: "function gitBlobOid", path: folder },
    };
  return {
    tool_name: command.includes("Select-String") ? "PowerShell" : "Bash",
    tool_input: { command },
  };
}

describe("Claude Code PreToolUse search scope (#644)", () => {
  it.each([
    ["git log --oneline -60 | grep -v release", ""],
    ["npm test 2>&1 | grep pass", ""],
    ["a | grep alpha", ""],
    ["a | grep alpha -", ""],
    ["echo 'grep alpha src'", ""],
    ["grep 'alpha src", ""],
    ["a | grep alpha > log", ""],
    ["a |& grep alpha", ""],
    ["a | sort | rg alpha", ""],
    ["grep -v alpha src", ""],
    ["rg --invert-match alpha src", ""],
    ["grep -rnv alpha src", ""],
    ["rg -vn alpha src", ""],
    ["a | rg -r alpha beta", ""],
    ["a | grep -r alpha", "alpha"],
    ["a | grep alpha src", ""],
    ["a | grep alpha -A 5", ""],
    ["a | grep alpha -m 1", ""],
    ["a | grep alpha &>/dev/null", ""],
    ['x="$(git log | grep alpha)"', ""],
    ["echo $(git log | grep alpha) done", ""],
    ['cat log | grep "$(date)" && rg "alpha" src', "alpha"],
    ['grep -rn alpha "$(pwd)/src"', "alpha"],
    ['echo "$(grep -rn alpha src | head)"', "alpha"],
    ["grep alpha src 2>/dev/null -v", ""],
    ["grep -n alpha src/a.ts # comment -v", "alpha"],
    ["rg -nr alpha beta src", ""],
    ['Get-Content "C:\\logs\\" | Select-String "alpha"', ""],
    ["(Get-ChildItem src) | Select-String alpha", "alpha"],
    ["Select-String '\\balpha\\b' src", "alpha"],
    ["a || grep -rn alpha src", "alpha"],
    ["a && grep alpha src", "alpha"],
    ['grep -rn "alpha|b" src', "alpha"],
    ["a | grep alpha && rg beta src", "beta"],
    ["grep alpha src -v", ""],
    ["x=$(git log | grep alpha)", ""],
    ["a | grep alpha 2>&1 | head", ""],
    ["git grep alpha", "alpha"],
    ["cd src && (grep -rn alpha .)", "alpha"],
    ["git ls-files | xargs grep -n alpha", "alpha"],
    ['grep -rn --include="*.test.ts" alpha src', "alpha"],
    ["grep -rn alpha src 2>&1 | head", "alpha"],
    ["grep -rn 'alpha\\|b' src | grep -v beta", "alpha"],
    ["echo it's; grep -rn alpha src", "alpha"],
    ["Get-Content log | Select-String alpha", ""],
    ["Select-String -NotMatch alpha src", ""],
    ["(Select-String alpha src).Line", "alpha"],
    ["Get-ChildItem | Where-Object Length | Select-String alpha", "alpha"],
    ["Get-ChildItem src | Select-String alpha", "alpha"],
    ["Grep", "", "../outside"],
    ["Grep", process.platform === "win32" ? "" : "gitBlobOid", "skills%name"],
    ["Grep", "gitBlobOid", "skills"],
    ["Grep", "gitBlobOid", "plugins"],
    ["Grep", "gitBlobOid", "skills/docs"],
    ["Grep", "gitBlobOid"],
    ["grep -rn alpha src", "alpha", "src"],
    ["grep -rn 'alpha' ./src/ | head -5", "alpha", "src"],
    ["git grep -n alpha -- src 2>/dev/null", "alpha", "src"],
    ["git log | grep beta; rg alpha src # why", "alpha", "src"],
    ["grep -rn alpha src docs", "alpha"],
    ["grep -rn alpha src/*.ts", "alpha"],
    ["rg alpha -A 5", "alpha"],
    ["grep -rn alpha .", "alpha"],
  ])("[boundary] %s queries %s once at %s", (command, expected, folder) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-search-"));
    try {
      const bin = path.join(dir, "node_modules", ".bin");
      fs.mkdirSync(bin, { recursive: true });
      const log = path.join(dir, "calls");
      if (folder === "src") fs.mkdirSync(path.join(dir, "src"));
      const fake = path.join(bin, "docuvia");
      const windows = process.platform === "win32";
      fs.writeFileSync(
        fake,
        '#!/usr/bin/env node\nrequire("fs").appendFileSync("calls", JSON.stringify(process.argv.slice(2)))',
        { mode: 0o755 },
      );
      if (windows)
        fs.writeFileSync(
          fake + ".cmd",
          '@"' + process.execPath + '" "%~dp0docuvia" %*',
        );
      const script = path.join(dir, "hook.cjs");
      fs.writeFileSync(script, DOCUVIA_HOOK_JS);
      const { tool_name, tool_input } = toolCall(command, folder);
      execFileSync(process.execPath, [script], {
        env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
        input: JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name,
          tool_input,
        }),
      });
      const args = expected
        ? ["query", expected, "--format=prompt", "--quick"]
        : [];
      if (folder && expected) args.push("--path=" + folder);
      expect(fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "").toBe(
        expected ? JSON.stringify(args) : "",
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

it("[boundary] a long command with many options is read without delay", () => {
  const started = Date.now();
  execFileSync(process.execPath, ["-e", DOCUVIA_HOOK_JS.replace(/^#!.*/, "")], {
    input: JSON.stringify({
      tool_name: "Bash",
      tool_input: { command: "grep" + ' --include="*.ts"'.repeat(60) + " -z" },
    }),
    timeout: 20_000,
  });
  // It took minutes when every option doubled the number of ways to read the command.
  expect(Date.now() - started).toBeLessThan(20_000);
});

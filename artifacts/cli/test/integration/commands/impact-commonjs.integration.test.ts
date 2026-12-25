import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { execa } from "execa";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../../support/sandbox.js";

const FILES: Record<string, string> = {
  "lib/store.js": `
function save() {}
function load() {}
function drop() {}
module.exports = { save, load, drop };
`,
  "lib/whole.js": `const store = require('./store');\nstore.save();\n`,
  "lib/named.js": `const { load = null, drop: remove = null } = require("./store");\nfunction go() { load(); remove(); }\nmodule.exports = { go };\n`,
  "lib/inline.js": `function later() { return require('./store').save(); }\nmodule.exports = { later };\n`,
  "lib/effect.js": `require('./store');\n`,
  "lib/computed.js": `const name = './store';\nconst x = require(name);\nmodule.exports = x;\n`,
  "lib/missing.js": `const gone = require('./does-not-exist');\ngone.save();\n`,
  "lib/other.js": `const { save } = require('left-pad');\nsave();\n`,
  "lib/lonely.js": `function save() {}\nmodule.exports = {};\n`,
};

describe("docuvia impact on a CommonJS project (#609)", () => {
  const sandbox = new TestSandbox();

  async function dependents(target: string): Promise<string[]> {
    const { stdout } = await sandbox.runCli([
      "impact",
      target,
      "--format=json",
    ]);
    const { blastRadius } = JSON.parse(stdout) as {
      blastRadius: Array<{ name: string; edgeSource?: string }>;
    };
    return blastRadius
      .filter(({ edgeSource }) => edgeSource === undefined)
      .map(({ name }) => name)
      .sort();
  }

  beforeAll(async () => {
    await sandbox.setup({ initGit: true });
    for (const [file, content] of Object.entries(FILES)) {
      const target = resolve(sandbox.dir, file);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, "utf-8");
    }
    await execa("git", ["add", "-A"], { cwd: sandbox.dir });
    await execa("git", ["commit", "-q", "--no-verify", "-m", "files"], {
      cwd: sandbox.dir,
    });
    await sandbox.runCli(["init", "--platform="]);
  }, SUBPROCESS_TEST_TIMEOUT_MS);

  afterAll(() => sandbox.teardown(), SUBPROCESS_TEST_TIMEOUT_MS);

  it(
    "[happy] a file is reached by whole, destructured, inline and side-effect requires",
    async () => {
      expect(await dependents("lib/store.js")).toEqual([
        "lib/effect.js",
        "lib/inline.js",
        "lib/named.js",
        "lib/whole.js",
      ]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] a same-named function nobody requires has no dependents",
    async () => {
      expect(await dependents("lib/lonely.js")).toEqual([]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[error-handling] missing, external and computed modules create no link",
    async () => {
      const reached = await dependents("lib/store.js");
      for (const file of ["missing", "other", "computed"]) {
        expect(reached).not.toContain(`lib/${file}.js`);
      }
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

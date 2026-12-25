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
  "lib/first.js": "function run() {}\nmodule.exports = { run };\n",
  "lib/second.js": "function run() {}\nmodule.exports = { run };\n",
  "lib/both.js": `function one() { const x = require('./first'); x.run(); }\nfunction two() { const x = require('./second'); x.run(); }\nmodule.exports = { one, two };\n`,
  "esm/check.js": "export function require(name) { return name.length; }\n",
  "esm/data.js": "export const data = 1;\n",
  "esm/main.js": `import { require } from "./check.js";\nrequire("./data");\n`,
  "lib/lonely.js": `function save() {}\nmodule.exports = {};\n`,
};

const HUB_USERS = Array.from({ length: 60 }, (_, i) => `users/u${i}.js`).sort();
FILES["lib/hub.js"] = "function hub() {}\nmodule.exports = { hub };\n";
for (const file of HUB_USERS) {
  FILES[file] = "const { hub } = require('../lib/hub');\nhub();\n";
}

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
    "[boundary] one name bound to two modules links the file to both",
    async () => {
      expect(await dependents("lib/first.js")).toEqual(["lib/both.js"]);
      expect(await dependents("lib/second.js")).toEqual(["lib/both.js"]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[invalid-input] an ES module's own require() function loads nothing",
    async () => {
      expect(await dependents("esm/check.js")).toEqual(["esm/main.js"]);
      expect(await dependents("esm/data.js")).toEqual([]);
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

  it(
    "[stress] every one of many requiring files is reported once",
    async () => {
      expect(await dependents("lib/hub.js")).toEqual(HUB_USERS);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "[state-diff] the link goes away once the require is removed",
    async () => {
      await writeFile(resolve(sandbox.dir, "lib/effect.js"), "// nothing\n");
      await execa("git", ["commit", "-qam", "drop", "--no-verify"], {
        cwd: sandbox.dir,
      });
      await sandbox.runCli(["analyze", "--fallback-ast"]);
      expect(await dependents("lib/store.js")).toEqual([
        "lib/inline.js",
        "lib/named.js",
        "lib/whole.js",
      ]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS,
  );
});

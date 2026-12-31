import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBPROCESS_TEST_TIMEOUT_MS } from "@workspace/contracts/testing/timeouts";
import { TestSandbox } from "../support/sandbox.js";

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
    "[state-transition] a very large change adds no wrong link, says what may be missing, and --force ends that",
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

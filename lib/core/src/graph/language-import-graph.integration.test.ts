import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  detectLanguageForFile,
  type ParsedAstFileResult,
} from "@workspace/contracts";
import { GraphStore } from "@workspace/schema";
import { buildParseResponse } from "../ast/ast-worker.js";
import { CallResolutionHypothesisService } from "../semantic/call-resolution-hypothesis.service.js";
import { GraphPersisterService } from "./phase393-graph-persister.js";

// TDD-SOURCE: issue #678 impact on a Python, C or C++ file finds no importers

describe("links of imports in the graph (#678)", () => {
  let root: string;
  let store: GraphStore;
  let projectId: number;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-import-graph-"));
    store = await GraphStore.open({
      dbPath: path.join(root, ".docuvia", "local.db"),
    });
    projectId = store.projects.insert({ name: "x", repoUrl: "file:///x" }).id;
  });
  afterEach(async () => {
    await store.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function persist(sources: Record<string, string>, complete: boolean) {
    const results: ParsedAstFileResult[] = [];
    for (const [file, code] of Object.entries(sources)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), code);
      const { data, error } = await buildParseResponse({
        taskId: file,
        filePath: file,
        code,
        language: detectLanguageForFile(file)!,
      });
      if (!data) throw new Error(error ?? `no parse data for ${file}`);
      results.push({ file, hash: `${file}:${code.length}`, data });
    }
    await new GraphPersisterService(
      new CallResolutionHypothesisService(),
    ).persist({
      store,
      workspaceRoot: root,
      projectId,
      parsedResults: results,
      sourceIndexComplete: complete,
      tags: [],
    });
  }

  function links(): string[] {
    const keys = new Map(
      store.graph.getAllNodes().map(({ id, node_key }) => [id, node_key]),
    );
    return store.graph
      .getAllLinks()
      .filter(({ link_type: type }) => type !== "contains")
      .map(
        (link) =>
          `${link.link_type} ${keys.get(link.source_node_id)} -> ${keys.get(link.target_node_id)}`,
      )
      .sort();
  }

  it("[state-diff] keeps calls through a Python package when only the caller is parsed again", async () => {
    const caller =
      "import shop\nfrom shop import pay\n\ndef order():\n    shop.get()\n    pay()\n";
    await persist(
      {
        "shop/__init__.py": "from .api import get, pay\n",
        "shop/api.py": "def get():\n    pass\n\ndef pay():\n    pass\n",
        "app.py": caller,
      },
      true,
    );
    const complete = links();
    expect(complete).toEqual(
      expect.arrayContaining([
        "calls app.py#order -> shop/api.py#get",
        "calls app.py#order -> shop/api.py#pay",
      ]),
    );

    await persist({ "app.py": `${caller}\n` }, false);
    expect(links()).toEqual(complete);
  });

  it("[boundary] does not take a system include for a function of the same file", async () => {
    await persist(
      { "a.cc": "#include <scan>\nint scan() { return 1; }\n" },
      true,
    );
    expect(links()).toEqual([]);
  });
});

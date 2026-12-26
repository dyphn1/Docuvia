import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import {
  detectLanguageForFile,
  type ParsedAstFileResult,
} from "@workspace/contracts";
import { GraphStore } from "@workspace/schema";
import { AstWorkerPool } from "../ast/ast-worker-pool.js";
import { buildParseResponse } from "../ast/ast-worker.js";
import { CallResolutionHypothesisService } from "../semantic/call-resolution-hypothesis.service.js";
import { LanguageImportPaths } from "./language-import-paths.js";
import { GraphPersisterService } from "./phase393-graph-persister.js";
import { ScopeResolver } from "./scope-resolver.js";

// TDD-SOURCE: issue #678 impact on a Python, C or C++ file finds no importers

describe("imports of Python, C and C++ (#678)", () => {
  const pool = new AstWorkerPool();
  let parent: string;
  let root: string;
  beforeAll(() => pool.initialize(1));
  afterAll(() => pool.terminate());
  beforeEach(() => {
    parent = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-imports-"));
    root = path.join(parent, "project");
    fs.mkdirSync(root);
  });
  afterEach(() => fs.rmSync(parent, { recursive: true, force: true }));

  /** Parses `code` as `file` and returns the project file behind each import. */
  async function importsOf(file: string, code: string, others: string[]) {
    for (const other of others) {
      fs.mkdirSync(path.dirname(path.join(root, other)), { recursive: true });
      fs.writeFileSync(path.join(root, other), "");
    }
    const { success, data, error } = await pool.parse({
      filePath: file,
      language: detectLanguageForFile(file)!,
      code,
    });
    if (!success || !data) throw new Error(error ?? "no parse data");
    const resolver = new ScopeResolver(root);
    resolver.registerFile(file, data.imports ?? [], [], []);
    return Object.fromEntries(
      (data.imports ?? []).map(({ localName }) => [
        localName,
        resolver.resolveCall(file, localName)?.targetFile ?? null,
      ]),
    );
  }

  it("[happy] finds an include next to the file, in a parent and in include folders", async () => {
    const code = [
      '#include "near.h"',
      '#include "./dotted.h"',
      '#include "top.h"',
      '#include "fmt/format.h"',
      "#include <stdint.h>",
    ].join("\n");
    const others = [
      "src/a/near.h",
      "near.h",
      "src/a/dotted.h",
      "top.h",
      "include/fmt/format.h",
    ];
    expect(await importsOf("src/a/main.cc", code, others)).toEqual({
      "near.h": "src/a/near.h",
      "./dotted.h": "src/a/dotted.h",
      "top.h": "top.h",
      "fmt/format.h": "include/fmt/format.h",
      "stdint.h": null,
    });
  });

  it("[happy] finds relative Python imports, of names and of modules", async () => {
    const code = [
      "from .utils import helper",
      "from ..core import run as start",
      "from . import models",
      "from .sub import *",
    ].join("\n");
    const others = [
      "app/web/utils.py",
      "app/core/__init__.py",
      "app/web/__init__.py",
      "app/web/models.py",
      "app/web/sub/__init__.py",
    ];
    expect(await importsOf("app/web/views.py", code, others)).toEqual({
      helper: "app/web/utils.py",
      start: "app/core/__init__.py",
      models: "app/web/models.py",
      ".sub.*": "app/web/sub/__init__.py",
    });
  });

  it("[happy] finds absolute Python imports from the project and from src", async () => {
    const code = [
      "import pkg.utils",
      "import pkg.models as m",
      "from pkg.utils import helper",
      "import os",
    ].join("\n");
    const others = [
      "src/pkg/__init__.py",
      "src/pkg/utils.py",
      "src/pkg/models.py",
    ];
    expect(await importsOf("tests/test_utils.py", code, others)).toEqual({
      "pkg.utils": "src/pkg/utils.py",
      m: "src/pkg/models.py",
      helper: "src/pkg/utils.py",
      os: null,
    });
  });

  it("[boundary] takes `import logging` in a package for the library, not for its neighbour", async () => {
    const others = ["pkg/__init__.py", "pkg/logging.py"];
    expect(await importsOf("pkg/app.py", "import logging", others)).toEqual({
      logging: null,
    });
  });

  it("[boundary] compares upper and lower case on every system", async () => {
    const others = ["pkg/config/__init__.py", "pkg/config/settings.py"];
    expect(
      await importsOf("pkg/app.py", "from .config import Settings", others),
    ).toEqual({ Settings: "pkg/config/__init__.py" });
  });

  it("[invalid-input] stays inside of the project", async () => {
    fs.writeFileSync(path.join(parent, "outside.py"), "");
    const code = "from ...outside import x\nfrom .....far import y";
    expect(await importsOf("a/b.py", code, [])).toEqual({ x: null, y: null });
  });

  it("[boundary] keeps to the folder of the file for `../`, and takes Windows spellings", async () => {
    const code = [
      '#include "..\\\\inc\\\\x.h"',
      '#include "../../top.h"',
      '#include "/opt/y.h"',
    ].join("\n");
    const others = ["inc/x.h", "top.h", "src/opt/y.h"];
    const found = await importsOf("src/main.cpp", code, others);
    expect(Object.values(found)).toEqual(["inc/x.h", null, null]);
  });

  it("[boundary] takes another spelling only where the system opens it, and names the real file", async () => {
    fs.mkdirSync(path.join(root, "src", "Include"), { recursive: true });
    fs.writeFileSync(path.join(root, "src", "Include", "Config.h"), "");
    const opens = fs.existsSync(path.join(root, "src", "include", "config.h"));
    const code = '#include "include/config.h"';
    expect(await importsOf("src/main.c", code, [])).toEqual({
      "include/config.h": opens ? "src/Include/Config.h" : null,
    });
  });

  it("[boundary] prefers what a package declares over its module of the same name", () => {
    fs.mkdirSync(path.join(root, "pkg"));
    for (const file of ["pkg/__init__.py", "pkg/run.py", "pkg/other.py"]) {
      fs.writeFileSync(path.join(root, file), "");
    }
    const resolver = new ScopeResolver(root);
    resolver.registerFile("pkg/__init__.py", [], [], ["run"]);
    resolver.registerFile(
      "app.py",
      ["run", "other"].map((name) => ({
        localName: name,
        originalName: name,
        modulePath: "pkg",
      })),
      [],
      [],
    );
    expect(resolver.resolveCall("app.py", "run")?.targetFile).toBe(
      "pkg/__init__.py",
    );
    expect(resolver.resolveCall("app.py", "other")?.targetFile).toBe(
      "pkg/other.py",
    );
  });

  it("[invalid-input] does not follow a linked folder out of the project", async () => {
    fs.mkdirSync(path.join(parent, "elsewhere"));
    fs.writeFileSync(path.join(parent, "elsewhere", "x.h"), "");
    fs.symlinkSync(
      path.join(parent, "elsewhere"),
      path.join(root, "vendor"),
      "junction",
    );
    expect(await importsOf("a.c", '#include "vendor/x.h"', [])).toEqual({
      "vendor/x.h": null,
    });
  });

  it("[error-handling] finds nothing where a folder is a file or is missing", async () => {
    const code = '#include "lib/a.h"\n#include "gone/b.h"';
    expect(await importsOf("main.c", code, ["lib"])).toEqual({
      "lib/a.h": null,
      "gone/b.h": null,
    });
  });

  it("[stress] reads each folder once, however many files include something", () => {
    fs.mkdirSync(path.join(root, "src/a/b"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/a/b/own.h"), "");
    const paths = new LanguageImportPaths(root, () => false);
    const find = (index: number, name: string) =>
      paths.resolve(`src/a/b/file${index}.c`, name, "*");
    expect(find(0, "own.h")).toBe("src/a/b/own.h");
    expect(find(0, "stdio.h")).toBeNull();

    // What was read is remembered, so files that appear later are not seen.
    fs.writeFileSync(path.join(root, "src/a/b/stdio.h"), "");
    fs.writeFileSync(path.join(root, "stdio.h"), "");
    const found = Array.from({ length: 5_000 }, (_, index) =>
      find(index, "stdio.h"),
    );
    expect(new Set(found)).toEqual(new Set([null]));
  });
});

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

  // TDD-SOURCE: issue #680 an update loses calls through index.ts
  const BARREL = {
    "src/factory.ts":
      "export class Factory {\n  make() {}\n}\nexport const factory = new Factory();\nexport function helper() {}\n",
    "src/api/index.ts":
      'export { factory, helper } from "../factory";\nexport { LIMIT } from "../limit";\n',
    "src/index.ts": 'export { factory, helper, LIMIT } from "./api/index";\n',
    "src/limit.ts": "export const LIMIT = 1;\n",
  };
  const BARREL_USER =
    'import { factory, helper, LIMIT } from "./index";\nexport function run() {\n  factory.make();\n  helper();\n  return LIMIT;\n}\n';

  it.each([
    ["only the caller", []],
    ["the caller and the declaring file", ["src/factory.ts"]],
    ["the caller and one index.ts", ["src/index.ts"]],
  ] as const)(
    "[state-diff] keeps calls through index.ts when %s is parsed again (#680)",
    async (_name, others) => {
      await persist({ ...BARREL, "src/user.ts": BARREL_USER }, true);
      const complete = links();
      expect(complete).toEqual(
        expect.arrayContaining([
          "calls src/user.ts#run -> src/factory.ts#Factory.make",
          "calls src/user.ts#run -> src/factory.ts#helper",
        ]),
      );

      const again = others.map((file) => [file, `${BARREL[file]}\n`]);
      await persist(
        { ...Object.fromEntries(again), "src/user.ts": `${BARREL_USER}\n` },
        false,
      );
      expect(links()).toEqual(complete);
    },
  );

  it("[state-diff] keeps calls through pub use when only the caller is parsed again (#680)", async () => {
    const caller =
      "use shop::pay;\nuse shop::api;\nuse shop::api::Price;\n\npub fn order() {\n    pay();\n    api::get();\n    Price::new();\n}\n";
    fs.mkdirSync(path.join(root, "shop"), { recursive: true });
    fs.mkdirSync(path.join(root, "app"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "shop/Cargo.toml"),
      '[package]\nname = "shop"\n',
    );
    fs.writeFileSync(
      path.join(root, "app/Cargo.toml"),
      '[package]\nname = "app"\n',
    );
    await persist(
      {
        "shop/src/lib.rs": "pub mod api;\npub use api::pay;\n",
        "shop/src/api.rs":
          "pub struct Price {}\n\npub struct Tax {}\n\nimpl Price {\n    pub fn new() {}\n}\n\nimpl Tax {\n    pub fn new() {}\n}\n\npub fn get() {}\n\npub fn pay() {}\n",
        "app/src/main.rs": caller,
      },
      true,
    );
    const complete = links();
    await persist({ "app/src/main.rs": `${caller}\n` }, false);
    expect(links()).toEqual(complete);
    expect(complete).toEqual(
      expect.arrayContaining([
        "calls app/src/main.rs#order -> shop/src/api.rs#get",
        "imports app/src/main.rs -> shop/src/api.rs#Price",
      ]),
    );
  });

  // TDD-SOURCE: issue #703 calls through `pub use` had no link
  it("[state-diff] follows pub use to the declaring file, also after an update (#703)", async () => {
    const user = [
      "use shop::{pay, refund, Price, Tax};",
      "use shop::deep::ship;",
      "",
      "pub fn order() {",
      "    pay();",
      "    refund();",
      "    ship();",
      "    Price::new();",
      "    Tax::rate();",
      "    shop::pay();",
      "}",
      "",
    ].join("\n");
    const sources: Record<string, string> = {
      "shop/src/lib.rs":
        "pub mod api;\npub mod deep;\nmod tax;\nmod other;\npub use api::{pay, Price};\npub use tax::*;\npub use deep::back::refund;\n",
      "shop/src/api.rs":
        "pub struct Price {}\n\nimpl Price {\n    pub fn new() {}\n}\n\npub fn pay() {}\n",
      "shop/src/tax.rs":
        "pub struct Tax {}\n\nimpl Tax {\n    pub fn rate() {}\n}\n",
      "shop/src/other.rs":
        "pub fn pay() {}\n\npub fn new() {}\n\nmod tests {\n    use super::*;\n}\n",
      "shop/src/deep/mod.rs": "pub mod back;\npub use self::back::*;\n",
      "shop/src/deep/back.rs": "pub fn refund() {}\n\npub fn ship() {}\n",
      "app/src/main.rs": user,
    };
    for (const crate of ["shop", "app"]) {
      fs.mkdirSync(path.join(root, crate), { recursive: true });
      fs.writeFileSync(
        path.join(root, crate, "Cargo.toml"),
        `[package]\nname = "${crate}"\n`,
      );
    }
    await persist(sources, true);
    const complete = links();
    const calls = [...new Set(complete)].filter((link) =>
      link.startsWith("calls "),
    );
    expect(calls).toEqual(
      [
        "api.rs#Price.new",
        "api.rs#pay",
        "deep/back.rs#refund",
        "deep/back.rs#ship",
        "tax.rs#Tax.rate",
      ].map((to) => `calls app/src/main.rs#order -> shop/src/${to}`),
    );
    // `super` in an inline module is this file, not the one above it.
    expect(complete.join()).not.toContain("shop/src/other.rs ->");

    await persist({ "app/src/main.rs": `${user}\n` }, false);
    expect(links()).toEqual(complete);
  });

  it("[boundary] does not take a Go package for a symbol of the same folder (#708)", async () => {
    fs.writeFileSync(path.join(root, "go.mod"), "module x\n");
    await persist(
      {
        "page/page.go": "package page\n\nfunc Load() {}\n",
        "site/own.go": "package site\n\nfunc page() {}\n",
        "site/use.go":
          'package site\n\nimport "x/page"\n\nfunc Run() {\n\tpage.Load()\n}\n',
        "site/idle.go": 'package site\n\nimport "x/page"\n\nvar P page.Kind\n',
      },
      true,
    );
    expect(links()).toEqual(["calls site/use.go#Run -> page/page.go#Load"]);
  });

  it("[happy] tells members with the same name apart, on both ends of a call", async () => {
    const caller = [
      "use crate::{glob::{Glob, make as build}, kinds::{self, *}};",
      "",
      "pub struct A {}",
      "",
      "impl A {",
      "    pub fn go() {",
      "        Self::own();",
      "        Glob::<u8>::new();",
      "        build();",
      "    }",
      "    pub fn own() {}",
      "}",
      "",
      "pub struct B {}",
      "",
      "impl B {",
      "    pub fn go() {",
      "        Self::own();",
      "        Missing::new();",
      "        <A as Tr>::build();",
      "        Kind::Glob(1);",
      "        kinds::pick();",
      "    }",
      "    pub fn own() {}",
      "}",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(root, "Cargo.toml"), '[package]\nname = "x"\n');
    await persist(
      {
        "src/lib.rs": "mod glob;\nmod kinds;\nmod user;\n",
        "src/glob.rs":
          "pub struct Glob {}\n\nimpl Glob {\n    pub fn new() {}\n}\n\npub struct Builder {}\n\nimpl Builder {\n    pub fn new() {}\n    pub fn make() {}\n}\n\npub fn make() {}\n",
        "src/kinds.rs":
          "pub enum Kind {\n    Glob(u8),\n}\n\npub struct Glob {}\n\npub fn pick() {}\n",
        "src/user.rs": caller,
      },
      true,
    );
    const complete = links();
    expect(complete.filter((link) => link.startsWith("calls "))).toEqual([
      "calls src/user.rs#A.go -> src/glob.rs#Glob.new",
      "calls src/user.rs#A.go -> src/glob.rs#make",
      "calls src/user.rs#A.go -> src/user.rs#A.own",
      "calls src/user.rs#B.go -> src/kinds.rs#pick",
      "calls src/user.rs#B.go -> src/user.rs#B.own",
    ]);
    await persist({ "src/user.rs": `${caller}\n` }, false);
    expect(links()).toEqual(complete);
  });

  it("[boundary] a plain Go call means a function, never a method", async () => {
    fs.writeFileSync(path.join(root, "go.mod"), "module x\n");
    const caller =
      'package site\n\nimport "x/page"\n\nfunc Run() {\n\tpage.New()\n\tpos()\n}\n';
    await persist(
      {
        "page/page.go":
          "package page\n\ntype P struct{}\n\nfunc New() {}\n\nfunc (p *P) New() {}\n",
        "site/a.go":
          "package site\n\ntype S struct{}\n\nfunc (s *S) pos() {}\n",
        "site/b.go": "package site\n\nfunc pos() {}\n",
        "site/use.go": caller,
      },
      true,
    );
    const complete = links();
    expect(complete).toEqual([
      "calls site/use.go#Run -> page/page.go#New",
      "calls site/use.go#Run -> site/b.go#pos",
    ]);
    await persist({ "site/use.go": `${caller}\n` }, false);
    expect(links()).toEqual(complete);
  });

  it("[boundary] links nothing when two globs pass on the same name (#703)", async () => {
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "Cargo.toml"), '[package]\nname = "x"\n');
    await persist(
      {
        "src/lib.rs":
          "mod a;\nmod b;\nmod user;\npub use a::*;\npub use b::*;\n",
        "src/a.rs": "pub use crate::b::*;\npub fn go() {}\n",
        "src/b.rs": "pub use crate::a::*;\npub fn go() {}\n",
        "src/user.rs": "pub fn run() {\n    crate::go();\n}\n",
      },
      true,
    );
    expect(links().filter((link) => link.startsWith("calls "))).toEqual([]);
  });

  it("[state-diff] keeps an unused import of what a package declares when the importer is parsed again", async () => {
    const caller = "from pkg import run\n";
    await persist(
      {
        "pkg/__init__.py": "def run():\n    pass\n",
        "pkg/run.py": "def other():\n    pass\n",
        "app.py": caller,
      },
      true,
    );
    expect(links()).toEqual(["imports app.py -> pkg/__init__.py#run"]);
    await persist({ "app.py": `${caller}\n` }, false);
    expect(links()).toEqual(["imports app.py -> pkg/__init__.py#run"]);
  });

  it("[boundary] does not take a system include for a function of the same file", async () => {
    await persist(
      { "a.cc": "#include <scan>\nint scan() { return 1; }\n" },
      true,
    );
    expect(links()).toEqual([]);
  });

  it("[boundary] keeps an import whose name the file declares as well", async () => {
    await persist(
      {
        "app.py": "from lib import LIMIT\n\ndef LIMIT():\n    pass\n",
        "lib.py": "LIMIT = 1\n",
      },
      true,
    );
    expect(links()).toEqual(["imports app.py -> lib.py"]);
  });
});

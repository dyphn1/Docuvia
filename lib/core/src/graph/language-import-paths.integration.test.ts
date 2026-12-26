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
import { detectLanguageForFile } from "@workspace/contracts";
import { AstWorkerPool } from "../ast/ast-worker-pool.js";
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
});

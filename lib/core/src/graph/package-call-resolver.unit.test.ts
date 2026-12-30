import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackageCallResolver } from "./package-call-resolver.js";
import { ScopeResolver } from "./scope-resolver.js";

// TDD-SOURCE: #631 a call is confirmed only when the manifests and modules lead to one file

describe("calls through Go packages and Rust modules", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "package-calls-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  /** Files map to the functions they declare; manifests map to their text. */
  function resolver(files: Record<string, string[] | string>) {
    for (const [file, text] of Object.entries(files)) {
      if (typeof text !== "string") continue;
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    const scope = new ScopeResolver(root);
    for (const [file, symbols] of Object.entries(files)) {
      if (typeof symbols === "string") continue;
      const imports = file.endsWith(".go")
        ? [{ localName: "", originalName: "*", modulePath: "x/p" }]
        : [];
      scope.registerFile(file, imports, [], symbols);
    }
    return (file: string, receiver: string) =>
      (receiver
        ? scope.resolveMemberCall(file, receiver, "Run")
        : scope.resolveCall(file, "Run")
      )?.targetFile ?? null;
  }
  const cargo = (name: string, lib = "") =>
    `[package]\nversion = "1"\nname = "${name}"\n${lib}\n[dependencies]\n`;

  it("[happy] paths lead to the file of the module, type or crate", () => {
    const run = resolver({
      "a/Cargo.toml": cargo("a"),
      "a/src/lib.rs": ["Run"],
      "a/src/m.rs": ["Run", "Type", "Type.Run"],
      "a/src/m/n.rs": ["Run"],
      "b/Cargo.toml": cargo("b-pkg", '\n[lib]\nname = "util"\n'),
      "b/src/lib.rs": ["Run"],
    });
    expect(run("a/src/lib.rs", "m")).toBe("a/src/m.rs");
    expect(run("a/src/lib.rs", "m::Type")).toBe("a/src/m.rs");
    expect(run("a/src/lib.rs", "m::Other")).toBeNull();
    expect(run("a/src/lib.rs", "m::n")).toBe("a/src/m/n.rs");
    expect(run("a/src/m/n.rs", "super::super")).toBe("a/src/lib.rs");
    expect(run("a/src/m/n.rs", "crate")).toBe("a/src/lib.rs");
    expect(run("a/src/m/n.rs", "util")).toBe("b/src/lib.rs");
  });

  it("[boundary] binaries and tests are crates of their own", () => {
    const run = resolver({
      "Cargo.toml": cargo("a"),
      "src/lib.rs": ["Run"],
      "src/main.rs": ["Run"],
      "src/bin/tool.rs": ["Run"],
      "tests/check.rs": ["Run"],
    });
    for (const file of ["src/main.rs", "src/bin/tool.rs", "tests/check.rs"]) {
      expect(run(file, "crate")).toBe(file);
      expect(run(file, "self")).toBe(file);
    }
    expect(run("tests/check.rs", "a")).toBe("src/lib.rs");
  });

  it("[happy] tests, examples and roots named in the manifest find their modules (#712)", () => {
    const run = resolver({
      "Cargo.toml": `${cargo("a")}\n[[bin]]\nname = "tool"\npath = "crates/core/main.rs"\n\n[[test]]\nname = "integration"\npath = "it/all.rs"\n`,
      "crates/core/main.rs": ["Run"],
      "crates/core/flags/mod.rs": ["Run"],
      "crates/core/flags/doc.rs": ["Run"],
      "it/all.rs": ["Run"],
      "it/util.rs": ["Run"],
      "it/misc.rs": [],
      "tests/check.rs": [],
      "tests/common/mod.rs": ["Run"],
      "examples/big/main.rs": [],
      "examples/big/part.rs": ["Run"],
      "b/Cargo.toml": cargo("b", '\n[lib]\npath = "lib/b.rs"\n'),
      "b/lib/b.rs": ["Run"],
      "b/lib/inner.rs": ["Run"],
    });
    const cases = [
      ["crates/core/flags/doc.rs", "crate::flags", "crates/core/flags/mod.rs"],
      ["crates/core/flags/doc.rs", "crate", "crates/core/main.rs"],
      ["it/misc.rs", "crate::util", "it/util.rs"],
      ["it/misc.rs", "crate", "it/all.rs"],
      ["tests/check.rs", "common", "tests/common/mod.rs"],
      ["tests/check.rs", "crate::common", "tests/common/mod.rs"],
      ["examples/big/main.rs", "crate::part", "examples/big/part.rs"],
      ["it/misc.rs", "b", "b/lib/b.rs"],
      ["it/misc.rs", "b::inner", "b/lib/inner.rs"],
      ["b/lib/inner.rs", "crate", "b/lib/b.rs"],
    ] as const;
    expect(cases.map(([file, path]) => run(file, path))).toEqual(
      cases.map(([, , target]) => target),
    );
  });

  it("[happy] s2b 5 distinguishes external and local unaliased bindings", () => {
    writeFileSync(join(root, "go.mod"), "module x\n");
    mkdirSync(join(root, "p"));
    writeFileSync(join(root, "p/a.go"), "package util\n");
    const scope = new ScopeResolver(root);
    scope.registerFile("p/a.go", [], [], []);
    scope.registerFile(
      "main.go",
      ["fmt", "x/p"].map((modulePath) => ({
        localName: "",
        originalName: "*",
        modulePath,
      })),
      [],
      [],
    );
    expect([
      scope.isExternalBinding("main.go", "fmt"),
      scope.hasBinding("main.go", "util"),
      scope.isExternalBinding("main.go", "util"),
    ]).toEqual([true, true, false]);
  });

  it("[boundary] s2b 8 repeated lookups do not probe each file", () => {
    const packages = new PackageCallResolver(root);
    const symbols = new Set(["F"]);
    const has = vi.spyOn(symbols, "has");
    for (let i = 0; i < 50; i++) packages.register("p/" + i + ".go", symbols);
    for (let i = 0; i < 20; i++)
      expect(packages.resolveGo("p/a.go", [], "", "F")).toHaveLength(50);
    expect(has.mock.calls.length).toBeLessThanOrEqual(50);
  });

  it("[happy] a Go package is known by its own name, not by its folder (#711)", () => {
    const run = resolver({
      "go.mod": "module x\n",
      "p/a.go": ["Run"],
      "main.go": [],
    });
    mkdirSync(join(root, "p"));
    writeFileSync(join(root, "p/a.go"), "// Package q\npackage q // import\n");
    expect(run("main.go", "q")).toBe("p/a.go");
    expect(run("main.go", "other")).toBeNull();
    expect(run("main.go", "p")).toBeNull();
  });

  it("[invalid-input] a Go variable with the name of a package is not the package", () => {
    const shadowing = [
      "q := T{}",
      "a, q := f()",
      "var q T",
      "func g(a int, q *T) {}",
      "func (q T) g() {}",
    ];
    const results = shadowing.map((line, index) => {
      const run = resolver({
        "go.mod": "module x\n",
        [`p/a${index}.go`]: ["Run"],
        [`m${index}.go`]: [],
        [`plain${index}.go`]: [],
      });
      mkdirSync(join(root, "p"), { recursive: true });
      writeFileSync(join(root, `p/a${index}.go`), "package q\n");
      writeFileSync(join(root, `m${index}.go`), `package main\n${line}\n`);
      writeFileSync(join(root, `plain${index}.go`), "package main // q := 1\n");
      return [run(`m${index}.go`, "q"), run(`plain${index}.go`, "q")];
    });
    expect(results).toEqual(
      shadowing.map((_, index) => [null, `p/a${index}.go`]),
    );
  });

  it("[boundary] binaries that share a folder do not lend each other their root", () => {
    const run = resolver({
      "Cargo.toml": `${cargo("a")}\n[[bin]]\npath = "cmd/a.rs"\n[[bin]]\npath = "cmd/b.rs"\n`,
      "cmd/a.rs": [],
      "cmd/b.rs": ["Run"],
      "cmd/sub.rs": [],
      "cmd/type.rs": ["Run"],
    });
    expect(run("cmd/sub.rs", "crate")).toBeNull();
    expect(run("cmd/b.rs", "crate")).toBe("cmd/b.rs");
    expect(run("cmd/sub.rs", "crate::r#type")).toBe("cmd/type.rs");
  });

  it("[boundary] a library path may be indented and in single quotes", () => {
    const run = resolver({
      "Cargo.toml": `${cargo("a")}\n[lib]\n  path = 'code/a.rs'\n`,
      "code/a.rs": ["Run"],
      "tests/t.rs": [],
    });
    expect(run("tests/t.rs", "a")).toBe("code/a.rs");
  });

  it("[boundary] the caller's own copy of a Go module is used", () => {
    const run = resolver({
      "one/go.mod": "module x\n",
      "one/p/a.go": ["Run"],
      "one/main.go": [],
      "two/go.mod": "module x\n",
      "two/p/b.go": ["Run"],
      "three/go.mod": "module y\n",
      "three/main.go": [],
    });
    mkdirSync(join(root, "one/p"), { recursive: true });
    writeFileSync(join(root, "one/p/a.go"), "package p\n");
    expect(run("one/main.go", "p")).toBe("one/p/a.go");
    expect(run("three/main.go", "p")).toBeNull();
  });

  it("[invalid-input] an unclear path is not confirmed", () => {
    const run = resolver({
      "a/Cargo.toml": cargo("a"),
      "a/src/lib.rs": [],
      "a/src/m.rs": ["Run"],
      "a/src/m/n.rs": [],
      "a/src/util.rs": ["Run"],
      "b/Cargo.toml": cargo("util"),
      "b/src/lib.rs": ["Run"],
      "c/Cargo.toml": cargo("twice"),
      "c/src/lib.rs": ["Run"],
      "d/Cargo.toml": cargo("twice"),
      "d/src/lib.rs": ["Run"],
    });
    expect(run("a/src/lib.rs", "m::n")).toBeNull();
    expect(run("a/src/lib.rs", "util")).toBeNull();
    expect(run("a/src/lib.rs", "twice")).toBeNull();
  });

  it("[invalid-input] a Go file does not call into the tests next to it", () => {
    const run = resolver({
      "p/a.go": [],
      "p/a_test.go": ["Run"],
      "p/b.go": ["Run"],
      "p/b_test.go": [],
      "q/a.go": [],
      "q/a_test.go": ["Run"],
    });
    expect(run("p/a.go", "")).toBe("p/b.go");
    expect(run("q/a.go", "")).toBeNull();
  });

  it("[error-handling] a missing or broken manifest confirms nothing", () => {
    const run = resolver({
      "go.mod": "nonsense",
      "p/a.go": ["Run"],
      "main.go": [],
      "r/src/lib.rs": ["Run"],
      "r/src/m.rs": [],
    });
    expect(run("main.go", "p")).toBeNull();
    expect(run("r/src/m.rs", "crate")).toBeNull();
  });
});

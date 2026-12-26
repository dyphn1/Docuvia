import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "@workspace/contracts";
import { AstWorkerPool } from "./ast-worker-pool.js";

// TDD-SOURCE: #713 #718 a method call needs the type of the variable, not a method of that name

describe("types of variables in Go and Rust (#713, #718)", () => {
  const pool = new AstWorkerPool();
  beforeAll(() => pool.initialize(1));
  afterAll(() => pool.terminate());

  /** Receiver -> type, for every call of a method named `f`. */
  async function types(language: "go" | "rust", code: string[]) {
    const { data, error } = await pool.parse({
      filePath: language === "go" ? "a.go" : "a.rs",
      language: SUPPORTED_LANGUAGES[language === "go" ? "GO" : "RUST"],
      code: code.join("\n"),
    });
    if (!data) throw new Error(error ?? "no parse data");
    return data.calls
      .filter(({ calleeName }) => calleeName === "f")
      .map(({ receiverText, receiverType }) => [receiverText, receiverType]);
  }

  it("[happy] Go: parameters, receivers, literals, fields and shadowed packages", async () => {
    const code = [
      "package a",
      'import "x/auth"',
      "type Tree struct { inner *radix.Tree; a, b Leaf }",
      "var global Leaf",
      "func (r *Tree) m(p Leaf, q *pkg.T, many ...Leaf) {",
      "  r.f(); p.f(); q.f(); many.f(); r.inner.f(); r.b.f(); r.none.f()",
      "  auth.f(); global.f()",
      "  auth := &Tree{}",
      "  auth.f()",
      "  x, y := Leaf{}, make()",
      "  x.f(); y.f()",
      "  if x := (other()); x != nil { x.f() }",
      "  x.f()",
      "  for _, each := range list { each.f() }",
      "  var z, w pkg.T",
      "  w.f()",
      "  func(p Tree) { p.f() }(z)",
      "  p.f()",
      "}",
    ];
    expect(await types("go", code)).toEqual([
      ["r", "Tree"],
      ["p", "Leaf"],
      ["q", "pkg.T"],
      ["many", ""],
      ["r.inner", "radix.Tree"],
      ["r.b", "Leaf"],
      ["r.none", ""],
      ["auth", undefined],
      ["global", "Leaf"],
      ["auth", "Tree"],
      ["x", "Leaf"],
      ["y", ""],
      ["x", ""],
      ["x", "Leaf"],
      ["each", ""],
      ["w", "pkg.T"],
      ["p", "Tree"],
      ["p", "Leaf"],
    ]);
  });

  it("[happy] Rust: parameters, constructors, fields, wrappers and patterns", async () => {
    const code = [
      "struct Walk { ig: Arc<Ignore>, list: Vec<Leaf>, opt: Option<Leaf> }",
      "impl Walk {",
      "  fn m(&self, p: &mut Leaf, q: m::T<u8>, r: impl Tr) {",
      "    self.f(); self.ig.f(); self.list.f(); self.opt.f();",
      "    p.f(); q.f(); r.f(); unknown.f();",
      '    let mut b = GitignoreBuilder::new("");',
      "    b.f();",
      "    let b = b.build();",
      "    b.f();",
      "    let s = m::S { a: 1 }; s.f();",
      "    let d: Box<Leaf> = make(); d.f();",
      "    if let Some(p) = d { p.f(); }",
      "    p.f();",
      "    match d { Some(s) => s.f(), _ => s.f() }",
      "    for p in list { p.f(); }",
      "    list.map(|p| p.f());",
      "  }",
      "}",
    ];
    expect(await types("rust", code)).toEqual([
      ["self", undefined],
      ["self.ig", "Ignore"],
      ["self.list", "Vec"],
      ["self.opt", "Option"],
      ["p", "Leaf"],
      ["q", "m::T"],
      ["r", ""],
      ["unknown", undefined],
      ["b", "GitignoreBuilder"],
      ["b", ""],
      ["s", "m::S"],
      ["d", "Leaf"],
      ["p", ""],
      ["p", "Leaf"],
      ["s", ""],
      ["s", "m::S"],
      ["p", ""],
      ["p", ""],
    ]);
  });

  it("[boundary] a variable has the type that a function of the file returns", async () => {
    const go = [
      "package a",
      "func one() *Leaf { return nil }",
      "func two() (a Tree, err error) { return }",
      "func (t Tree) leaf() pkg.T { return pkg.T{} }",
      "func m() {",
      "  x := one(); x.f()",
      "  t, err := two(); t.f(); err.f()",
      "  l := t.leaf(); l.f()",
      "  o := other(); o.f()",
      "}",
    ];
    expect(await types("go", go)).toEqual([
      ["x", "Leaf"],
      ["t", "Tree"],
      ["err", "error"],
      ["l", "pkg.T"],
      ["o", ""],
    ]);
    const rust = [
      "impl Seq {",
      "  fn empty() -> Self { Seq }",
      "  fn next(&self) -> &m::T { todo!() }",
      "  fn m(&self) {",
      "    let a = Self::empty(); a.f();",
      "    let b = a.next(); b.f();",
      "    let c = self.next(); c.f();",
      "  }",
      "}",
      "mod x { fn twice() -> A {} }",
      "mod y { fn twice() -> B {} }",
      "fn n() { let d = twice(); d.f(); let e = Seq::empty(); e.f(); }",
    ];
    expect(await types("rust", rust)).toEqual([
      ["a", "Seq"],
      ["b", "m::T"],
      ["c", "m::T"],
      ["d", ""],
      ["e", "Seq"],
    ]);
  });

  it("[invalid-input] other languages and an empty file have no types", async () => {
    expect(await types("go", [""])).toEqual([]);
    const { data } = await pool.parse({
      filePath: "a.py",
      language: SUPPORTED_LANGUAGES.PYTHON,
      code: "x = T()\nx.f()\n",
    });
    const call = data?.calls.find(({ calleeName }) => calleeName === "f");
    expect([call?.receiverText, call?.receiverType]).toEqual(["x", undefined]);
  });

  it("[boundary] a wrong type is never given: local types, own `new`, `else`", async () => {
    const go = [
      "package a",
      "type A struct{}",
      "func local() { type A struct{}; x := A{}; x.f() }",
      "func other(b B) { b.f() }",
    ];
    expect(await types("go", go)).toEqual([
      ["x", ""],
      ["b", "B"],
    ]);
    const rust = [
      "impl A { fn new() -> B { B } }",
      "fn m(y: Option<B>, x: C) {",
      "  let a = A::new(); a.f();",
      "  if let Some(x) = y { x.f() } else { x.f() }",
      "}",
    ];
    expect(await types("rust", rust)).toEqual([
      ["a", "B"],
      ["x", ""],
      ["x", "C"],
    ]);
  });

  it("[state-diff] the types of one file are not used for the next", async () => {
    const call = ["func m() {", "  x.f()", "}"];
    const before = await types("go", ["package a", "var x Leaf", ...call]);
    const after = await types("go", ["package a", ...call]);
    expect([before, after]).toEqual([[["x", "Leaf"]], [["x", undefined]]]);
  });

  it("[stress] 600 variables in nested blocks each keep their own type", async () => {
    const depth = 200;
    const code = ["package a", "func m() {"];
    for (let at = 0; at < depth; at++) {
      code.push(`{ x := T${at}{}; y := x; x.f(); y.f(); z := other(y)`);
      code.push("z.f()");
    }
    code.push("}".repeat(depth + 1));
    const expected = Array.from({ length: depth }, (_, at) => [
      ["x", `T${at}`],
      ["y", `T${at}`],
      ["z", ""],
    ]).flat();
    expect(await types("go", code)).toEqual(expected);
  });

  it("[stress] a very long function and a very deep chain keep their calls", async () => {
    const lines = Array.from(
      { length: 5000 },
      (_, at) => `v${at} := x; v${at}.f()`,
    );
    const started = performance.now();
    const long = await types("go", [
      "package a",
      "func m(x T) {",
      ...lines,
      "}",
    ]);
    expect([long.length, long.at(-1)]).toEqual([5000, ["v4999", "T"]]);
    // 4,000 lines took 1.2 s when every call searched the whole function.
    expect(performance.now() - started).toBeLessThan(5000);

    const deep = await types("go", [
      "package a",
      `func m(x T) { x${".a".repeat(2000)}.f() }`,
      "func n(y T) { y.f() }",
    ]);
    expect(deep.map(([, type]) => type)).toEqual(["", "T"]);
  });

  it("[error-handling] broken code gives no types and does not fail", async () => {
    expect(await types("go", ["package a", "func ( { x.f() "])).toEqual([
      ["x", undefined],
    ]);
    expect(await types("rust", ["fn a( { let x = x.f()"])).toEqual([
      ["x", undefined],
    ]);
  });
});

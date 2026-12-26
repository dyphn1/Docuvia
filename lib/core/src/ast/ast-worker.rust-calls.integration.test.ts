import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "@workspace/contracts";
import { AstWorkerPool } from "./ast-worker-pool.js";

// TDD-SOURCE: issue #625 Rust calls through a path are not recorded

describe("Rust call sites (#625)", () => {
  const pool = new AstWorkerPool();
  beforeAll(() => pool.initialize(1));
  afterAll(() => pool.terminate());

  async function calls(code: string) {
    const { success, data, error } = await pool.parse({
      filePath: "fixture.rs",
      language: SUPPORTED_LANGUAGES.RUST,
      code,
    });
    if (!success || !data) throw new Error(error ?? "no parse data");
    return data.calls.map(
      ({ calleeName, receiverText, calleeKind, startLine, startColumn }) => ({
        calleeName,
        receiverText,
        calleeKind,
        at: `${startLine}:${startColumn}`,
      }),
    );
  }

  it("[happy] records path, associated and turbofish calls once, at the function name", async () => {
    const code = [
      "fn main() {",
      "    plain();",
      "    value.method();",
      "    paths::vis_path(p);",
      "    crate::a::b::deep();",
      "    Self::own();",
      "    typed::<u8>();",
      "    module::typed::<u8>();",
      "    value.collect::<Vec<_>>();",
      "}",
    ].join("\n");
    expect(await calls(code)).toEqual([
      {
        calleeName: "plain",
        receiverText: undefined,
        calleeKind: "bare",
        at: "1:4",
      },
      {
        calleeName: "method",
        receiverText: "value",
        calleeKind: "member",
        at: "2:10",
      },
      {
        calleeName: "vis_path",
        receiverText: "paths",
        calleeKind: "member",
        at: "3:11",
      },
      {
        calleeName: "deep",
        receiverText: "crate::a::b",
        calleeKind: "member",
        at: "4:17",
      },
      {
        calleeName: "own",
        receiverText: "Self",
        calleeKind: "member",
        at: "5:10",
      },
      {
        calleeName: "typed",
        receiverText: undefined,
        calleeKind: "bare",
        at: "6:4",
      },
      {
        calleeName: "typed",
        receiverText: "module",
        calleeKind: "member",
        at: "7:12",
      },
      {
        calleeName: "collect",
        receiverText: "value",
        calleeKind: "member",
        at: "8:10",
      },
    ]);
  });

  it("[invalid-input] a path that is not called is not a call", async () => {
    expect(await calls("fn main() { let f = paths::vis_path; }")).toEqual([]);
  });

  it("[error-handling] broken code still yields the calls that can be read", async () => {
    const found = await calls("fn main() { paths::vis_path(p); let = ; }");
    expect(found.map(({ calleeName }) => calleeName)).toEqual(["vis_path"]);
  });

  it("[state-diff] nested calls are each recorded", async () => {
    const found = await calls("fn main() { a::outer(b::inner(c::last())); }");
    expect(found.map(({ calleeName }) => calleeName).sort()).toEqual([
      "inner",
      "last",
      "outer",
    ]);
  });

  it("[stress] every one of many path calls is recorded", async () => {
    const body = Array.from({ length: 900 }, (_, i) => `m::f${i}();`).join(
      "\n",
    );
    expect(await calls(`fn main() {\n${body}\n}`)).toHaveLength(900);
  });

  it("[stress] a long file keeps every call, a minified one only the first (#722)", async () => {
    const call = "    step();";
    const long = await calls(
      [
        "fn main() {",
        ...Array<string>(3000).fill(call),
        "    last();",
        "}",
      ].join("\n"),
    );
    expect([long.length, long.at(-1)?.calleeName]).toEqual([3001, "last"]);

    const minified = await calls(`fn main(){${"step();".repeat(3000)}last();}`);
    expect([minified.length, minified.at(-1)?.calleeName]).toEqual([
      1000,
      "step",
    ]);
  });
});

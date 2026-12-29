import { test } from "node:test";
import assert from "node:assert/strict";
import { compareMemory, sample } from "./memory-samples.mjs";

const MB = 1024 ** 2;
const median = (values) => values[0];
const rows = { "hugo | init": { old: [{ all: 359 }], new: [{ all: 502 }] } };

test("[state-diff] one version offers a comparison and never reports WORSE", (t) => {
  const log = t.mock.method(console, "log", () => {});
  assert.equal(compareMemory(rows, ["new"], median), 0);
  const output = log.mock.calls
    .map((call) => call.arguments.join(" "))
    .join("\n");
  assert.doesNotMatch(output, /WORSE/);
  assert.match(output, /in turn/);
});

test("[boundary] the same run fails above the limit and passes at it", (t) => {
  const log = t.mock.method(console, "log", () => {});
  assert.equal(compareMemory(rows, ["old", "new"], median), 1);
  assert.match(log.mock.calls[0].arguments[0], /WORSE/);
  const equal = { init: { old: [{ all: 359 }], new: [{ all: 431 }] } };
  assert.equal(compareMemory(equal, ["old", "new"], median), 0);
});

test("[happy] counts only the command and descendants, even after reparenting", () => {
  const tree = new Set([10]);
  assert.deepEqual(
    sample(tree, [
      [30, 20, 4 * MB, 6 * MB],
      [40, 1, 500 * MB, 500 * MB],
      [10, 1, MB, MB],
      [20, 10, 2 * MB, 2 * MB],
    ]),
    { all: 7, one: 6 },
  );
  assert.deepEqual(
    sample(tree, [
      [30, 1, 4 * MB, 6 * MB],
      [41, 40, MB, MB],
    ]),
    { all: 4, one: 6 },
  );
});

test("[invalid-input] an unrelated process alone cannot supply a sample", () => {
  assert.deepEqual(sample(new Set([10]), [[20, 1, MB, MB]]), {
    all: 0,
    one: 0,
  });
});

test("[error-handling] skips missing measurements without calling them safe", (t) => {
  const log = t.mock.method(console, "log", () => {});
  assert.equal(
    compareMemory({ init: { new: [{ all: 502 }] } }, ["old", "new"], median),
    0,
  );
  assert.equal(log.mock.callCount(), 0);
});

test("a background process is found by its folder when its parent is gone", () => {
  const MB = 1024 ** 2;
  const tree = new Set([10]);
  const rows = [
    [10, 1, MB, MB, false],
    [30, 1, 100 * MB, 120 * MB, true],
    [31, 30, 5 * MB, 5 * MB, false],
    [40, 1, 900 * MB, 900 * MB, false],
  ];
  assert.deepEqual(sample(tree, rows), { all: 106, one: 120 });
});

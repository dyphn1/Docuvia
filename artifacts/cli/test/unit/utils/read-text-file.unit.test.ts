import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readTextFile } from "../../../src/utils/read-text-file.js";

const readRequest = (file: string) => readTextFile(file, "--intent");

describe("readTextFile()", () => {
  let folder: string;
  let file: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "request-"));
    file = path.join(folder, "request.md");
  });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it("[happy] reads UTF-8, with and without a byte order mark", () => {
    fs.writeFileSync(file, "新增 zod");
    expect(readRequest(file)).toBe("新增 zod");
    fs.writeFileSync(file, "\ufeff新增 zod");
    expect(readRequest(file)).toBe("新增 zod");
  });

  it("[boundary] reads what `>` writes in Windows PowerShell 5", () => {
    fs.writeFileSync(file, "\ufeff- [ ] 新增 zod\r\n", "utf16le");
    expect(readRequest(file)).toBe("- [ ] 新增 zod\r\n");
  });

  it.each([
    ["empty", Buffer.from(" \n")],
    ["binary", Buffer.from([0x89, 0x50, 0x00, 0x01])],
    ["far too large", Buffer.alloc(1_000_001, "a")],
  ])("[invalid-input] refuses a file that is %s", (_name, content) => {
    fs.writeFileSync(file, content);
    expect(() => readRequest(file)).toThrow(/--intent/);
  });

  it("[error-handling] names a missing file without its control characters", () => {
    expect(() => readRequest(path.join(folder, "no\u001b[2J.md"))).toThrow(
      /no\\x1b\[2J\.md/,
    );
  });
});

import fs from "node:fs";
import { UTF8_ENCODING } from "@workspace/contracts";
import { CLI_ERROR_MESSAGES } from "../constants/cli-errors.js";
import { visibleText } from "./visible-text.js";

/** An issue or plan is far smaller; anything above is the wrong file. */
const MAX_BYTES = 1_000_000;
const UTF16_LE = "utf16le";

/** The text of `--intent=<file>`. Throws with the reason when it cannot be used. */
export function readRequest(file: string): string {
  const shown = visibleText(file);
  let content: Buffer;
  try {
    if (fs.statSync(file).size > MAX_BYTES) {
      throw new Error(CLI_ERROR_MESSAGES.INTENT_NOT_TEXT(shown));
    }
    content = fs.readFileSync(file);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === undefined) throw error;
    throw new Error(CLI_ERROR_MESSAGES.INTENT_UNREADABLE(shown), {
      cause: error,
    });
  }
  // Windows PowerShell 5 writes UTF-16 when a command is redirected with `>`.
  const isUtf16 = content[0] === 0xff && content[1] === 0xfe;
  const text = content
    .toString(isUtf16 ? UTF16_LE : UTF8_ENCODING)
    .replace(/^\ufeff/, "");
  if (text.trim() === "" || text.includes("\0")) {
    throw new Error(CLI_ERROR_MESSAGES.INTENT_NOT_TEXT(shown));
  }
  return text;
}

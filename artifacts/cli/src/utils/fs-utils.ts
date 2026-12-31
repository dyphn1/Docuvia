import * as fs from "fs/promises";
import * as path from "path";
import {
  ERRNO_EEXIST,
  ERRNO_ENOENT,
  FS_FLAG_EXCLUSIVE_CREATE_WRITE,
  UTF8_ENCODING,
} from "@workspace/contracts";
import {
  AGENT_INSTRUCTIONS,
  AGENT_INSTRUCTIONS_END_MARKER,
  AGENT_INSTRUCTIONS_MARKER,
  OUTDATED_AGENT_INSTRUCTIONS,
} from "../constants/init-templates.js";
import { ui } from "../ui/wizard.js";
import { UI_MESSAGES } from "../constants/ui-messages.js";
import { resolveErrorMessage } from "./resolve-error-message.js";

export async function writeOrAppend(
  filePath: string,
  content: string,
  marker: string,
) {
  let existing: string | undefined;
  try {
    existing = await fs.readFile(filePath, UTF8_ENCODING);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== ERRNO_ENOENT) {
      ui.warn(
        `${UI_MESSAGES.FS_READ_ERROR}${filePath} (${(err as NodeJS.ErrnoException).code ?? UI_MESSAGES.FS_READ_ERROR_UNKNOWN_CODE}); creating a new file instead of appending`,
      );
    }
  }

  if (existing === undefined) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content);
    ui.success(UI_MESSAGES.FS_CREATED + filePath);
    return;
  }

  if (!existing.includes(marker)) {
    await fs.appendFile(filePath, `\n${content}`);
    ui.success(UI_MESSAGES.FS_APPENDED + filePath);
  } else if (!(await refreshInstructions(filePath, existing, content))) {
    ui.info(UI_MESSAGES.FS_ALREADY_EXISTS + filePath);
  }
}

const START = `<!-- ${AGENT_INSTRUCTIONS_MARKER} -->`;
const END = `<!-- ${AGENT_INSTRUCTIONS_END_MARKER} -->`;

function instructionsIn(text: string): string | undefined {
  const start = text.indexOf(START);
  const end = text.indexOf(END, start);
  return start === -1 || end === -1
    ? undefined
    : text.slice(start, end + END.length);
}

/** Puts the current text between the markers; the rest of the file stays. What somebody may have
 *  written between them goes to a backup. */
async function refreshInstructions(
  filePath: string,
  existing: string,
  content: string,
): Promise<boolean> {
  const old = instructionsIn(existing);
  const wanted = instructionsIn(content);
  if (!old || !wanted || old.replaceAll("\r\n", "\n") === wanted) return false;
  if (!isStockText(old) && !(await createBackup(filePath))) {
    ui.warn(UI_MESSAGES.FS_NOT_BACKED_UP(filePath));
    return false;
  }
  await fs.writeFile(
    filePath,
    existing.replace(old, () => wanted),
  );
  ui.success(UI_MESSAGES.FS_WRITTEN + filePath);
  return true;
}

const isStockText = (block: string) =>
  [AGENT_INSTRUCTIONS, ...OUTDATED_AGENT_INSTRUCTIONS].some(
    (text) => instructionsIn(text) === block.replaceAll("\r\n", "\n"),
  );

/** Writes a hook script that Docuvia alone owns, and says so. */
export async function writeHookScript(
  filePath: string,
  content: string,
): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, { mode: 0o755 });
  ui.success(UI_MESSAGES.FS_WRITTEN + filePath);
}

async function ignoreErrors<T>(
  codes: readonly string[],
  work: Promise<T>,
): Promise<T | undefined> {
  try {
    return await work;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== undefined && codes.includes(code)) return undefined;
    throw error;
  }
}

/** The text of a file; `undefined` when there is none, or a folder in its place. */
export function readIfPresent(filePath: string): Promise<string | undefined> {
  return ignoreErrors(
    [ERRNO_ENOENT, "ENOTDIR", "EISDIR"],
    fs.readFile(filePath, UTF8_ENCODING),
  );
}

/** False when there was no such file. */
export async function removeFile(filePath: string): Promise<boolean> {
  const removed = await ignoreErrors(
    [ERRNO_ENOENT, "ENOTDIR"],
    fs.unlink(filePath).then(() => true),
  );
  return removed ?? false;
}

/** The JSON in a file from which something of Docuvia is to go; `undefined` when the file is not
 *  there, or is no valid JSON and mentions `ours` at most in a comment. */
export async function readJsonToPrune(
  filePath: string,
  ours: string,
): Promise<any> {
  const content = await readIfPresent(filePath);
  if (content === undefined) return undefined;
  try {
    return JSON.parse(content);
  } catch {
    const withoutComments = content.replace(
      /("(?:[^"\\\n]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
      "$1",
    );
    if (!withoutComments.includes(ours)) return undefined;
    throw new Error(UI_MESSAGES.UNINSTALL_NOT_JSON(filePath, ours));
  }
}

/** Runs all steps, also after one failed, and then throws what went wrong. */
export async function runEveryStep(
  steps: (() => Promise<unknown>)[],
): Promise<void> {
  const failures: string[] = [];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(resolveErrorMessage(error));
    }
  }
  if (failures.length > 0) throw new Error(failures.join("; "));
}

/** Never replaces an older backup, which can hold the only copy of what somebody wrote. `null` when
 *  nothing could be saved. */
export async function createBackup(filePath: string): Promise<string | null> {
  try {
    const existing = await fs.readFile(filePath, UTF8_ENCODING);
    for (let number = 0; ; number++) {
      const backupPath = `${filePath}.bak${number || ""}`;
      const isSaved = await fs
        .writeFile(backupPath, existing, {
          encoding: UTF8_ENCODING,
          flag: FS_FLAG_EXCLUSIVE_CREATE_WRITE,
        })
        .then(
          () => true,
          async (error: NodeJS.ErrnoException) => {
            if (error.code !== ERRNO_EEXIST) throw error;
            return (await fs.readFile(backupPath, UTF8_ENCODING)) === existing;
          },
        );
      if (isSaved) return backupPath;
    }
  } catch {
    return null;
  }
}

async function saveBeforeRemoval(
  filePath: string,
  rest: string,
  isEdited: boolean,
): Promise<void> {
  if (rest === "" && !isEdited) return;
  const backup = await createBackup(filePath);
  if (!backup && isEdited)
    throw new Error(UI_MESSAGES.FS_NOT_BACKED_UP(filePath));
}

/** A file without anything else goes too (#821). False when the file or the block is not there; throws when the block cannot be removed. */
export async function removeBlock(
  filePath: string,
  startMarker: string,
  endMarker: string,
): Promise<boolean> {
  const existing = await readIfPresent(filePath);
  if (existing === undefined) return false;
  const blocks: string[] = [];
  let rest = existing;
  for (;;) {
    const startIndex = rest.indexOf(startMarker);
    const endIndex = rest.indexOf(endMarker, startIndex);
    if (startIndex === -1 || endIndex === -1) break;
    const end = endIndex + endMarker.length;
    blocks.push(rest.slice(startIndex, end));
    rest = rest.slice(0, startIndex) + rest.slice(end);
  }
  if (blocks.length === 0) return false;
  rest = rest.trim();

  await saveBeforeRemoval(filePath, rest, !blocks.every(isStockText));
  if (rest === "") await fs.unlink(filePath);
  else await fs.writeFile(filePath, rest + "\n", UTF8_ENCODING);
  ui.success(
    `${UI_MESSAGES.FS_BLOCK_REMOVED_PREFIX}${filePath}${UI_MESSAGES.FS_BLOCK_REMOVED_SUFFIX}`,
  );
  return true;
}

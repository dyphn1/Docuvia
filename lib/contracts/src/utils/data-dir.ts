import fs from "node:fs";
import path from "node:path";
import { DOCUVIA_DIR_NAME } from "../constants/paths.js";

/** Creates a folder in `.docuvia/` or that folder itself. Every command can be the first one that
 *  needs it, for example `doctor` in a new worktree, and without the ignore file `git add -A`
 *  commits the local database. An existing file is left alone. */
export function createDataDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  const parts = path.resolve(dir).split(path.sep);
  const depth = parts.lastIndexOf(DOCUVIA_DIR_NAME);
  if (depth < 0) return;
  const root = parts.slice(0, depth + 1).join(path.sep);
  try {
    fs.writeFileSync(path.join(root, ".gitignore"), "*\n", { flag: "wx" });
  } catch {
    // It is there already. `init` warns when it cannot be written.
  }
}

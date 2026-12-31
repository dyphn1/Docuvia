import { GitConstants } from "../constants/git-conventions.js";

/** Whether a post-commit or post-merge hook does its work twice: two blocks, of whatever version. */
export function hasDuplicatePostCommitBlock(hook: string): boolean {
  const blocks =
    hook.split(GitConstants.DOCUVIA_HOOK_HEADER_COMMENT).length - 1;
  return (
    blocks > 1 ||
    (hook.includes(GitConstants.POST_COMMIT_HOOK_MARKER) &&
      hook.includes(GitConstants.LEGACY_POST_COMMIT_HOOK_MARKER))
  );
}

/** The same for the pre-push hook. */
export function hasDuplicatePrePushBlock(hook: string): boolean {
  return hook.split("# Docuvia Tier B Batch Hook").length > 2;
}

/** Whether Docuvia's block has Windows line endings, with which `sh` cannot run it. */
export function hasCrlfHookBlock(hook: string): boolean {
  return headerLines(hook).some((line) => line.endsWith("\r"));
}

/** Whether there is a block of Docuvia, also one that somebody edited. */
export function hasHookBlock(hook: string): boolean {
  return headerLines(hook).length > 0;
}

/** The first line of every block, without its line feed. */
function headerLines(hook: string): string[] {
  return hook
    .split("\n")
    .filter((line) => line.startsWith("# Docuvia ") && line.includes("Hook"));
}

const SHELL_SHEBANG =
  /^#!.*?(?:[\\/\s])(?:ba|da|z|k|a|mk)?sh(?:\.exe)?(?:\s|$)/;

/** Whether the lines of a block can stand in this hook. Git starts one without `#!` with `sh`. */
export function isShellHook(hook: string): boolean {
  const [first] = hook.split("\n", 1);
  return !first.startsWith("#!") || SHELL_SHEBANG.test(first);
}

/** Puts a block before the lines of the project, which can end the hook at any point (#818). The
 *  scripts of husky 8 start the hook a second time, so there it goes after the line for that. */
export function withHookBlock(own: string, block: string): string {
  if (own.trim() === "") return block;
  const lines = own.split("\n");
  const husky = lines.findIndex((line) => /^[^#]*_\/husky\.sh/.test(line));
  const at = husky >= 0 ? husky + 1 : own.startsWith("#!") ? 1 : 0;
  const before = lines.slice(0, at).map((line) => `${line}\n`);
  return [
    ...before,
    block.replace(/^#!.*\n/, ""),
    lines.slice(at).join("\n"),
  ].join("");
}

const PUSH_BLOCK =
  /^# Docuvia Tier B Batch Hook[\s\S]*?^(?:exit 0|trap docuvia_after_checks EXIT)\r?$/m;
const COMMIT_BLOCK = /^# Docuvia Knowledge Graph [\s\S]*?^fi\r?$/m;
/** Where a command can start, so that `npm exec` and `-exec` do not count. */
const COMMAND = String.raw`(?:^|[;&|({]|\b(?:then|else|do)\b)[ \t]*`;
/** `exec 1>&2` only redirects. */
const EXEC = String.raw`exec[ \t]+(?![\d&]*[<>])`;
const ENDS_HOOK = new RegExp(
  `${COMMAND}(?:exit\\b|${EXEC}|set[ \\t]+-[a-z]*e)`,
  "m",
);
const SKIPS_TRAP = new RegExp(
  `${COMMAND}(?:${EXEC}|trap\\b[^\\n]*[ \\t](?:EXIT|0)\\b)`,
  "m",
);
const hasCommand = (lines: string) => /^[ \t]*[^#\s]/m.test(lines);

/** Whether an earlier version put its block where it and the lines of the project cut each other
 *  short: `exit 0` before the block, or the block's own `exit 0` after a failed check (#831). */
export function isHookCutShort(hook: string): boolean {
  const push = PUSH_BLOCK.exec(hook);
  if (push) {
    return (
      !push[0].includes(GitConstants.PRE_PUSH_HOOK_LAST_LINE) &&
      hasCommand(hook.replace(push[0], ""))
    );
  }
  const commit = COMMIT_BLOCK.exec(hook);
  return !!commit && ENDS_HOOK.test(hook.slice(0, commit.index));
}

/** Whether the project's own lines keep the current pre-push block from running: `exec` replaces
 *  the shell, and a second `trap … EXIT` replaces the first. */
export function isPushSharingSkipped(hook: string): boolean {
  return SKIPS_TRAP.test(hook.replace(PUSH_BLOCK, ""));
}

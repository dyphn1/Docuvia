import { SPINNER_COLOR, UI_ICONS } from "../constants/ui-icons.js";

export interface Spinner {
  text: string;
  start(): Spinner;
  succeed(text?: string): Spinner;
  warn(text?: string): Spinner;
  fail(text?: string): Spinner;
}

let ora: typeof import("ora").default | undefined;

/**
 * Call it once before a command runs. The library takes a quarter of the memory of a short
 * command, and it only draws on a terminal: agents, hooks and pipes do without it.
 */
export async function prepareSpinner(): Promise<void> {
  const isDrawn =
    process.stderr.isTTY && process.env.TERM !== "dumb" && !process.env.CI;
  if (isDrawn) ora = (await import("ora")).default;
}

export function createSpinner(text: string): Spinner {
  return ora ? ora({ text, color: SPINNER_COLOR }) : plainSpinner(text);
}

/** The first and the last text, one line each, as the library prints them without a terminal. */
function plainSpinner(initial: string): Spinner {
  const write = (icon: string, text: string) => {
    process.stderr.write(`${icon} ${text}\n`);
    return spinner;
  };
  const spinner: Spinner = {
    text: initial,
    start: () => write("-", spinner.text),
    succeed: (text = spinner.text) => write(UI_ICONS.SUCCESS, text),
    warn: (text = spinner.text) => write(UI_ICONS.WARN, text),
    fail: (text = spinner.text) => write(UI_ICONS.ERROR, text),
  };
  return spinner;
}

import process from "node:process";
import { ui } from "../ui/wizard.js";
import { UI_MESSAGES } from "../constants/ui-messages.js";

/**
 * A number from the environment. A wrong one is named and left out rather than fatal, because the
 * Git hooks run with the same environment and must not stop a commit.
 */
export function envNumber(name: string, min: number): number | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  if (Number.isSafeInteger(value) && value >= min) return value;
  ui.warn(UI_MESSAGES.ENV_NOT_A_NUMBER(name, min, raw));
  return undefined;
}

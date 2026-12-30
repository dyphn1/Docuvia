import process from "process";
import { createInterface } from "readline";

/** The whole of standard input, trimmed. */
export async function readStdin(): Promise<string> {
  const rl = createInterface({ input: process.stdin });
  const lines: string[] = [];
  try {
    for await (const line of rl) {
      lines.push(line);
    }
  } finally {
    // Issue #72: explicitly release the interface (drops its stream listeners) instead of relying
    // on the implicit close — a long-running process would otherwise leak the fd/listeners on
    // repeated calls. Idempotent: a naturally-completed iteration already closed it.
    rl.close();
  }
  return lines.join("\n").trim();
}

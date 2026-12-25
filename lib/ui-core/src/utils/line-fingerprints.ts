import { createHash } from "node:crypto";

/** Shorter lines (`}`, `return x;`) occur everywhere, so finding one again proves nothing. */
const MIN_LINE_LENGTH = 9;
const FINGERPRINT_LENGTH = 12;

/** Fingerprints of the lines worth recognising later; indentation does not matter. */
export function lineFingerprints(lines: string[]): string[] {
  return [
    ...new Set(
      lines
        .map((line) => line.trim().replace(/\s+/g, " "))
        .filter((line) => line.length >= MIN_LINE_LENGTH)
        .map((line) =>
          createHash("sha256")
            .update(line)
            .digest("hex")
            .slice(0, FINGERPRINT_LENGTH),
        ),
    ),
  ];
}

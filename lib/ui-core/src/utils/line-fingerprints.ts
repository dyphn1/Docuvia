import { createHash } from "node:crypto";

/** Shorter lines (`}`, `return x;`) occur everywhere, so finding one again proves nothing. */
const MIN_LINE_LENGTH = 9;
const FINGERPRINT_LENGTH = 12;

/** Fingerprints of the lines worth recognising later; indentation does not matter. Stored ones have
 *  the other spaces in them; without those, a formatter can change them freely. */
export function lineFingerprints(
  lines: string[],
  isSpaceIgnored = false,
): string[] {
  return [
    ...new Set(
      lines
        .map((line) =>
          isSpaceIgnored ? line.replace(/\s+/g, "") : line.trim(),
        )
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

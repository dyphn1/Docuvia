import { createHash } from "node:crypto";
import { ENCODING_HEX, HASH_ALGO_SHA256 } from "../constants/encoding.js";

/** Whether Git has exactly this text under this id. */
export function isBlobOf(blobHash: string, text: string): boolean {
  const bytes = Buffer.from(text, "utf8");
  return (
    createHash(blobHash.length === 64 ? HASH_ALGO_SHA256 : "sha1")
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest(ENCODING_HEX) === blobHash
  );
}

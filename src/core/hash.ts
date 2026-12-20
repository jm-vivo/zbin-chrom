import { createHash } from "crypto";

/**
 * Stable 32-bit FNV-1a hash formatted as an 8-character lowercase hex string.
 */
export function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Full-content cryptographic SHA-256 hash formatted as a 64-character lowercase hex string.
 */
export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/**
 * Normalizes imported file text (strips UTF-8 BOM, unifies line endings, trims outer whitespace)
 * so identical bookmark files hash identically across platforms while preserving full body sensitivity.
 */
export function normalizeImportContent(content: string): string {
  return content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
}

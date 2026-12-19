/** Milliseconds between 1601-01-01T00:00:00Z (Windows/Chrome epoch) and 1970-01-01T00:00:00Z (Unix epoch). */
export const CHROME_EPOCH_OFFSET_MS = 11_644_473_600_000;

/**
 * Converts a Chrome bookmark timestamp (microseconds since 1601-01-01 UTC) to Unix milliseconds.
 * Returns 0 when the input is empty, "0", non-numeric, or predates Unix epoch.
 */
export function chromeTimeToMs(
  value: string | number | undefined | null,
): number {
  if (value === undefined || value === null) return 0;
  const raw = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  const ms = Math.floor(raw / 1000) - CHROME_EPOCH_OFFSET_MS;
  return ms > 0 ? ms : 0;
}

/**
 * Converts Unix milliseconds to a Chrome bookmark timestamp string (microseconds since 1601-01-01 UTC).
 */
export function msToChromeTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0";
  const micros = Math.floor(ms + CHROME_EPOCH_OFFSET_MS) * 1000;
  return String(micros);
}

import { signal } from "nsh";
import { t } from "nsh/i18n";

const _relativeTimeClock = signal<number>(Date.now());

/**
 * Advances the reactive relative-time clock so UI labels like "刚刚" / "5 分钟前"
 * update periodically without triggering any data refresh or list recomputation.
 */
export function tickRelativeTimeClock(nowMs: number = Date.now()): void {
  _relativeTimeClock.set(nowMs);
}

export function formatRelativeTime(timestampMs: number, nowMs?: number): string {
  if (!timestampMs || timestampMs <= 0) return "";
  const effectiveNow = nowMs ?? Math.max(_relativeTimeClock(), Date.now());
  const diffSec = Math.max(0, Math.floor((effectiveNow - timestampMs) / 1000));
  if (diffSec < 60) return t("time.now");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t("time.minutes", { count: diffMin });
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return t("time.hours", { count: diffHour });
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return t("time.days", { count: diffDay });
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return t("time.months", { count: diffMonth });
  return t("time.years", { count: Math.floor(diffMonth / 12) });
}

export function formatDateTime(timestampMs: number): string {
  if (!timestampMs || timestampMs <= 0) return "";
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function compactUrl(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}

export function formatBatchTimestamp(timestampMs?: number): string {
  if (!timestampMs || !Number.isFinite(timestampMs) || timestampMs <= 0) return "";
  const d = new Date(timestampMs);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  const sec = String(d.getSeconds()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${min}:${sec}`;
}

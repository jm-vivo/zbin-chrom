import fs from "fs/promises";
import { join } from "path";
import process from "process";
import {
  createDefaultProviderInstances,
  sanitizeProviderInstances,
  type AiProviderInstance,
} from "./ai-providers";
import type { DedupeRollbackSnapshot } from "./dedupe-migration";
import { DEFAULT_NORMALIZE_OPTIONS, sanitizeNormalizeOptions } from "./normalize";
import type { NormalizeOptions, UserData } from "./types";

const LIBRARY_FILE = "library.json";
const AI_PROVIDERS_FILE = "ai-providers.json";
const SETTINGS_FILE = "settings.json";
const DEDUPE_ROLLBACK_FILE = "dedupe-rollback.json";
const MAX_DEDUPE_ROLLBACKS = 10;

export interface AppSettings {
  normalizeOptions: NormalizeOptions;
}

function resolveDataDir(override?: string | null): string | null {
  const dir = override ?? process.dataDir;
  return dir && dir.trim() ? dir : null;
}

function getErrorCode(err: unknown): string {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "";
}

/**
 * Loads locally persisted user metadata (tags, notes, stars, custom titles) from `${dataDir}/library.json`.
 * Returns an empty object when the file does not exist or dataDir is unavailable.
 */
export async function loadUserData(
  dataDirOverride?: string | null,
): Promise<UserData> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return {};

  const filePath = join(dir, LIBRARY_FILE);
  try {
    const text = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as UserData;
  } catch (err) {
    const code = getErrorCode(err);
    if (code === "ENOENT" || code === "ERR_ACCESS_DENIED") {
      return {};
    }
    return {};
  }
}

/**
 * Saves user metadata to `${dataDir}/library.json`.
 */
export async function saveUserData(
  data: UserData,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return false;

  try {
    await fs.mkdir(dir, { recursive: true });
    const filePath = join(dir, LIBRARY_FILE);
    await fs.writeFile(filePath, JSON.stringify(data, null, 2));
    return true;
  } catch {
    return false;
  }
}

/**
 * Writes exported Netscape HTML into `${dataDir}/exports/bookmarks-YYYY-MM-DD.html`.
 */
export async function writeExportFile(
  html: string,
  now: Date = new Date(),
  dataDirOverride?: string | null,
): Promise<string | null> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return null;

  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const exportDir = join(dir, "exports");
  const filePath = join(exportDir, `bookmarks-${y}-${m}-${d}.html`);

  await fs.mkdir(exportDir, { recursive: true });
  await fs.writeFile(filePath, html);
  return filePath;
}

/**
 * Writes a versioned JSON backup into `${dataDir}/exports/backup-YYYY-MM-DD.json`.
 */
export async function writeBackupFile(
  json: string,
  now: Date = new Date(),
  dataDirOverride?: string | null,
): Promise<string | null> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return null;

  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const exportDir = join(dir, "exports");
  const filePath = join(exportDir, `backup-${y}-${m}-${d}.json`);

  await fs.mkdir(exportDir, { recursive: true });
  await fs.writeFile(filePath, json);
  return filePath;
}

/**
 * Loads persisted AI provider instances from `${dataDir}/ai-providers.json`.
 */
export async function loadProviderInstances(
  dataDirOverride?: string | null,
): Promise<AiProviderInstance[]> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return createDefaultProviderInstances();

  const filePath = join(dir, AI_PROVIDERS_FILE);
  try {
    const text = await fs.readFile(filePath, "utf8");
    return sanitizeProviderInstances(JSON.parse(text) as unknown);
  } catch {
    return createDefaultProviderInstances();
  }
}

/**
 * Persists AI provider instances to `${dataDir}/ai-providers.json`.
 */
export async function saveProviderInstances(
  instances: readonly AiProviderInstance[],
  dataDirOverride?: string | null,
): Promise<boolean> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return false;

  try {
    await fs.mkdir(dir, { recursive: true });
    const filePath = join(dir, AI_PROVIDERS_FILE);
    await fs.writeFile(filePath, JSON.stringify(instances, null, 2));
    return true;
  } catch {
    return false;
  }
}

async function writeJsonAtomic(
  filePath: string,
  payload: unknown,
): Promise<void> {
  const body = JSON.stringify(payload, null, 2);
  const tmpPath = `${filePath}.tmp`;
  try {
    await fs.writeFile(tmpPath, body);
    await fs.rename(tmpPath, filePath);
  } catch {
    try {
      await fs.unlink(tmpPath);
    } catch {
      // Ignore cleanup failure
    }
    await fs.writeFile(filePath, body);
  }
}

function defaultAppSettings(): AppSettings {
  return {
    normalizeOptions: {
      ...DEFAULT_NORMALIZE_OPTIONS,
      trackingParams: [...DEFAULT_NORMALIZE_OPTIONS.trackingParams],
    },
  };
}

/**
 * Parses and sanitizes persisted `settings.json` text into a safe `AppSettings` object.
 */
export function parseAppSettingsJson(text: string): AppSettings {
  const fallback = defaultAppSettings();
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return fallback;
    }
    const obj = parsed as Record<string, unknown>;
    return {
      normalizeOptions: sanitizeNormalizeOptions(obj.normalizeOptions),
    };
  } catch {
    return fallback;
  }
}

/**
 * Serializes `AppSettings` into canonical formatted JSON for `settings.json`.
 */
export function serializeAppSettings(settings: AppSettings): string {
  return JSON.stringify(
    { normalizeOptions: sanitizeNormalizeOptions(settings.normalizeOptions) },
    null,
    2,
  );
}

/**
 * Loads persisted app settings (including `normalizeOptions`) from `${dataDir}/settings.json`.
 */
export async function loadAppSettings(
  dataDirOverride?: string | null,
): Promise<AppSettings> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return defaultAppSettings();

  const filePath = join(dir, SETTINGS_FILE);
  try {
    const text = await fs.readFile(filePath, "utf8");
    return parseAppSettingsJson(text);
  } catch {
    return defaultAppSettings();
  }
}

/**
 * Persists app settings (including `normalizeOptions`) to `${dataDir}/settings.json`.
 */
export async function saveAppSettings(
  settings: AppSettings,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return false;

  try {
    await fs.mkdir(dir, { recursive: true });
    await writeJsonAtomic(join(dir, SETTINGS_FILE), {
      normalizeOptions: sanitizeNormalizeOptions(settings.normalizeOptions),
    });
    return true;
  } catch {
    return false;
  }
}

function sanitizeRollbackSnapshot(raw: unknown): DedupeRollbackSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || !obj.id.trim()) return null;
  if (typeof obj.appliedAt !== "number" || !Number.isFinite(obj.appliedAt)) {
    return null;
  }
  if (
    !obj.prevUserData ||
    typeof obj.prevUserData !== "object" ||
    Array.isArray(obj.prevUserData)
  ) {
    return null;
  }
  const summaryRaw =
    obj.summary && typeof obj.summary === "object" && !Array.isArray(obj.summary)
      ? (obj.summary as Record<string, unknown>)
      : {};
  const num = (v: unknown): number =>
    typeof v === "number" && Number.isFinite(v) ? v : 0;

  return {
    id: obj.id,
    appliedAt: obj.appliedAt,
    fromOptions: sanitizeNormalizeOptions(obj.fromOptions),
    toOptions: sanitizeNormalizeOptions(obj.toOptions),
    prevUserData: obj.prevUserData as UserData,
    backupPath: typeof obj.backupPath === "string" ? obj.backupPath : null,
    summary: {
      splitCount: num(summaryRaw.splitCount),
      mergeCount: num(summaryRaw.mergeCount),
      autoMigratedCount: num(summaryRaw.autoMigratedCount),
      conflictCount: num(summaryRaw.conflictCount),
      resolvedConflictCount: num(summaryRaw.resolvedConflictCount),
    },
  };
}

/**
 * Parses and sanitizes persisted `dedupe-rollback.json` text (bounded newest-first list).
 */
export function parseDedupeRollbackHistoryJson(
  text: string,
): DedupeRollbackSnapshot[] {
  try {
    const parsed = JSON.parse(text) as unknown;
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .map(sanitizeRollbackSnapshot)
      .filter((s): s is DedupeRollbackSnapshot => s !== null)
      .slice(0, MAX_DEDUPE_ROLLBACKS);
  } catch {
    return [];
  }
}

/**
 * Serializes rollback snapshots (capped at `MAX_DEDUPE_ROLLBACKS`) to JSON.
 */
export function serializeDedupeRollbackHistory(
  history: readonly DedupeRollbackSnapshot[],
): string {
  return JSON.stringify(history.slice(0, MAX_DEDUPE_ROLLBACKS), null, 2);
}

/**
 * Loads persisted deduplication-rule rollback snapshots (newest first) from `${dataDir}/dedupe-rollback.json`.
 */
export async function loadDedupeRollbackHistory(
  dataDirOverride?: string | null,
): Promise<DedupeRollbackSnapshot[]> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return [];

  const filePath = join(dir, DEDUPE_ROLLBACK_FILE);
  try {
    const text = await fs.readFile(filePath, "utf8");
    return parseDedupeRollbackHistoryJson(text);
  } catch {
    return [];
  }
}

/**
 * Persists deduplication-rule rollback snapshots (newest first, capped at `MAX_DEDUPE_ROLLBACKS`)
 * to `${dataDir}/dedupe-rollback.json`.
 */
export async function saveDedupeRollbackHistory(
  history: readonly DedupeRollbackSnapshot[],
  dataDirOverride?: string | null,
): Promise<boolean> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return false;

  try {
    await fs.mkdir(dir, { recursive: true });
    await writeJsonAtomic(
      join(dir, DEDUPE_ROLLBACK_FILE),
      history.slice(0, MAX_DEDUPE_ROLLBACKS),
    );
    return true;
  } catch {
    return false;
  }
}

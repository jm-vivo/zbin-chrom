import fs from "fs/promises";
import { Storage } from "nsh";
import { join } from "path";
import process from "process";
import {
  createDefaultProviderInstances,
  sanitizeProviderInstances,
  type AiProviderInstance,
} from "./ai-providers";
import type { UserData } from "./types";

const LIBRARY_FILE = "library.json";
const AI_PROVIDERS_FILE = "ai-providers.json";
const SOURCE_PREFS_FILE = "source-prefs.json";
export const SOURCE_PREFS_STORAGE_KEY = "source-prefs";

export type SourceVisibilityPrefs = Record<string, boolean>;

export interface PersistResult {
  ok: boolean;
  error?: string;
}

export interface PersistenceFs {
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

function formatPersistError(err: unknown): string {
  const code = getErrorCode(err);
  const message = err instanceof Error ? err.message : String(err);
  if (code && message && !message.includes(code)) {
    return `${code}: ${message}`;
  }
  return code || message || "UNKNOWN";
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

/**
 * Loads per-source visibility preferences (`sourceId -> enabled`).
 * Uses `${dataDir}/source-prefs.json` when a data directory is available, or falls back to
 * NSH `Storage` when the host has no `dataDir` (i.e. `dataDirOverride === undefined`).
 * Invalid or non-boolean entries are ignored; missing/corrupt data falls back to `{}`.
 */
export async function loadSourcePrefs(
  dataDirOverride?: string | null,
  fsImpl: Pick<PersistenceFs, "readFile"> = fs,
): Promise<SourceVisibilityPrefs> {
  const dir = resolveDataDir(dataDirOverride);
  let text: string | null = null;

  if (dir) {
    const filePath = join(dir, SOURCE_PREFS_FILE);
    try {
      text = await fsImpl.readFile(filePath, "utf8");
    } catch {
      return {};
    }
  } else if (dataDirOverride === undefined) {
    try {
      text = await Storage.getItem(SOURCE_PREFS_STORAGE_KEY);
    } catch {
      return {};
    }
  } else {
    return {};
  }

  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const clean: SourceVisibilityPrefs = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (key && typeof value === "boolean") {
        clean[key] = value;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

/**
 * Atomically persists per-source visibility preferences to `${dataDir}/source-prefs.json`,
 * or to NSH `Storage` when the host has no `dataDir` (`dataDirOverride === undefined`).
 * Returns `{ ok: false, error }` with the failure reason instead of swallowing errors.
 */
export async function saveSourcePrefs(
  prefs: SourceVisibilityPrefs,
  dataDirOverride?: string | null,
  fsImpl: PersistenceFs = fs,
): Promise<PersistResult> {
  const clean: SourceVisibilityPrefs = {};
  for (const [key, value] of Object.entries(prefs)) {
    if (key && typeof value === "boolean") {
      clean[key] = value;
    }
  }
  const serialized = JSON.stringify(clean, null, 2);
  const dir = resolveDataDir(dataDirOverride);

  if (!dir) {
    if (dataDirOverride === undefined) {
      try {
        await Storage.setItem(SOURCE_PREFS_STORAGE_KEY, serialized);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: formatPersistError(err) };
      }
    }
    return { ok: false, error: "no-data-dir" };
  }

  const filePath = join(dir, SOURCE_PREFS_FILE);
  const tmpPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;

  try {
    await fsImpl.mkdir(dir, { recursive: true });
    await fsImpl.writeFile(tmpPath, serialized);
    await fsImpl.rename(tmpPath, filePath);
    return { ok: true };
  } catch (err) {
    try {
      await fsImpl.unlink(tmpPath);
    } catch {
      // Ignore cleanup failure for temp file
    }
    return { ok: false, error: formatPersistError(err) };
  }
}

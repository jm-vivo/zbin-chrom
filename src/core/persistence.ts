import fs from "fs/promises";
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
const SOURCE_ALIASES_FILE = "source-aliases.json";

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
 * Sanitizes a persisted source alias map, trimming strings and dropping blank entries.
 */
export function sanitizeSourceAliases(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key !== "string" || !key.trim()) continue;
    if (typeof val !== "string") continue;
    const trimmed = val.trim();
    if (trimmed.length > 0) {
      out[key] = trimmed;
    }
  }
  return out;
}

/**
 * Loads persisted user-defined source display aliases from `${dataDir}/source-aliases.json`.
 */
export async function loadSourceAliases(
  dataDirOverride?: string | null,
): Promise<Record<string, string>> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return {};

  const filePath = join(dir, SOURCE_ALIASES_FILE);
  try {
    const text = await fs.readFile(filePath, "utf8");
    return sanitizeSourceAliases(JSON.parse(text) as unknown);
  } catch {
    return {};
  }
}

/**
 * Persists user-defined source display aliases to `${dataDir}/source-aliases.json`.
 */
export async function saveSourceAliases(
  aliases: Readonly<Record<string, string>>,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return false;

  try {
    await fs.mkdir(dir, { recursive: true });
    const filePath = join(dir, SOURCE_ALIASES_FILE);
    const cleaned = sanitizeSourceAliases(aliases);
    await fs.writeFile(filePath, JSON.stringify(cleaned, null, 2));
    return true;
  } catch {
    return false;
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

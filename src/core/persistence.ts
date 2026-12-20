import fs from "fs/promises";
import { join } from "path";
import process from "process";
import {
  createDefaultProviderInstances,
  parsePersistedProviderInstances,
  sanitizeProviderInstances,
  serializeProviderInstancesForDisk,
  type AiProviderInstance,
} from "./ai-providers";
import {
  defaultCredentialManager,
  type CredentialAvailability,
  type CredentialManager,
} from "./credential-store";
import type { UserData } from "./types";

const LIBRARY_FILE = "library.json";
const AI_PROVIDERS_FILE = "ai-providers.json";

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

export interface PersistenceFs {
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string): Promise<void>;
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

const DEFAULT_PERSISTENCE_FS: PersistenceFs = {
  readFile: (p, enc) => fs.readFile(p, enc),
  writeFile: (p, data) => fs.writeFile(p, data),
  mkdir: (p, opts) => fs.mkdir(p, opts),
  rename: (from, to) => fs.rename(from, to),
  unlink: (p) => fs.unlink(p),
};

export interface SaveProviderInstancesOptions {
  /**
   * Unmigrated legacy plaintext keys whose migration failed, preserved solely to keep
   * the user's original configuration recoverable until migration succeeds or the key is deleted.
   */
  preserveLegacyKeys?: ReadonlyMap<string, string>;
  /** Optional virtual filesystem override for deterministic unit testing. */
  fs?: PersistenceFs;
}

export interface ProviderMigrationFailure {
  id: string;
  displayName: string;
  errorCode: string;
}

export interface ProviderLoadMigrationResult {
  instances: AiProviderInstance[];
  migratedIds: string[];
  failedMigrations: ProviderMigrationFailure[];
  availability: CredentialAvailability;
}

/**
 * Loads persisted AI provider instances from `${dataDir}/ai-providers.json`
 * without ever attaching plaintext `apiKey` fields to the returned instances.
 */
export async function loadProviderInstances(
  dataDirOverride?: string | null,
  fsImpl: PersistenceFs = DEFAULT_PERSISTENCE_FS,
): Promise<AiProviderInstance[]> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return createDefaultProviderInstances();

  const filePath = join(dir, AI_PROVIDERS_FILE);
  try {
    const text = await fsImpl.readFile(filePath, "utf8");
    return sanitizeProviderInstances(JSON.parse(text) as unknown);
  } catch {
    return createDefaultProviderInstances();
  }
}

/**
 * Persists AI provider instances to `${dataDir}/ai-providers.json` using an atomic
 * temp-file write + rename. Normal configs contain ONLY opaque `credentialRef` values
 * and never plaintext API keys.
 */
export async function saveProviderInstances(
  instances: readonly AiProviderInstance[],
  dataDirOverride?: string | null,
  options?: SaveProviderInstancesOptions,
): Promise<boolean> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return false;
  const fsImpl = options?.fs ?? DEFAULT_PERSISTENCE_FS;

  const payload = serializeProviderInstancesForDisk(
    instances,
    options?.preserveLegacyKeys,
  );
  const serialized = JSON.stringify(payload, null, 2);
  const filePath = join(dir, AI_PROVIDERS_FILE);
  const tmpPath = join(
    dir,
    `.${AI_PROVIDERS_FILE}.tmp.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`,
  );

  try {
    await fsImpl.mkdir(dir, { recursive: true });
    await fsImpl.writeFile(tmpPath, serialized);
    await fsImpl.rename(tmpPath, filePath);
    return true;
  } catch {
    try {
      await fsImpl.unlink(tmpPath);
    } catch {
      // Ignore cleanup errors
    }
    return false;
  }
}

/**
 * Loads persisted AI provider instances and safely migrates any legacy plaintext `apiKey`
 * fields into the OS credential store:
 * - Writes and verifies read-back in the credential store BEFORE clearing old JSON fields.
 * - Only overwrites `ai-providers.json` for providers whose migration succeeded.
 * - If migration (or disk cleanup) fails, preserves the original recoverable state and reports failures.
 */
export async function loadAndMigrateProviderInstances(options?: {
  dataDirOverride?: string | null;
  credentialManager?: CredentialManager;
  fs?: PersistenceFs;
  writeProviders?: (
    instances: readonly AiProviderInstance[],
    dataDirOverride?: string | null,
    saveOptions?: SaveProviderInstancesOptions,
  ) => Promise<boolean>;
}): Promise<ProviderLoadMigrationResult> {
  const credManager = options?.credentialManager ?? defaultCredentialManager;
  const fsImpl = options?.fs ?? DEFAULT_PERSISTENCE_FS;
  const writeProviders =
    options?.writeProviders ??
    ((insts, dirOverride, saveOpts) =>
      saveProviderInstances(insts, dirOverride, {
        ...saveOpts,
        fs: saveOpts?.fs ?? fsImpl,
      }));
  const availability = await credManager.checkAvailability(true);

  const dir = resolveDataDir(options?.dataDirOverride);
  if (!dir) {
    return {
      instances: createDefaultProviderInstances(),
      migratedIds: [],
      failedMigrations: [],
      availability,
    };
  }

  const filePath = join(dir, AI_PROVIDERS_FILE);
  let parsed: unknown;
  try {
    const text = await fsImpl.readFile(filePath, "utf8");
    parsed = JSON.parse(text) as unknown;
  } catch {
    return {
      instances: createDefaultProviderInstances(),
      migratedIds: [],
      failedMigrations: [],
      availability,
    };
  }

  const { instances, legacyApiKeys } = parsePersistedProviderInstances(parsed);
  const migratedIds: string[] = [];
  const migratedRecords: Array<{
    id: string;
    displayName: string;
    legacySecret: string;
    newRef: string;
    prevRef?: string;
  }> = [];
  const failedMigrations: ProviderMigrationFailure[] = [];
  const nextInstances: AiProviderInstance[] = [];

  for (const inst of instances) {
    const legacySecret = legacyApiKeys[inst.id];
    if (inst.kind === "openai-compatible" && legacySecret) {
      const res = await credManager.migrateLegacyKey(
        inst.id,
        legacySecret,
        inst.credentialRef,
      );
      if (res.ok && res.credentialRef) {
        nextInstances.push({ ...inst, credentialRef: res.credentialRef });
        migratedIds.push(inst.id);
        migratedRecords.push({
          id: inst.id,
          displayName: inst.displayName,
          legacySecret,
          newRef: res.credentialRef,
          prevRef: inst.credentialRef,
        });
      } else {
        nextInstances.push(inst);
        failedMigrations.push({
          id: inst.id,
          displayName: inst.displayName,
          errorCode: res.errorCode ?? "migration_failed",
        });
      }
      continue;
    }

    if (inst.kind === "openai-compatible" && inst.credentialRef) {
      await credManager.verifyStoredRef(inst.credentialRef);
    }
    nextInstances.push(inst);
  }

  // Only rewrite `ai-providers.json` if at least one legacy key migrated successfully.
  // Any provider whose migration failed keeps its original legacy key preserved on disk.
  if (migratedIds.length > 0) {
    const saved = await writeProviders(nextInstances, options?.dataDirOverride, {
      preserveLegacyKeys: credManager.getPendingLegacyMap(),
    });
    if (!saved) {
      // Roll back in-memory refs & newly created keychain items so disk + memory stay consistent
      const rolledBackById = new Map<string, AiProviderInstance>();
      for (const rec of migratedRecords) {
        await credManager.rollbackMigratedKey(
          rec.id,
          rec.legacySecret,
          rec.newRef,
          "config_save_failed",
        );
        failedMigrations.push({
          id: rec.id,
          displayName: rec.displayName,
          errorCode: "config_save_failed",
        });
      }
      for (const orig of instances) {
        rolledBackById.set(orig.id, orig);
      }
      return {
        instances: instances.map((i) => rolledBackById.get(i.id) ?? i),
        migratedIds: [],
        failedMigrations,
        availability: credManager.getCachedAvailability(),
      };
    }
  }

  return {
    instances: nextInstances,
    migratedIds,
    failedMigrations,
    availability: credManager.getCachedAvailability(),
  };
}

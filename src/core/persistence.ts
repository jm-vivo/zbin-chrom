import fs from "fs/promises";
import { Storage } from "nsh";
import { basename, join } from "path";
import process from "process";
import {
  createDefaultProviderInstances,
  parsePersistedProviderInstances,
  sanitizeProviderInstances,
  serializeProviderInstancesForDisk,
  type AiProviderInstance,
} from "./ai-providers";
import {
  parseBackupJson,
  type BackupKind,
  type BackupPayload,
} from "./backup";
import {
  defaultCredentialManager,
  type CredentialAvailability,
  type CredentialManager,
} from "./credential-store";
import type { DedupeRollbackSnapshot } from "./dedupe-migration";
import { DEFAULT_NORMALIZE_OPTIONS, sanitizeNormalizeOptions } from "./normalize";
import type { NormalizeOptions, UserData } from "./types";

const LIBRARY_FILE = "library.json";
const AI_PROVIDERS_FILE = "ai-providers.json";
const EXPORTS_DIR = "exports";
const SETTINGS_FILE = "settings.json";
const DEDUPE_ROLLBACK_FILE = "dedupe-rollback.json";
const SOURCE_PREFS_FILE = "source-prefs.json";
const SOURCE_ALIASES_FILE = "source-aliases.json";
export const SOURCE_PREFS_STORAGE_KEY = "source-prefs";

export type SourceVisibilityPrefs = Record<string, boolean>;

export interface SourcePrefsPersistResult {
  ok: boolean;
  error?: string;
}

export interface SourcePrefsFs {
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
const MAX_DEDUPE_ROLLBACKS = 10;

export interface AppSettings {
  normalizeOptions: NormalizeOptions;
}

export interface PersistenceFs {
  exists(path: string): Promise<boolean>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  stat(path: string): Promise<{ size: number; mtimeMs: number }>;
  mkdir(path: string, options?: { recursive?: boolean | null } | null): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

export interface PersistenceOptions {
  dataDir?: string | null;
  fs?: PersistenceFs;
}

export type PersistenceErrorCode =
  | "E_NO_DATA_DIR"
  | "E_PERMISSION_DENIED"
  | "E_NO_SPACE"
  | "E_IO";

export interface PersistenceErrorInfo {
  code: PersistenceErrorCode;
  rawCode?: string;
  path?: string;
  message: string;
}

export type PersistResult =
  | { ok: true; path: string }
  | { ok: false; error: PersistenceErrorInfo };

export interface WriteBackupOptions extends PersistenceOptions {
  now?: Date;
  kind?: BackupKind;
}

export interface WriteExportOptions extends PersistenceOptions {
  now?: Date;
}

export interface BackupRecord {
  /** Stable identifier (basename, e.g. `backup-2026-12-20_18-05-09-001-manual.json`). */
  id: string;
  /** Full path to the backup JSON file. */
  path: string;
  /** Filename without directory prefix. */
  fileName: string;
  /** Origin/trigger of this recovery point. */
  kind: BackupKind;
  /** Creation timestamp in epoch ms. */
  createdAt: number;
  /** Optional descriptive label stored in the backup payload. */
  label?: string;
  /** Size in bytes. */
  sizeBytes: number;
  /** Number of bookmark metadata records in `userData`. */
  itemCount: number;
  /** Number of sources captured in the backup. */
  sourceCount: number;
}

export class PersistenceError extends Error {
  readonly code: PersistenceErrorCode;
  readonly rawCode?: string;
  readonly path?: string;

  constructor(info: PersistenceErrorInfo) {
    super(info.message);
    this.name = "PersistenceError";
    this.code = info.code;
    this.rawCode = info.rawCode;
    this.path = info.path;
  }

  toInfo(): PersistenceErrorInfo {
    return {
      code: this.code,
      ...(this.rawCode ? { rawCode: this.rawCode } : {}),
      ...(this.path ? { path: this.path } : {}),
      message: this.message,
    };
  }
}

let _defaultConfig: PersistenceOptions | null = null;
const _inFlightExportSeq = new Map<string, number>();
const _reservedExportPaths = new Set<string>();
let _tempNonce = 0;

/**
 * Overrides default persistence `fs` / `dataDir` (primarily for deterministic unit & store tests).
 * Pass `null` to restore defaults (`fs/promises` + `process.dataDir`).
 */
export function setPersistenceConfig(config: PersistenceOptions | null): void {
  _defaultConfig = config;
  _inFlightExportSeq.clear();
  _reservedExportPaths.clear();
}

const STORAGE_FS_ROOT = "/__nsh_storage__";
const STORAGE_KEY_PREFIX = "zbin_vfs:";

function makeStorageNotFound(path: string): Error & { code: string } {
  const err = new Error(`ENOENT: no such file '${path}'`) as Error & {
    code: string;
  };
  err.code = "ENOENT";
  return err;
}

function normalizeVirtualPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

function createStorageBackedFs(): PersistenceFs {
  const keyFor = (p: string) => `${STORAGE_KEY_PREFIX}${normalizeVirtualPath(p)}`;

  return {
    async exists(p: string) {
      const norm = normalizeVirtualPath(p);
      if (norm === STORAGE_FS_ROOT || norm === `${STORAGE_FS_ROOT}/${EXPORTS_DIR}`) {
        return true;
      }
      const val = await Storage.getItem(keyFor(norm));
      if (val !== null) return true;
      const prefix = `${keyFor(norm)}/`;
      const keys = await Storage.keys();
      return keys.some((k) => k.startsWith(prefix));
    },
    async readFile(p: string) {
      const val = await Storage.getItem(keyFor(p));
      if (val === null) throw makeStorageNotFound(p);
      return val;
    },
    async writeFile(p: string, data: string) {
      await Storage.setItem(keyFor(p), data);
    },
    async readdir(p: string) {
      const prefix = `${keyFor(p)}/`;
      const keys = await Storage.keys();
      const children = new Set<string>();
      for (const k of keys) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        const seg = rest.split("/")[0];
        if (seg) children.add(seg);
      }
      return Array.from(children).sort();
    },
    async stat(p: string) {
      const val = await Storage.getItem(keyFor(p));
      if (val === null) throw makeStorageNotFound(p);
      return {
        size: new TextEncoder().encode(val).byteLength,
        mtimeMs: Date.now(),
      };
    },
    async mkdir() {
      // Flat key namespace requires no directory creation
    },
    async rename(from: string, to: string) {
      const val = await Storage.getItem(keyFor(from));
      if (val === null) throw makeStorageNotFound(from);
      await Storage.setItem(keyFor(to), val);
      await Storage.removeItem(keyFor(from));
    },
    async unlink(p: string) {
      await Storage.removeItem(keyFor(p));
    },
  };
}

const _storageFs = createStorageBackedFs();

interface ResolvedTarget {
  dir: string;
  fsImpl: PersistenceFs;
}

function resolveTarget(
  override?: string | null,
  options?: PersistenceOptions,
): ResolvedTarget | null {
  const hasExplicitDir =
    override !== undefined ||
    options?.dataDir !== undefined ||
    _defaultConfig?.dataDir !== undefined;
  const raw =
    override !== undefined
      ? override
      : options?.dataDir !== undefined
        ? options.dataDir
        : _defaultConfig?.dataDir !== undefined
          ? _defaultConfig.dataDir
          : process.dataDir;

  if (raw && raw.trim()) {
    return {
      dir: raw,
      fsImpl: options?.fs ?? _defaultConfig?.fs ?? fs,
    };
  }

  // Only fall back to app-scoped `nsh` Storage when no explicit `dataDir` / `fs` was forced
  // and the host runtime (e.g. headless `nsh test` or web) has no filesystem `process.dataDir`.
  const hasExplicitFs = Boolean(options?.fs || _defaultConfig?.fs);
  if (!hasExplicitDir && !hasExplicitFs) {
    return {
      dir: STORAGE_FS_ROOT,
      fsImpl: _storageFs,
    };
  }

  return null;
}

function getFs(options?: PersistenceOptions): PersistenceFs {
  return options?.fs ?? _defaultConfig?.fs ?? fs;
}

function getErrorCode(err: unknown): string {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "";
}

export function classifyPersistenceError(
  err: unknown,
  path?: string,
): PersistenceErrorInfo {
  if (err instanceof PersistenceError) {
    return err.toInfo();
  }
  const rawCode = getErrorCode(err);
  const msg = err instanceof Error ? err.message : String(err);

  let code: PersistenceErrorCode = "E_IO";
  if (
    rawCode === "EACCES" ||
    rawCode === "EPERM" ||
    rawCode === "EROFS" ||
    rawCode === "ERR_ACCESS_DENIED" ||
    /EACCES|EPERM|EROFS|permission denied|read-only/i.test(msg)
  ) {
    code = "E_PERMISSION_DENIED";
  } else if (
    rawCode === "ENOSPC" ||
    rawCode === "EDQUOT" ||
    rawCode === "ERR_NSH_QUOTA_EXCEEDED" ||
    /ENOSPC|EDQUOT|ERR_NSH_QUOTA_EXCEEDED|no space left|disk full|quota/i.test(msg)
  ) {
    code = "E_NO_SPACE";
  } else if (
    rawCode === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" ||
    /no app.*running|storage.*unavailable/i.test(msg)
  ) {
    code = "E_NO_DATA_DIR";
  }

  return {
    code,
    ...(rawCode ? { rawCode } : {}),
    ...(path ? { path } : {}),
    message: msg || code,
  };
}

function noDataDirError(): PersistenceError {
  return new PersistenceError({
    code: "E_NO_DATA_DIR",
    message: "Local data directory is unavailable",
  });
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatLocalTimestampSlug(now: Date): string {
  const y = now.getFullYear();
  const m = pad2(now.getMonth() + 1);
  const d = pad2(now.getDate());
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  const ss = pad2(now.getSeconds());
  return `${y}-${m}-${d}_${hh}-${mm}-${ss}`;
}

function sanitizeBackupKindSlug(kind?: BackupKind): string {
  switch (kind) {
    case "rule-organize":
      return "rule-organize";
    case "ai-organize":
      return "ai-organize";
    case "pre-restore":
      return "pre-restore";
    case "legacy":
      return "legacy";
    case "manual":
    default:
      return "manual";
  }
}

export function inferBackupKindFromFileName(fileName: string): BackupKind {
  const lower = fileName.toLowerCase();
  if (lower.includes("-rule-organize.") || lower.includes("-rule-organize-")) {
    return "rule-organize";
  }
  if (lower.includes("-ai-organize.") || lower.includes("-ai-organize-")) {
    return "ai-organize";
  }
  if (lower.includes("-pre-restore.") || lower.includes("-pre-restore-")) {
    return "pre-restore";
  }
  if (lower.includes("-manual.") || lower.includes("-manual-")) {
    return "manual";
  }
  return "legacy";
}

async function writeFileAtomic(
  fsImpl: PersistenceFs,
  dir: string,
  filePath: string,
  content: string,
): Promise<void> {
  // Storage.setItem replaces one key atomically. Staging a second key would
  // double quota usage and could report failure after a successful replacement.
  if (fsImpl === _storageFs) return fsImpl.writeFile(filePath, content);
  await fsImpl.mkdir(dir, { recursive: true });
  _tempNonce = (_tempNonce + 1) % 1_000_000;
  const tmpPath = join(
    dir,
    `.tmp-${basename(filePath)}-${Date.now()}-${_tempNonce}`,
  );
  try {
    await fsImpl.writeFile(tmpPath, content);
    await fsImpl.rename(tmpPath, filePath);
  } catch (err) {
    try {
      if (await fsImpl.exists(tmpPath)) {
        await fsImpl.unlink(tmpPath);
      }
    } catch {
      // Ignore cleanup errors so the original write failure surfaces intact
    }
    throw new PersistenceError(classifyPersistenceError(err, filePath));
  }
}

async function allocateUniqueExportPath(params: {
  fsImpl: PersistenceFs;
  exportDir: string;
  prefix: "backup" | "bookmarks";
  stamp: string;
  suffix: string;
  ext: ".json" | ".html";
}): Promise<string> {
  const { fsImpl, exportDir, prefix, stamp, suffix, ext } = params;
  await fsImpl.mkdir(exportDir, { recursive: true });

  const basePrefix = `${prefix}-${stamp}-`;
  const seqPattern = new RegExp(
    `^${prefix}-${stamp.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d{3,})(?:-|\\.)`,
  );

  let maxDiskSeq = 0;
  try {
    const entries = await fsImpl.readdir(exportDir);
    for (const name of entries) {
      const m = seqPattern.exec(name);
      if (m && m[1]) {
        const parsed = Number.parseInt(m[1], 10);
        if (Number.isFinite(parsed) && parsed > maxDiskSeq) {
          maxDiskSeq = parsed;
        }
      }
    }
  } catch (err) {
    const code = getErrorCode(err);
    if (code !== "ENOENT") {
      throw new PersistenceError(classifyPersistenceError(err, exportDir));
    }
  }

  const key = `${exportDir}::${basePrefix}`;
  let seq = Math.max(maxDiskSeq, _inFlightExportSeq.get(key) ?? 0) + 1;

  while (true) {
    const seqStr = String(seq).padStart(3, "0");
    const fileName = suffix
      ? `${basePrefix}${seqStr}-${suffix}${ext}`
      : `${basePrefix}${seqStr}${ext}`;
    const candidate = join(exportDir, fileName);
    if (_reservedExportPaths.has(candidate)) {
      seq = Math.max(seq + 1, (_inFlightExportSeq.get(key) ?? 0) + 1);
      continue;
    }
    _reservedExportPaths.add(candidate);
    _inFlightExportSeq.set(key, Math.max(seq, _inFlightExportSeq.get(key) ?? 0));
    try {
      if (!(await fsImpl.exists(candidate))) {
        return candidate;
      }
      _reservedExportPaths.delete(candidate);
    } catch (err) {
      _reservedExportPaths.delete(candidate);
      throw err;
    }
    seq = Math.max(seq + 1, (_inFlightExportSeq.get(key) ?? 0) + 1);
  }
}

/**
 * Loads locally persisted user metadata (tags, notes, stars, custom titles) from `${dataDir}/library.json`.
 * Returns an empty object when the file does not exist or dataDir is unavailable.
 */
export async function loadUserData(
  dataDirOrOptions?: string | null | PersistenceOptions,
): Promise<UserData> {
  const opts: PersistenceOptions | undefined =
    typeof dataDirOrOptions === "object" && dataDirOrOptions !== null
      ? dataDirOrOptions
      : undefined;
  const target = resolveTarget(
    typeof dataDirOrOptions === "string" || dataDirOrOptions === null
      ? dataDirOrOptions
      : undefined,
    opts,
  );
  if (!target) return {};

  const { dir, fsImpl } = target;
  const filePath = join(dir, LIBRARY_FILE);
  try {
    const text = await fsImpl.readFile(filePath, "utf8");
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
 * Atomically saves user metadata to `${dataDir}/library.json` and returns structured success/error metadata.
 * Existing `library.json` is never truncated or corrupted when disk writes fail (e.g. EACCES / ENOSPC).
 */
export async function saveUserDataResult(
  data: UserData,
  options?: PersistenceOptions,
): Promise<PersistResult> {
  const target = resolveTarget(undefined, options);
  if (!target) {
    return { ok: false, error: noDataDirError().toInfo() };
  }

  const { dir, fsImpl } = target;
  const filePath = join(dir, LIBRARY_FILE);
  try {
    await writeFileAtomic(fsImpl, dir, filePath, JSON.stringify(data, null, 2));
    return { ok: true, path: filePath };
  } catch (err) {
    return { ok: false, error: classifyPersistenceError(err, filePath) };
  }
}

/**
 * Saves user metadata to `${dataDir}/library.json`.
 */
export async function saveUserData(
  data: UserData,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const res = await saveUserDataResult(
    data,
    dataDirOverride !== undefined ? { dataDir: dataDirOverride } : undefined,
  );
  return res.ok;
}

/**
 * Writes exported Netscape HTML into a unique versioned file
 * `${dataDir}/exports/bookmarks-YYYY-MM-DD_HH-MM-SS-NNN.html`.
 * Throws `PersistenceError` when dataDir is unavailable or disk write fails.
 */
export async function writeExportFile(
  html: string,
  optionsOrNow?: Date | WriteExportOptions,
  dataDirOverride?: string | null,
): Promise<string> {
  const isDate = optionsOrNow instanceof Date;
  const opts: WriteExportOptions | undefined = isDate ? undefined : optionsOrNow;
  const now = isDate ? optionsOrNow : (opts?.now ?? new Date());
  const target = resolveTarget(dataDirOverride, opts);
  if (!target) {
    throw noDataDirError();
  }

  const { dir, fsImpl } = target;
  const exportDir = join(dir, EXPORTS_DIR);
  const stamp = formatLocalTimestampSlug(now);

  let filePath: string | null = null;
  try {
    filePath = await allocateUniqueExportPath({
      fsImpl,
      exportDir,
      prefix: "bookmarks",
      stamp,
      suffix: "",
      ext: ".html",
    });
    await writeFileAtomic(fsImpl, exportDir, filePath, html);
    return filePath;
  } catch (err) {
    if (err instanceof PersistenceError) throw err;
    throw new PersistenceError(classifyPersistenceError(err, exportDir));
  } finally {
    if (filePath) _reservedExportPaths.delete(filePath);
  }
}

/**
 * Writes a versioned JSON backup into a unique file
 * `${dataDir}/exports/backup-YYYY-MM-DD_HH-MM-SS-NNN-<kind>.json`.
 * Never overwrites prior same-day or same-second backups.
 * Throws `PersistenceError` when dataDir is unavailable or disk write fails.
 */
export async function writeBackupFile(
  json: string,
  optionsOrNow?: Date | WriteBackupOptions,
  dataDirOverride?: string | null,
): Promise<string> {
  const isDate = optionsOrNow instanceof Date;
  const opts: WriteBackupOptions | undefined = isDate ? undefined : optionsOrNow;
  const now = isDate ? optionsOrNow : (opts?.now ?? new Date());
  const kindSlug = sanitizeBackupKindSlug(opts?.kind);
  const target = resolveTarget(dataDirOverride, opts);
  if (!target) {
    throw noDataDirError();
  }

  const { dir, fsImpl } = target;
  const exportDir = join(dir, EXPORTS_DIR);
  const stamp = formatLocalTimestampSlug(now);

  let filePath: string | null = null;
  try {
    filePath = await allocateUniqueExportPath({
      fsImpl,
      exportDir,
      prefix: "backup",
      stamp,
      suffix: kindSlug,
      ext: ".json",
    });
    await writeFileAtomic(fsImpl, exportDir, filePath, json);
    return filePath;
  } catch (err) {
    if (err instanceof PersistenceError) throw err;
    throw new PersistenceError(classifyPersistenceError(err, exportDir));
  } finally {
    if (filePath) _reservedExportPaths.delete(filePath);
  }
}

/**
 * Lists all valid JSON backup recovery points in `${dataDir}/exports/`,
 * sorted newest first (including both versioned backups and legacy `backup-YYYY-MM-DD.json` files).
 */
export async function listBackupRecords(
  options?: PersistenceOptions,
): Promise<BackupRecord[]> {
  const target = resolveTarget(undefined, options);
  if (!target) return [];

  const { dir, fsImpl } = target;
  const exportDir = join(dir, EXPORTS_DIR);

  let entries: string[];
  try {
    if (!(await fsImpl.exists(exportDir))) return [];
    entries = await fsImpl.readdir(exportDir);
  } catch {
    return [];
  }

  const records: BackupRecord[] = [];
  for (const name of entries) {
    if (name.startsWith(".") || !/^backup-.*\.json$/i.test(name)) continue;
    const fullPath = join(exportDir, name);
    try {
      const text = await fsImpl.readFile(fullPath, "utf8");
      const payload = parseBackupJson(text);
      let sizeBytes = new TextEncoder().encode(text).byteLength;
      let fallbackMtime = 0;
      try {
        const stats = await fsImpl.stat(fullPath);
        if (typeof stats.size === "number" && stats.size >= 0) {
          sizeBytes = stats.size;
        }
        if (typeof stats.mtimeMs === "number" && stats.mtimeMs > 0) {
          fallbackMtime = stats.mtimeMs;
        }
      } catch {
        // Optional stat metadata
      }

      const kind = payload.kind ?? inferBackupKindFromFileName(name);
      const createdAt = payload.exportedAt > 0 ? payload.exportedAt : fallbackMtime;

      records.push({
        id: name,
        path: fullPath,
        fileName: name,
        kind,
        createdAt,
        ...(payload.label ? { label: payload.label } : {}),
        sizeBytes,
        itemCount: Object.keys(payload.userData).length,
        sourceCount: payload.sources.length,
      });
    } catch {
      // Skip unreadable or non-backup JSON files in exports/
    }
  }

  records.sort(
    (a, b) => b.createdAt - a.createdAt || b.fileName.localeCompare(a.fileName),
  );
  return records;
}

/**
 * Reads and validates a JSON backup recovery point from disk.
 */
export async function readBackupRecord(
  filePath: string,
  options?: PersistenceOptions,
): Promise<BackupPayload> {
  const fsImpl =
    filePath.startsWith(`${STORAGE_FS_ROOT}/`) && !options?.fs && !_defaultConfig?.fs
      ? _storageFs
      : getFs(options);
  let text: string;
  try {
    text = await fsImpl.readFile(filePath, "utf8");
  } catch (err) {
    throw new PersistenceError(classifyPersistenceError(err, filePath));
  }
  return parseBackupJson(text);
}

/**
 * Checks whether a path currently exists using the active persistence filesystem.
 */
export async function persistencePathExists(
  filePath: string,
  options?: PersistenceOptions,
): Promise<boolean> {
  const fsImpl =
    filePath.startsWith(`${STORAGE_FS_ROOT}/`) && !options?.fs && !_defaultConfig?.fs
      ? _storageFs
      : getFs(options);
  try {
    return await fsImpl.exists(filePath);
  } catch {
    return false;
  }
}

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
  overrideFs?: PersistenceFs,
): Promise<AiProviderInstance[]> {
  const target = resolveTarget(dataDirOverride, { fs: overrideFs });
  if (!target) return createDefaultProviderInstances();

  const { dir, fsImpl } = target;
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
  const target = resolveTarget(dataDirOverride, options);
  if (!target) return false;

  const { dir, fsImpl } = target;
  const filePath = join(dir, AI_PROVIDERS_FILE);
  try {
    await writeFileAtomic(
      fsImpl,
      dir,
      filePath,
      JSON.stringify(serializeProviderInstancesForDisk(instances, options?.preserveLegacyKeys), null, 2),
    );
    return true;
  } catch {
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
  const target = resolveTarget(options?.dataDirOverride, options);
  const fsImpl: PersistenceFs = target?.fsImpl ?? fs;
  const writeProviders =
    options?.writeProviders ??
    ((insts, dirOverride, saveOpts) =>
      saveProviderInstances(insts, dirOverride, {
        ...saveOpts,
        fs: saveOpts?.fs ?? fsImpl,
      }));
  const availability = await credManager.checkAvailability(true);

  const dir = target?.dir;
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

function defaultAppSettings(): AppSettings {
  return {
    normalizeOptions: {
      ...DEFAULT_NORMALIZE_OPTIONS,
      trackingParams: [...DEFAULT_NORMALIZE_OPTIONS.trackingParams],
    },
  };
}

export function parseAppSettingsJson(text: string): AppSettings {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return defaultAppSettings();
    }
    const obj = parsed as Record<string, unknown>;
    return {
      normalizeOptions: sanitizeNormalizeOptions(obj.normalizeOptions ?? obj),
    };
  } catch {
    return defaultAppSettings();
  }
}

export function serializeAppSettings(settings: AppSettings): string {
  return JSON.stringify(
    { normalizeOptions: sanitizeNormalizeOptions(settings.normalizeOptions) },
    null,
    2,
  );
}

export async function loadAppSettings(
  dataDirOverride?: string | null,
): Promise<AppSettings> {
  const target = resolveTarget(dataDirOverride);
  if (!target) return defaultAppSettings();
  const filePath = join(target.dir, SETTINGS_FILE);
  try {
    const text = await target.fsImpl.readFile(filePath, "utf8");
    return parseAppSettingsJson(text);
  } catch {
    return defaultAppSettings();
  }
}

export async function saveAppSettings(
  settings: AppSettings,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const target = resolveTarget(dataDirOverride);
  if (!target) return false;
  try {
    const filePath = join(target.dir, SETTINGS_FILE);
    await writeFileAtomic(target.fsImpl, target.dir, filePath, serializeAppSettings(settings));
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

export function serializeDedupeRollbackHistory(
  history: readonly DedupeRollbackSnapshot[],
): string {
  return JSON.stringify(history.slice(0, MAX_DEDUPE_ROLLBACKS), null, 2);
}

export async function loadDedupeRollbackHistory(
  dataDirOverride?: string | null,
): Promise<DedupeRollbackSnapshot[]> {
  const target = resolveTarget(dataDirOverride);
  if (!target) return [];
  const filePath = join(target.dir, DEDUPE_ROLLBACK_FILE);
  try {
    const text = await target.fsImpl.readFile(filePath, "utf8");
    return parseDedupeRollbackHistoryJson(text);
  } catch {
    return [];
  }
}

export async function saveDedupeRollbackHistory(
  history: readonly DedupeRollbackSnapshot[],
  dataDirOverride?: string | null,
): Promise<boolean> {
  const target = resolveTarget(dataDirOverride);
  if (!target) return false;
  try {
    const filePath = join(target.dir, DEDUPE_ROLLBACK_FILE);
    await writeFileAtomic(
      target.fsImpl,
      target.dir,
      filePath,
      serializeDedupeRollbackHistory(history),
    );
    return true;
  } catch {
    return false;
  }
}

export async function loadSourcePrefs(
  dataDirOverride?: string | null,
  fsImpl: Pick<SourcePrefsFs, "readFile"> = fs,
): Promise<SourceVisibilityPrefs> {
  const dir = dataDirOverride ?? process.dataDir;
  let text: string | null = null;

  if (dir && dir.trim()) {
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

export async function saveSourcePrefs(
  prefs: SourceVisibilityPrefs,
  dataDirOverride?: string | null,
  fsImpl: SourcePrefsFs = fs,
): Promise<SourcePrefsPersistResult> {
  const clean: SourceVisibilityPrefs = {};
  for (const [key, value] of Object.entries(prefs)) {
    if (key && typeof value === "boolean") {
      clean[key] = value;
    }
  }
  const serialized = JSON.stringify(clean, null, 2);
  const dir = dataDirOverride ?? process.dataDir;

  if (!dir || !dir.trim()) {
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

export async function loadSourceAliases(
  dataDirOverride?: string | null,
): Promise<Record<string, string>> {
  const dir = dataDirOverride ?? process.dataDir;
  if (!dir || !dir.trim()) return {};
  const filePath = join(dir, SOURCE_ALIASES_FILE);
  try {
    const text = await fs.readFile(filePath, "utf8");
    return sanitizeSourceAliases(JSON.parse(text) as unknown);
  } catch {
    return {};
  }
}

export async function saveSourceAliases(
  aliases: Readonly<Record<string, string>>,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const dir = dataDirOverride ?? process.dataDir;
  if (!dir || !dir.trim()) return false;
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

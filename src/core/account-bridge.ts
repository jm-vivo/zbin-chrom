import { Storage } from "nsh";
import fs from "fs/promises";
import { dirname, join } from "path";
import process from "process";
import type { ChildProcess } from "process";
import { fnv1aHex, fnv1aUtf8Hex, sha256Hex } from "./hash";
import type { ExtensionConnectionState } from "./install-guide";
import { normalizeSourceError, type SourceLoadError } from "./source-sync";
import type {
  BrowserKind,
  LibraryCountSummary,
  RawBookmark,
  Source,
  SourceCountBreakdown,
  SourceIdentityKind,
  XPost,
} from "./types";
import { pruneSnapshots } from "./sync-diff";

export const BRIDGE_HOST = "127.0.0.1";
export const BRIDGE_PORT = 49271;
export const BRIDGE_URL = `http://${BRIDGE_HOST}:${BRIDGE_PORT}`;
export const BRIDGE_APP_ID = "zbin-chrom";

export type BridgeStatus = "stopped" | "starting" | "ready" | "unavailable";

export interface BridgeDiagnostics {
  status: BridgeStatus;
  port: number;
  endpoint: string;
  checkedAt: number | null;
  reason?: string;
}

export interface BridgeHealthProbeResult {
  ok: boolean;
  checkedAt: number;
  reason?: string;
  accountsCount?: number;
}

const LEGACY_BACKUP_DIRNAME = "legacy-backup";
const MIGRATIONS_DIRNAME = "migrations";
const MIGRATION_STATE_FILENAME = "state.json";

const VALID_BROWSERS = new Set<string>([
  "chrome",
  "edge",
  "brave",
  "arc",
  "vivaldi",
  "chromium",
]);

export interface ChromeExtBookmarkNode {
  id?: string;
  title?: string;
  url?: string;
  dateAdded?: number;
  dateLastUsed?: number;
  children?: ChromeExtBookmarkNode[];
}

export interface AccountInjectPayload {
  schemaVersion: 1 | 2;
  extensionVersion?: string;
  browser: BrowserKind;
  profileId?: string;
  profileName: string;
  accountEmail?: string;
  accountId?: string;
  migratedFrom?: string[];
  /** Timestamp (ms) when the browser extension sent this snapshot. */
  syncedAt: number;
  /** Timestamp (ms) when the desktop local bridge received & stored this batch. */
  receivedAt?: number;
  /** Explicitly reported by the extension; undefined means no auto-sync status evidence. */
  autoSync?: boolean;
  bookmarks: ChromeExtBookmarkNode[];
}

export interface DisconnectedSourceRecord {
  sourceId: string;
  browser?: BrowserKind;
  accountEmail?: string;
  accountId?: string;
  profileName?: string;
  disconnectedAt: number;
}

export interface BridgeConfig {
  locale: "zh-CN" | "en";
  desktopVersion: string;
  diskExtensionVersion: string;
  minExtensionVersion: string;
  schemaVersion: number;
}

export interface ExtensionRuntimeReport {
  version: string;
  browser?: string;
  reportedAt: number;
}

interface DisconnectedSourcesFile {
  schemaVersion: 1;
  sources: DisconnectedSourceRecord[];
}

const DISCONNECTED_FILE_NAME = "disconnected-sources.json";

export interface SourceIdentityInput {
  browser?: string;
  profileId?: string;
  accountId?: string;
  accountEmail?: string;
  profileName?: string;
}

export interface ResolvedSourceIdentity {
  kind: SourceIdentityKind;
  key: string;
  sourceId: string;
  browser: BrowserKind;
  profileId?: string;
  accountId?: string;
  accountEmail?: string;
}

export type LegacyMatchReason =
  | "multiple_account_id"
  | "multiple_account_email"
  | "account_id_conflict"
  | "existing_profile_account_match"
  | "legacy_label_ambiguous";

export interface LegacyMigrationCandidate {
  sourceId: string;
  storageKey: string;
  browser: BrowserKind;
  profileName: string;
  accountEmail?: string;
  accountId?: string;
  bookmarkCount: number;
  syncedAt: number;
  backupPath: string;
}

export interface LegacyMigrationReview {
  id: string;
  browser: BrowserKind;
  targetSourceId: string;
  targetStorageKey: string;
  targetProfileId: string;
  targetProfileName: string;
  targetAccountEmail?: string;
  targetAccountId?: string;
  targetBookmarkCount: number;
  reason: LegacyMatchReason;
  candidates: LegacyMigrationCandidate[];
  createdAt: number;
  updatedAt: number;
}

export interface LegacyMigrationState {
  schemaVersion: 1;
  pending: LegacyMigrationReview[];
  dismissedPairs: string[];
}

export interface InjectMigrationOutcome {
  status: "none" | "migrated" | "needs_review";
  migratedFrom?: string[];
  backupPaths?: string[];
  review?: LegacyMigrationReview;
}

export interface SaveInjectedResult {
  filePath: string;
  sourceId: string;
  storageKey: string;
  identityKind: SourceIdentityKind;
  migration: InjectMigrationOutcome;
}

const ROOT_FOLDER_ALIASES: Record<string, string> = {
  "bookmarks bar": "书签栏",
  "favorites bar": "书签栏",
  "bookmarks toolbar": "书签栏",
  "书签栏": "书签栏",
  "收藏夹栏": "书签栏",
  "other bookmarks": "其他书签",
  "other favorites": "其他书签",
  "其他书签": "其他书签",
  "其他收藏夹": "其他书签",
  "mobile bookmarks": "移动设备书签",
  "移动设备书签": "移动设备书签",
};

function normalizeBrowser(raw: unknown): BrowserKind {
  const lower = typeof raw === "string" ? raw.trim().toLowerCase() : "chrome";
  return VALID_BROWSERS.has(lower) ? (lower as BrowserKind) : "chrome";
}

function normalizeRootLabel(title: string): string {
  const lower = title.trim().toLowerCase();
  return ROOT_FOLDER_ALIASES[lower] ?? title.trim();
}

/**
 * Normalizes a persistent per-profile identifier generated by the browser extension.
 * Shared rule across extension JS, desktop TypeScript, and the local Python bridge.
 */
export function normalizeProfileId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 128);
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Formats a compact, human-distinguishable 8-character tag from a persistent profileId.
 */
export function formatShortProfileId(profileId?: string): string {
  const normalized = normalizeProfileId(profileId);
  if (!normalized) return "";
  const stripped = normalized
    .replace(/^(?:prof|profile)[_-]+/, "")
    .replace(/[^a-z0-9]/g, "");
  const base = stripped || normalized.replace(/[^a-z0-9]/g, "");
  return base.slice(0, 8);
}

/**
 * Counts URL leaf bookmarks in an extension bookmark tree.
 */
export function countExtensionTreeUrls(
  nodes: readonly ChromeExtBookmarkNode[],
): number {
  let count = 0;
  const stack: ChromeExtBookmarkNode[] = [...nodes];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (typeof node.url === "string" && node.url.trim().length > 0) {
      count += 1;
    }
    if (Array.isArray(node.children)) {
      stack.push(...node.children);
    }
  }
  return count;
}

function walkExtNode(
  node: ChromeExtBookmarkNode,
  sourceId: string,
  folderPath: string[],
  out: RawBookmark[],
): void {
  if (!node || typeof node !== "object") return;

  if (typeof node.url === "string" && node.url.trim().length > 0) {
    const url = node.url.trim();
    const title =
      typeof node.title === "string" && node.title.trim().length > 0
        ? node.title.trim()
        : url;
    const dateAdded =
      typeof node.dateAdded === "number" && Number.isFinite(node.dateAdded)
        ? Math.floor(node.dateAdded)
        : 0;
    const dateLastUsed =
      typeof node.dateLastUsed === "number" &&
      Number.isFinite(node.dateLastUsed) &&
      node.dateLastUsed > 0
        ? Math.floor(node.dateLastUsed)
        : undefined;
    const guid = node.id
      ? `ext:${sourceId}:${node.id}`
      : `ext:${sourceId}:${fnv1aHex(`${url}|${out.length}`)}`;

    out.push({
      sourceId,
      guid,
      title,
      url,
      folderPath: [...folderPath],
      dateAdded,
      dateLastUsed,
    });
    return;
  }

  if (Array.isArray(node.children)) {
    const rawTitle = typeof node.title === "string" ? node.title.trim() : "";
    // Chrome's top-most synthetic root has id "0" and empty title
    const isSyntheticRoot = node.id === "0" || rawTitle.length === 0;
    const nextPath = isSyntheticRoot
      ? folderPath
      : folderPath.length === 0
        ? [normalizeRootLabel(rawTitle)]
        : [...folderPath, rawTitle];

    for (const child of node.children) {
      walkExtNode(child, sourceId, nextPath, out);
    }
  }
}

/**
 * Flattens a Chrome MV3 `chrome.bookmarks.getTree()` array into flat RawBookmark records.
 */
export function flattenExtensionTree(
  nodes: readonly ChromeExtBookmarkNode[],
  sourceId: string,
): RawBookmark[] {
  const out: RawBookmark[] = [];
  for (const node of nodes) {
    walkExtNode(node, sourceId, [], out);
  }
  return out;
}

/**
 * Canonical source identity resolver shared by desktop TypeScript and the Python sync bridge.
 * Priority:
 *  1. Persistent per-profile `profileId` -> `${browser}_p_${profileId}`
 *  2. Google `accountId` (legacy payload without profileId) -> `${browser}_aid_${fnv1aUtf8("account_id:" + accountId)}`
 *  3. Google `accountEmail` (legacy payload without profileId/accountId) -> `${browser}_${fnv1aUtf8(emailLower)}`
 *  4. Display `profileName` (legacy label-only fallback) -> `${browser}_legacy_${fnv1aUtf8("label:" + label)}`
 */
export function resolveSourceIdentity(
  input: SourceIdentityInput,
): ResolvedSourceIdentity {
  const browser = normalizeBrowser(input.browser);
  const profileId = normalizeProfileId(input.profileId);
  const accountId =
    typeof input.accountId === "string" && input.accountId.trim()
      ? input.accountId.trim()
      : undefined;
  const accountEmail =
    typeof input.accountEmail === "string" && input.accountEmail.trim()
      ? input.accountEmail.trim().toLowerCase()
      : undefined;
  const profileName =
    typeof input.profileName === "string" && input.profileName.trim()
      ? input.profileName.trim()
      : "";

  let kind: SourceIdentityKind;
  let key: string;
  if (profileId) {
    kind = "profile";
    key = `${browser}_p_${profileId}`;
  } else if (accountId) {
    kind = "account_id";
    key = `${browser}_aid_${fnv1aUtf8Hex(`account_id:${accountId}`)}`;
  } else if (accountEmail) {
    kind = "account_email";
    key = `${browser}_${fnv1aUtf8Hex(accountEmail)}`;
  } else {
    kind = "legacy_label";
    key = `${browser}_legacy_${fnv1aUtf8Hex(`label:${profileName || "default"}`)}`;
  }

  return {
    kind,
    key,
    sourceId: `ext:${key}`,
    browser,
    profileId,
    accountId,
    accountEmail,
  };
}

export function sanitizeAccountKey(
  browser: BrowserKind,
  accountEmail?: string,
  accountId?: string,
  profileName?: string,
  profileId?: string,
): string {
  return resolveSourceIdentity({
    browser,
    profileId,
    accountId,
    accountEmail,
    profileName,
  }).key;
}

function sanitizeStringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = Array.from(
    new Set(
      raw
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  );
  return out.length > 0 ? out : undefined;
}

/**
 * Parses and validates an AccountInjectPayload JSON string from the companion extension.
 * Accepts both v1 legacy payloads (no profileId) and v2 persistent-profile payloads.
 */
export function parseInjectedPayload(
  text: string,
  fallbackSyncedAt?: number,
): AccountInjectPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(
      `Invalid injected payload JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Injected payload must be a JSON object");
  }

  const obj = raw as Record<string, unknown>;
  const browser = normalizeBrowser(obj.browser);
  const profileId = normalizeProfileId(obj.profileId);
  if (obj.schemaVersion === 2 && !profileId) {
    throw new Error("Missing profileId for v2 snapshot");
  }

  const accountEmail =
    typeof obj.accountEmail === "string" && obj.accountEmail.trim()
      ? obj.accountEmail.trim()
      : undefined;
  const accountId =
    typeof obj.accountId === "string" && obj.accountId.trim()
      ? obj.accountId.trim()
      : undefined;
  const profileName =
    typeof obj.profileName === "string" && obj.profileName.trim()
      ? obj.profileName.trim()
      : accountEmail
        ? (accountEmail.split("@")[0] ?? accountEmail)
        : "浏览器账号";
  const syncedAt =
    typeof obj.syncedAt === "number" &&
    Number.isFinite(obj.syncedAt) &&
    obj.syncedAt > 0
      ? obj.syncedAt
      : fallbackSyncedAt ?? Date.now();
  const receivedAt =
    typeof obj.receivedAt === "number" &&
    Number.isFinite(obj.receivedAt) &&
    obj.receivedAt > 0
      ? obj.receivedAt
      : syncedAt;
  const bookmarks = Array.isArray(obj.bookmarks)
    ? (obj.bookmarks as ChromeExtBookmarkNode[])
    : [];
  const migratedFrom = sanitizeStringList(obj.migratedFrom);
  const autoSync = typeof obj.autoSync === "boolean" ? obj.autoSync : undefined;
  const extensionVersion =
    typeof obj.extensionVersion === "string" && obj.extensionVersion.trim()
      ? obj.extensionVersion.trim()
      : undefined;
  const schemaVersion: 1 | 2 =
    obj.schemaVersion === 2 || profileId ? 2 : 1;

  return {
    schemaVersion,
    extensionVersion,
    browser,
    profileId,
    profileName,
    accountEmail,
    accountId,
    migratedFrom,
    syncedAt,
    receivedAt,
    ...(autoSync !== undefined ? { autoSync } : {}),
    bookmarks,
  };
}

/**
 * Converts a validated AccountInjectPayload into a unified Source + RawBookmark list.
 * When loading a legacy on-disk snapshot (no profileId), pass its `storageKey` so
 * distinct legacy files never collide and `removeInjectedAccount` maps to the exact filename.
 */
export function buildInjectedSource(
  payload: AccountInjectPayload,
  options?: { storageKey?: string },
): {
  source: Source;
  bookmarks: RawBookmark[];
} {
  const identity = resolveSourceIdentity({
    browser: payload.browser,
    profileId: payload.profileId,
    accountId: payload.accountId,
    accountEmail: payload.accountEmail,
    profileName: payload.profileName,
  });
  const key =
    !identity.profileId && options?.storageKey
      ? options.storageKey
      : identity.key;
  const sourceId = `ext:${key}`;
  const bookmarks = flattenExtensionTree(payload.bookmarks, sourceId);
  const receivedAt = payload.receivedAt ?? payload.syncedAt;

  const trimmedProfile = payload.profileName.trim();
  const profileEqualsEmail =
    Boolean(payload.accountEmail) &&
    trimmedProfile.toLowerCase() === payload.accountEmail!.toLowerCase();
  const profileDir =
    identity.profileId ??
    payload.accountId?.trim() ??
    (!profileEqualsEmail && trimmedProfile ? trimmedProfile : "extension");

  const source: Source = {
    id: sourceId,
    browser: payload.browser,
    profileDir,
    profileId: identity.profileId,
    accountId: payload.accountId,
    identityKind: identity.kind,
    migratedFrom: payload.migratedFrom
      ? [...payload.migratedFrom]
      : undefined,
    name: payload.profileName,
    account: payload.accountEmail,
    origin: "extension",
    bookmarksPath: `sync://${payload.browser}/${key}`,
    enabled: true,
    syncedAt: payload.syncedAt,
    receivedAt,
    lastSyncedAt: receivedAt,
    mtimeMs: receivedAt,
    lastRawCount: bookmarks.length,
    ...(payload.extensionVersion
      ? { extensionVersion: payload.extensionVersion }
      : {}),
    ...(typeof payload.autoSync === "boolean"
      ? { autoSync: payload.autoSync }
      : {}),
  };

  return { source, bookmarks };
}

const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;

/** X snapshots are per signed-in handle, independent of the browser's own account. */
export function buildXSource(text: string): { source: Source; bookmarks: RawBookmark[] } {
  const snapshot = JSON.parse(text) as {
    schemaVersion: number;
    browser: BrowserKind;
    handle: string;
    syncedAt: number;
    bookmarks: XPost[];
  };
  if (snapshot?.schemaVersion !== 1 || !VALID_BROWSERS.has(snapshot.browser)
    || typeof snapshot.handle !== "string" || !X_HANDLE.test(snapshot.handle)
    || !Number.isSafeInteger(snapshot.syncedAt) || snapshot.syncedAt < 0
    || !Array.isArray(snapshot.bookmarks)) {
    throw new Error("Invalid X bookmark snapshot");
  }
  const account = `@${snapshot.handle}`;
  const id = `ext:x_${snapshot.handle.toLowerCase()}`;
  const source: Source = {
    id,
    browser: snapshot.browser,
    profileDir: account,
    name: `X · ${account}`,
    account,
    origin: "x",
    bookmarksPath: "https://x.com/i/bookmarks",
    enabled: true,
    lastSyncedAt: snapshot.syncedAt,
    mtimeMs: snapshot.syncedAt,
  };
  const bookmarks = snapshot.bookmarks.map((post): RawBookmark => {
    if (typeof post?.id !== "string" || !/^[1-9][0-9]{0,19}$/.test(post.id)
      || typeof post.author !== "string" || !X_HANDLE.test(post.author)
      || typeof post.text !== "string" || (post.text.length > 30000 && Array.from(post.text).length > 30000)
      || !Number.isSafeInteger(post.publishedAt) || post.publishedAt < 0 || post.publishedAt > 8640000000000000) {
      throw new Error("Invalid X post");
    }
    const summary = post.text.trim().replace(/\s+/g, " ");
    const prefix = summary.length > 80 ? Array.from(summary).slice(0, 80).join("") : summary;
    return {
      sourceId: id,
      guid: `${id}:${post.id}`,
      title: `@${post.author} · ${prefix || post.id}${prefix.length < summary.length ? "…" : ""}`,
      url: `https://x.com/${post.author}/status/${post.id}`,
      folderPath: ["X", account],
      dateAdded: post.publishedAt,
      xPost: post,
    };
  });
  return { source, bookmarks };
}

function resolveInjectedDir(dataDirOverride?: string | null): string | null {
  const base = dataDirOverride ?? process.dataDir;
  if (!base || !base.trim()) return null;
  return join(base, "injected");
}

function resolveExtensionConnectionPath(
  dataDirOverride?: string | null,
): string | null {
  const base = dataDirOverride ?? process.dataDir;
  if (!base || !base.trim()) return null;
  return join(base, "extension-connection.json");
}

function resolveDisconnectedFile(dataDirOverride?: string | null): string | null {
  const base = dataDirOverride ?? process.dataDir;
  if (!base || !base.trim()) return null;
  return join(base, DISCONNECTED_FILE_NAME);
}

export function isPayloadDisconnected(
  sourceId: string,
  browser: BrowserKind | string | undefined,
  accountEmail: string | undefined,
  accountId: string | undefined,
  disconnected: readonly DisconnectedSourceRecord[],
): boolean {
  const normBrowser = (browser ?? "").trim().toLowerCase();
  const normEmail = (accountEmail ?? "").trim().toLowerCase();
  const normAccId = (accountId ?? "").trim();

  for (const entry of disconnected) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.sourceId === sourceId) return true;
    const entryBrowser = (entry.browser ?? "").trim().toLowerCase();
    if (!normBrowser || !entryBrowser || entryBrowser !== normBrowser) continue;
    const entryEmail = (entry.accountEmail ?? "").trim().toLowerCase();
    if (normEmail && entryEmail && entryEmail === normEmail) return true;
    const entryAccId = (entry.accountId ?? "").trim();
    if (normAccId && entryAccId && entryAccId === normAccId) return true;
  }
  return false;
}

export async function loadDisconnectedSources(
  dataDirOverride?: string | null,
): Promise<DisconnectedSourceRecord[]> {
  const filePath = resolveDisconnectedFile(dataDirOverride);
  if (!filePath) return [];
  try {
    if (!(await fs.exists(filePath))) return [];
    const text = await fs.readFile(filePath, "utf8");
    const raw = JSON.parse(text) as unknown;
    const list =
      raw &&
      typeof raw === "object" &&
      !Array.isArray(raw) &&
      Array.isArray((raw as DisconnectedSourcesFile).sources)
        ? (raw as DisconnectedSourcesFile).sources
        : Array.isArray(raw)
          ? raw
          : [];
    return list.filter(
      (item): item is DisconnectedSourceRecord =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as DisconnectedSourceRecord).sourceId === "string" &&
        (item as DisconnectedSourceRecord).sourceId.length > 0,
    );
  } catch {
    return [];
  }
}

export async function saveDisconnectedSources(
  records: readonly DisconnectedSourceRecord[],
  dataDirOverride?: string | null,
): Promise<boolean> {
  const filePath = resolveDisconnectedFile(dataDirOverride);
  if (!filePath) return false;
  try {
    const parent = dirname(filePath);
    if (parent) {
      await fs.mkdir(parent, { recursive: true });
    }
    const payload: DisconnectedSourcesFile = {
      schemaVersion: 1,
      sources: [...records],
    };
    await fs.writeFile(filePath, JSON.stringify(payload, null, 2));
    return true;
  } catch {
    return false;
  }
}

export async function addDisconnectedSource(
  record: DisconnectedSourceRecord,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const current = await loadDisconnectedSources(dataDirOverride);
  const next = [
    ...current.filter((r) => r.sourceId !== record.sourceId),
    record,
  ];
  return await saveDisconnectedSources(next, dataDirOverride);
}

export async function removeDisconnectedSource(
  sourceId: string,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const current = await loadDisconnectedSources(dataDirOverride);
  const next = current.filter((r) => r.sourceId !== sourceId);
  return await saveDisconnectedSources(next, dataDirOverride);
}

function resolveBridgeSummaryPath(dataDirOverride?: string | null): string | null {
  const base = dataDirOverride ?? process.dataDir;
  if (!base || !base.trim()) return null;
  return join(base, "source-counts.json");
}

function resolveBridgeConfigPath(dataDirOverride?: string | null): string | null {
  const base = dataDirOverride ?? process.dataDir;
  if (!base || !base.trim()) return null;
  return join(base, "bridge-config.json");
}

function resolveExtensionRuntimePath(dataDirOverride?: string | null): string | null {
  const base = dataDirOverride ?? process.dataDir;
  if (!base || !base.trim()) return null;
  return join(base, "extension-runtime.json");
}

export async function writeBridgeConfig(
  config: BridgeConfig,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const filePath = resolveBridgeConfigPath(dataDirOverride);
  if (!filePath) return false;
  try {
    await fs.mkdir(dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(config));
    return true;
  } catch {
    return false;
  }
}

export async function loadExtensionRuntimeReport(
  dataDirOverride?: string | null,
): Promise<ExtensionRuntimeReport | null> {
  const filePath = resolveExtensionRuntimePath(dataDirOverride);
  if (!filePath) return null;
  try {
    if (!(await fs.exists(filePath))) return null;
    const raw = JSON.parse(await fs.readFile(filePath, "utf8")) as Partial<ExtensionRuntimeReport>;
    if (typeof raw?.version === "string" && raw.version.trim()) {
      return {
        version: raw.version.trim(),
        browser: typeof raw.browser === "string" ? raw.browser : undefined,
        reportedAt: typeof raw.reportedAt === "number" ? raw.reportedAt : 0,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export interface BridgeCountSummaryPayload {
  schemaVersion: 1;
  updatedAt: number;
  bySource: Record<string, SourceCountBreakdown>;
  totalRawCount: number;
  enabledRawCount: number;
  sourceVisibleSum: number;
  libraryVisibleCount: number;
  crossSourceDedupReducedCount: number;
  sharedVisibleItemCount: number;
  disabledSourceCount: number;
}

export async function saveBridgeCountSummary(
  summary: LibraryCountSummary,
  dataDirOverride?: string | null,
): Promise<boolean> {
  const filePath = resolveBridgeSummaryPath(dataDirOverride);
  if (!filePath) return false;
  try {
    const dir = dataDirOverride ?? process.dataDir;
    if (dir && dir.trim()) {
      await fs.mkdir(dir, { recursive: true });
    }
    const payload: BridgeCountSummaryPayload = {
      schemaVersion: 1,
      updatedAt: Date.now(),
      bySource: summary.bySource,
      totalRawCount: summary.totalRawCount,
      enabledRawCount: summary.enabledRawCount,
      sourceVisibleSum: summary.sourceVisibleSum,
      libraryVisibleCount: summary.libraryVisibleCount,
      crossSourceDedupReducedCount: summary.crossSourceDedupReducedCount,
      sharedVisibleItemCount: summary.sharedVisibleItemCount,
      disabledSourceCount: summary.disabledSourceCount,
    };
    await fs.writeFile(filePath, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads the last recorded companion extension connection state (kept outside `injected/`
 * so it never pollutes the synced account list).
 */
export async function readExtensionConnection(
  dataDirOverride?: string | null,
): Promise<ExtensionConnectionState | null> {
  const filePath = resolveExtensionConnectionPath(dataDirOverride);
  if (!filePath) return null;
  try {
    if (!(await fs.exists(filePath))) return null;
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<ExtensionConnectionState>;
    if (!parsed || typeof parsed.connectedAt !== "number") return null;
    const browserRaw =
      typeof parsed.browser === "string" ? parsed.browser.toLowerCase() : "";
    const browser = VALID_BROWSERS.has(browserRaw)
      ? (browserRaw as BrowserKind)
      : undefined;
    return {
      connectedAt: parsed.connectedAt,
      browser,
      lastInjectedAt:
        typeof parsed.lastInjectedAt === "number"
          ? parsed.lastInjectedAt
          : undefined,
      lastInjectedBookmarkCount:
        typeof parsed.lastInjectedBookmarkCount === "number"
          ? parsed.lastInjectedBookmarkCount
          : undefined,
      lastInjectedSourceId:
        typeof parsed.lastInjectedSourceId === "string"
          ? parsed.lastInjectedSourceId
          : undefined,
    };
  } catch {
    return null;
  }
}

function importedStorageKey(sourceId: string): string {
  return sha256Hex(sourceId).slice(0, 24);
}

function resolveLegacyBackupDir(injectedDir: string): string {
  return join(injectedDir, LEGACY_BACKUP_DIRNAME);
}

function resolveMigrationStatePath(injectedDir: string): string {
  return join(injectedDir, MIGRATIONS_DIRNAME, MIGRATION_STATE_FILENAME);
}

function dismissPairKey(targetStorageKey: string, legacyStorageKey: string): string {
  return `${targetStorageKey}::${legacyStorageKey}`;
}

export interface BridgeFsLike {
  exists(path: string): Promise<boolean>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  stat(path: string): Promise<{ mtimeMs: number; size: number; isFile?: () => boolean }>;
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  unlink(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

export interface BridgeStorageOptions {
  dataDir?: string | null;
  fs?: BridgeFsLike;
}

function resolveBridgeOpts(
  arg?: string | null | BridgeStorageOptions,
): { dataDir?: string | null; fsImpl: BridgeFsLike } {
  if (arg && typeof arg === "object") {
    return { dataDir: arg.dataDir, fsImpl: arg.fs ?? fs };
  }
  return { dataDir: arg, fsImpl: fs };
}

async function atomicWriteFile(
  filePath: string,
  content: string,
  fsImpl: BridgeFsLike = fs,
): Promise<void> {
  const tmpPath = `${filePath}.tmp_${Date.now()}_${Math.floor(Math.random() * 1e9)}`;
  try {
    await fsImpl.writeFile(tmpPath, content);
    await fsImpl.rename(tmpPath, filePath);
  } catch (err) {
    try {
      if (await fsImpl.exists(tmpPath)) {
        await fsImpl.unlink(tmpPath);
      }
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}

async function ensureLegacyBackupCopy(
  injectedDir: string,
  legacyStorageKey: string,
  rawText: string,
  fsImpl: BridgeFsLike = fs,
): Promise<string> {
  const backupDir = resolveLegacyBackupDir(injectedDir);
  await fsImpl.mkdir(backupDir, { recursive: true });
  const contentHash = fnv1aUtf8Hex(rawText);
  const backupPath = join(backupDir, `${legacyStorageKey}_${contentHash}.json`);
  if (!(await fsImpl.exists(backupPath))) {
    await atomicWriteFile(backupPath, rawText, fsImpl);
  }
  if (await fsImpl.readFile(backupPath, "utf8") !== rawText) {
    throw new Error("Legacy snapshot backup verification failed");
  }
  return backupPath;
}

async function loadMigrationState(
  injectedDir: string,
  fsImpl: BridgeFsLike = fs,
): Promise<LegacyMigrationState> {
  const statePath = resolveMigrationStatePath(injectedDir);
  try {
    if (!(await fsImpl.exists(statePath))) {
      return { schemaVersion: 1, pending: [], dismissedPairs: [] };
    }
    const text = await fsImpl.readFile(statePath, "utf8");
    const parsed = JSON.parse(text) as Partial<LegacyMigrationState>;
    const pending = Array.isArray(parsed?.pending)
      ? (parsed.pending.filter(
          (item): item is LegacyMigrationReview =>
            Boolean(item) &&
            typeof item === "object" &&
            typeof item.id === "string" &&
            typeof item.targetStorageKey === "string" &&
            Array.isArray(item.candidates),
        ))
      : [];
    const dismissedPairs = Array.isArray(parsed?.dismissedPairs)
      ? Array.from(
          new Set(
            parsed.dismissedPairs.filter(
              (entry): entry is string => typeof entry === "string" && entry.includes("::"),
            ),
          ),
        )
      : [];
    return { schemaVersion: 1, pending, dismissedPairs };
  } catch {
    return { schemaVersion: 1, pending: [], dismissedPairs: [] };
  }
}

async function saveMigrationState(
  injectedDir: string,
  state: LegacyMigrationState,
  fsImpl: BridgeFsLike = fs,
): Promise<void> {
  const statePath = resolveMigrationStatePath(injectedDir);
  await fsImpl.mkdir(join(injectedDir, MIGRATIONS_DIRNAME), { recursive: true });
  await atomicWriteFile(statePath, JSON.stringify(state, null, 2), fsImpl);
}

type SyncSnapshot = Pick<AccountInjectPayload,
  "browser" | "profileId" | "accountId" | "accountEmail" | "syncedAt" | "bookmarks">;

// Only v1 files can be aliases. Two profiles remain independent even when
// Chrome sync gives both of them the same Google account and bookmark tree.
function sameGoogleAccount(a: SyncSnapshot, b: SyncSnapshot): boolean {
  if (a.browser !== b.browser) return false;
  const emailA = a.accountEmail?.trim().toLowerCase();
  const emailB = b.accountEmail?.trim().toLowerCase();
  if (emailA && emailB && emailA !== emailB) return false;
  if (a.accountId && b.accountId) return a.accountId === b.accountId;
  return !!emailA && emailA === emailB;
}

// Chrome updates dateLastUsed on visits and folder timestamps on insertion.
// Require every old node, in its original folder and order, but allow additions.
function coversTree(current: ChromeExtBookmarkNode[], legacy: ChromeExtBookmarkNode[]): boolean {
  if (!Array.isArray(current) || !Array.isArray(legacy) || legacy.length > current.length) return false;
  let matched = 0;
  for (const node of current) {
    if (matched === legacy.length) break;
    const old = legacy[matched]!;
    if (!node || !old || typeof node !== "object" || typeof old !== "object") return false;
    if (node.id === old.id && node.title === old.title && node.url === old.url &&
        node.dateAdded === old.dateAdded && coversTree(node.children ?? [], old.children ?? [])) {
      matched++;
    }
  }
  return matched === legacy.length;
}

function coversSnapshot(current: SyncSnapshot, legacy: SyncSnapshot): boolean {
  return sameGoogleAccount(current, legacy) && coversTree(current.bookmarks, legacy.bookmarks);
}

/** Read-only reconciliation for installations that already have duplicate files. */
function legacyAliases(
  snapshots: Map<string, SyncSnapshot>,
  dismissedPairs: readonly string[],
): Map<string, string> {
  const separate = new Set(dismissedPairs.map(pair => pair.split("::")[1]));
  const ordered = [...snapshots].filter(([key]) => !separate.has(key)).sort(
    ([, a], [, b]) => Number(!!b.profileId) - Number(!!a.profileId) || b.syncedAt - a.syncedAt,
  );
  const keepers = new Map<string, SyncSnapshot>();
  const aliases = new Map<string, string>();
  for (const [key, snapshot] of ordered) {
    // An email-only file must never bridge two conflicting Google IDs.
    if (!snapshot.accountId) {
      if (!snapshot.accountEmail) continue;
      const ids = ordered.filter(([, s]) => s.accountId && sameGoogleAccount(snapshot, s))
        .map(([, s]) => s.accountId);
      if (new Set(ids).size > 1) continue;
    }
    if (!snapshot.profileId) {
      for (const [other, item] of keepers) {
        if (coversSnapshot(item, snapshot)) {
          aliases.set(key, other);
          break;
        }
      }
    }
    if (!aliases.has(key)) keepers.set(key, snapshot);
  }
  return aliases;
}

interface LegacySnapshotOnDisk extends SyncSnapshot {
  storageKey: string;
  sourceId: string;
  filePath: string;
  rawText: string;
  profileName: string;
  bookmarkCount: number;
}

async function scanLegacySnapshots(
  injectedDir: string,
  targetBrowser: BrowserKind,
  excludeKey: string,
  fsImpl: BridgeFsLike = fs,
): Promise<LegacySnapshotOnDisk[]> {
  let entries: string[];
  try {
    entries = (await fsImpl.readdir(injectedDir))
      .filter((f) => f.endsWith(".json") && !f.startsWith(".tmp_"))
      .sort();
  } catch {
    return [];
  }

  const out: LegacySnapshotOnDisk[] = [];
  for (const file of entries) {
    const storageKey = file.slice(0, -".json".length);
    if (!storageKey || storageKey === excludeKey || storageKey.startsWith("x_")) continue;
    const filePath = join(injectedDir, file);
    try {
      const stats = await fsImpl.stat(filePath);
      if (typeof stats.isFile === "function" && !stats.isFile()) continue;
      const rawText = await fsImpl.readFile(filePath, "utf8");
      const parsed = parseInjectedPayload(rawText);
      if (parsed.profileId) continue;
      if (parsed.browser !== targetBrowser) continue;
      out.push({
        storageKey,
        sourceId: `ext:${storageKey}`,
        filePath,
        rawText,
        browser: parsed.browser,
        profileName: parsed.profileName,
        accountEmail: parsed.accountEmail,
        accountId: parsed.accountId,
        bookmarks: parsed.bookmarks,
        bookmarkCount: countExtensionTreeUrls(parsed.bookmarks),
        syncedAt: parsed.syncedAt,
      });
    } catch {
      // Skip malformed files
    }
  }

  out.sort((a, b) => {
    if (b.syncedAt !== a.syncedAt) return b.syncedAt - a.syncedAt;
    return a.storageKey.localeCompare(b.storageKey);
  });
  return out;
}

interface ClassifiedLegacyMatch {
  action: "none" | "auto_migrate" | "needs_review";
  reason?: LegacyMatchReason;
  candidates: LegacySnapshotOnDisk[];
}

function classifyLegacyMatches(
  incoming: {
    profileName: string;
    accountEmail?: string;
    accountId?: string;
  },
  legacyList: readonly LegacySnapshotOnDisk[],
  targetExistedBefore: boolean,
): ClassifiedLegacyMatch {
  if (legacyList.length === 0) {
    return { action: "none", candidates: [] };
  }

  const incomingAccId = incoming.accountId?.trim() || "";
  const incomingEmailLower = incoming.accountEmail?.trim().toLowerCase() || "";
  const incomingLabelLower = incoming.profileName.trim().toLowerCase();

  // 1. Account ID matching (plus union with any additional same-email legacy files)
  if (incomingAccId) {
    const byAccId = legacyList.filter(
      (item) => item.accountId && item.accountId.trim() === incomingAccId,
    );
    if (byAccId.length > 0) {
      const sameEmailExtras = incomingEmailLower
        ? legacyList.filter(
            (item) =>
              item.accountEmail &&
              item.accountEmail.trim().toLowerCase() === incomingEmailLower &&
              !byAccId.some((x) => x.storageKey === item.storageKey),
          )
        : [];
      const combined = [...byAccId, ...sameEmailExtras];
      if (combined.length > 1) {
        return {
          action: "needs_review",
          reason:
            byAccId.length > 1
              ? "multiple_account_id"
              : "multiple_account_email",
          candidates: combined,
        };
      }
      if (targetExistedBefore) {
        return {
          action: "needs_review",
          reason: "existing_profile_account_match",
          candidates: combined,
        };
      }
      return { action: "auto_migrate", candidates: combined };
    }
  }

  // 2. Account Email matching
  if (incomingEmailLower) {
    const byEmail = legacyList.filter(
      (item) =>
        item.accountEmail &&
        item.accountEmail.trim().toLowerCase() === incomingEmailLower,
    );
    if (byEmail.length > 0) {
      const hasConflict = byEmail.some(
        (item) =>
          incomingAccId &&
          item.accountId &&
          item.accountId.trim() !== incomingAccId,
      );
      if (hasConflict) {
        return {
          action: "needs_review",
          reason: "account_id_conflict",
          candidates: byEmail,
        };
      }
      if (byEmail.length > 1) {
        return {
          action: "needs_review",
          reason: "multiple_account_email",
          candidates: byEmail,
        };
      }
      if (targetExistedBefore) {
        return {
          action: "needs_review",
          reason: "existing_profile_account_match",
          candidates: byEmail,
        };
      }
      return { action: "auto_migrate", candidates: byEmail };
    }
  }

  // 3. Legacy label-only snapshots (no accountId and no accountEmail) -> NEVER auto-merge
  const labelOnly = legacyList.filter(
    (item) => !item.accountId && !item.accountEmail,
  );
  if (labelOnly.length > 0) {
    if (!incomingAccId && !incomingEmailLower) {
      const sorted = [...labelOnly].sort((a, b) => {
        const aExact = a.profileName.trim().toLowerCase() === incomingLabelLower ? 0 : 1;
        const bExact = b.profileName.trim().toLowerCase() === incomingLabelLower ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        if (b.syncedAt !== a.syncedAt) return b.syncedAt - a.syncedAt;
        return a.storageKey.localeCompare(b.storageKey);
      });
      return {
        action: "needs_review",
        reason: "legacy_label_ambiguous",
        candidates: sorted,
      };
    }

    const sameName = labelOnly.filter(
      (item) => item.profileName.trim().toLowerCase() === incomingLabelLower,
    );
    if (sameName.length > 0) {
      return {
        action: "needs_review",
        reason: "legacy_label_ambiguous",
        candidates: sameName,
      };
    }
  }

  return { action: "none", candidates: [] };
}

function pruneMigrationReviews(
  state: LegacyMigrationState,
  existingKeys: ReadonlySet<string>,
): LegacyMigrationReview[] {
  const dismissed = new Set(state.dismissedPairs);
  const out: LegacyMigrationReview[] = [];
  for (const review of state.pending) {
    if (!existingKeys.has(review.targetStorageKey)) continue;
    const validCandidates = review.candidates.filter(
      (cand) =>
        existingKeys.has(cand.storageKey) &&
        !dismissed.has(dismissPairKey(review.targetStorageKey, cand.storageKey)),
    );
    if (validCandidates.length === 0) continue;
    out.push({
      ...review,
      candidates: validCandidates,
    });
  }
  return out;
}

function formatSignaturePart(
  name: string,
  stats: { mtimeMs: number; size: number },
): string {
  return `${name}:${Math.floor(stats.mtimeMs)}:${stats.size}`;
}

/**
 * Computes a cheap stat-only signature of `${dataDir}/injected/` (and migration review state)
 * so background polling avoids re-parsing JSON when no Chrome extension sync has happened.
 * Uses the exact same floored-mtime formatting as `loadInjectedAccounts()` so sub-millisecond
 * filesystem mtimes (e.g. macOS APFS) never trigger spurious refresh loops.
 */
export async function readInjectedSignature(
  dataDirOrOpts?: string | null | BridgeStorageOptions,
): Promise<string> {
  const { dataDir, fsImpl } = resolveBridgeOpts(dataDirOrOpts);
  const dir = resolveInjectedDir(dataDir);
  if (!dir) return "";
  try {
    if (!(await fsImpl.exists(dir))) return "";
    const files = (await fsImpl.readdir(dir))
      .filter((f) => f.endsWith(".json") && !f.startsWith(".tmp_"))
      .sort();
    const parts: string[] = [];
    for (const file of files) {
      const fullPath = join(dir, file);
      try {
        const stats = await fsImpl.stat(fullPath);
        if (typeof stats.isFile === "function" && !stats.isFile()) continue;
        parts.push(formatSignaturePart(file, stats));
        if (file.startsWith("x_") && (await fsImpl.exists(fullPath + ".delta"))) {
          const delta = await fsImpl.stat(fullPath + ".delta");
          parts.push(formatSignaturePart(`${file}.delta`, delta));
        }
      } catch {
        // Ignore transient per-file stat failures so one unreadable entry cannot oscillate signature to ""
      }
    }
    const statePath = resolveMigrationStatePath(dir);
    try {
      if (await fsImpl.exists(statePath)) {
        const stats = await fsImpl.stat(statePath);
        if (typeof stats.isFile !== "function" || stats.isFile()) {
          parts.push(formatSignaturePart("migrations", stats));
        }
      }
    } catch {
      // Ignore transient migration state stat failures
    }
    return parts.join("|");
  } catch {
    return "";
  }
}

/** Removing a visible account before its next sync must not resurrect its v1 copies. */
async function archiveAliasesOnRemoval(dir: string, key: string, fsImpl: BridgeFsLike): Promise<void> {
  const snapshots = new Map<string, SyncSnapshot>();
  for (const file of (await fsImpl.readdir(dir)).sort()) {
    if (!file.endsWith(".json") || file.startsWith(".tmp_") || file.startsWith("x_")) continue;
    const text = await fsImpl.readFile(join(dir, file), "utf8");
    try {
      snapshots.set(file.slice(0, -5), parseInjectedPayload(text));
    } catch {
      // As on load, unreadable files are never treated as aliases.
    }
  }
  const state = await loadMigrationState(dir, fsImpl);
  for (const [alias, owner] of legacyAliases(snapshots, state.dismissedPairs)) {
    if (owner !== key) continue;
    const path = join(dir, alias + ".json");
    const text = await fsImpl.readFile(path, "utf8");
    const current = parseInjectedPayload(text);
    if (current.profileId || !coversSnapshot(snapshots.get(key)!, current)) continue;
    await ensureLegacyBackupCopy(dir, alias, text, fsImpl);
    if (await fsImpl.readFile(path, "utf8") === text) await fsImpl.unlink(path);
  }
}

/** Deletes a persisted injected account and removes stale reviews referencing it. */
export async function removeInjectedAccount(
  sourceId: string,
  dataDirOrOpts?: string | null | BridgeStorageOptions,
): Promise<boolean> {
  const { dataDir, fsImpl } = resolveBridgeOpts(dataDirOrOpts);
  const dir = resolveInjectedDir(dataDir);
  if (!dir || !sourceId.startsWith("ext:")) return false;
  const key = sourceId.slice("ext:".length);
  if (!key || key.includes("/") || key.includes("..")) return false;
  let removed = false;
  try {
    const filePath = join(dir, `${key}.json`);
    if (await fsImpl.exists(filePath)) {
      if (!key.startsWith("x_")) {
        await archiveAliasesOnRemoval(dir, key, fsImpl);
      } else if (await fsImpl.exists(filePath + ".delta")) {
        await fsImpl.unlink(filePath + ".delta");
      }
      await fsImpl.unlink(filePath);
      removed = true;
    }
  } catch {
    // Ignore unlink failure
  }

  if (removed) {
    try {
      const state = await loadMigrationState(dir, fsImpl);
      let changed = false;
      const nextPending: LegacyMigrationReview[] = [];
      for (const review of state.pending) {
        if (review.targetStorageKey === key) {
          changed = true;
          continue;
        }
        const filtered = review.candidates.filter((c) => c.storageKey !== key);
        if (filtered.length !== review.candidates.length) {
          changed = true;
        }
        if (filtered.length > 0) {
          nextPending.push({ ...review, candidates: filtered });
        }
      }
      if (changed) {
        await saveMigrationState(
          dir,
          {
            ...state,
            pending: nextPending,
          },
          fsImpl,
        );
      }
    } catch {
      // Non-fatal migration state cleanup error
    }
  }

  return removed;
}

export interface ImportedFsLike {
  mkdir(path: string, options?: { recursive?: boolean }): Promise<unknown>;
  writeFile(path: string, data: string): Promise<void>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  readdir(path: string): Promise<string[]>;
  exists(path: string): Promise<boolean>;
  unlink(path: string): Promise<void>;
  stat?(path: string): Promise<{ mtimeMs: number }>;
}

const DEFAULT_IMPORTED_FS: ImportedFsLike = {
  mkdir: (p, opts) => fs.mkdir(p, opts),
  stat: (p) => fs.stat(p),
  writeFile: (p, data) => fs.writeFile(p, data),
  readFile: (p, encoding) => fs.readFile(p, encoding),
  readdir: (p) => fs.readdir(p),
  exists: (p) => fs.exists(p),
  unlink: (p) => fs.unlink(p),
};

// Hosts without an application directory still need durable snapshots. Storage
// rejects writes over quota, so a failed recovery write blocks replacement.
const STORAGE_FS: ImportedFsLike = {
  mkdir: async () => {},
  writeFile: (key, data) => Storage.setItem(key, data),
  readFile: async (key) => {
    const data = await Storage.getItem(key);
    if (data === null) throw new Error("Missing import snapshot");
    return data;
  },
  readdir: async (dir) => (await Storage.keys())
    .filter((key) => key.startsWith(dir + "/"))
    .map((key) => key.slice(dir.length + 1)),
  exists: async (key) => key.endsWith(".json")
    ? (await Storage.getItem(key)) !== null
    : true,
  unlink: (key) => Storage.removeItem(key),
};

function importStorage(
  folder: "imported" | "imported-recovery",
  override?: string | null,
  fsOverride?: ImportedFsLike,
) {
  const base = override ?? process.dataDir;
  return {
    dir: join(base || "bookmark-hub", folder),
    fsImpl: fsOverride ?? (base ? DEFAULT_IMPORTED_FS : STORAGE_FS),
  };
}

interface PersistedImportedFile {
  schemaVersion: 1;
  importedAt?: number;
  source: Source;
  bookmarks: RawBookmark[];
}

export interface ImportRecoveryPoint {
  id: string;
  schemaVersion: 1;
  createdAt: number;
  reason: "replace-imported-source";
  replacedSource: Source;
  replacedBookmarks: RawBookmark[];
  replacementSourceId: string;
  replacementSourceName: string;
  addedCount: number;
  removedCount: number;
  updatedCount: number;
  unchangedCount: number;
}

const MAX_IMPORT_RECOVERY_POINTS = 20;

async function fileMatchesSourceId(
  filePath: string,
  sourceId: string,
  fsImpl: ImportedFsLike,
): Promise<boolean> {
  try {
    const text = await fsImpl.readFile(filePath, "utf8");
    const parsed = JSON.parse(text) as Partial<PersistedImportedFile>;
    return Boolean(parsed?.source && parsed.source.id === sourceId);
  } catch {
    return false;
  }
}

/**
 * Persists a user-imported bookmark file (`origin: "imported"`) into `${dataDir}/imported/`
 * using a collision-free SHA-256 filename key derived from `source.id`.
 */
export async function saveImportedSource(
  source: Source,
  bookmarks: RawBookmark[],
  dataDirOverride?: string | null,
  fsOverride?: ImportedFsLike,
): Promise<string | null> {
  const { dir, fsImpl } = importStorage("imported", dataDirOverride, fsOverride);
  await fsImpl.mkdir(dir, { recursive: true });
  const key = importedStorageKey(source.id);
  const filePath = join(dir, `${key}.json`);
  const importedAt = source.importedAt ?? source.lastSyncedAt ?? Date.now();
  const payload: PersistedImportedFile = {
    schemaVersion: 1,
    importedAt,
    source: {
      ...source,
      origin: "imported",
      importedAt,
      lastSyncedAt: importedAt,
    },
    bookmarks,
  };
  await fsImpl.writeFile(filePath, JSON.stringify(payload));

  // Clean up any legacy 32-bit FNV-1a snapshot for the exact same sourceId to avoid duplicates on reload.
  const legacyKey = fnv1aHex(source.id);
  if (legacyKey !== key) {
    const legacyPath = join(dir, `${legacyKey}.json`);
    try {
      if (
        (await fsImpl.exists(legacyPath)) &&
        (await fileMatchesSourceId(legacyPath, source.id, fsImpl))
      ) {
        await fsImpl.unlink(legacyPath);
      }
    } catch {
      // Ignore cleanup failures
    }
  }

  return filePath;
}

/**
 * Loads all persisted manually imported bookmark sources from `${dataDir}/imported/`.
 */
export async function loadImportedSources(
  dataDirOverride?: string | null,
  fsOverride?: ImportedFsLike,
): Promise<{ sources: Source[]; rawBookmarks: RawBookmark[]; errors: SourceLoadError[] }> {
  const { dir, fsImpl } = importStorage("imported", dataDirOverride, fsOverride);

  let files: string[];
  try {
    if (!(await fsImpl.exists(dir))) return { sources: [], rawBookmarks: [], errors: [] };
    files = (await fsImpl.readdir(dir))
      .filter((f) => f.endsWith(".json"))
      .sort();
  } catch (err) {
    const norm = normalizeSourceError(err, Date.now(), "E_IMPORTED_DIR");
    return {
      sources: [],
      rawBookmarks: [],
      errors: [{ path: dir, code: norm.code, message: norm.message }],
    };
  }

  const byId = new Map<
    string,
    { source: Source; bookmarks: RawBookmark[] }
  >();
  const errors: SourceLoadError[] = [];

  for (const file of files) {
    const fullPath = join(dir, file);
    try {
      const stats = typeof fsImpl.stat === "function" ? await fsImpl.stat(fullPath) : null;
      const text = await fsImpl.readFile(fullPath, "utf8");
      const parsed = JSON.parse(text) as Partial<PersistedImportedFile>;
      if (
        parsed &&
        parsed.source &&
        typeof parsed.source.id === "string" &&
        Array.isArray(parsed.bookmarks)
      ) {
        const importedAt =
          typeof parsed.importedAt === "number" &&
          Number.isFinite(parsed.importedAt) &&
          parsed.importedAt > 0
            ? parsed.importedAt
            : typeof parsed.source.importedAt === "number" &&
                Number.isFinite(parsed.source.importedAt) &&
                parsed.source.importedAt > 0
              ? parsed.source.importedAt
              : typeof parsed.source.lastSyncedAt === "number" &&
                  Number.isFinite(parsed.source.lastSyncedAt) &&
                  parsed.source.lastSyncedAt > 0
                ? parsed.source.lastSyncedAt
                : stats
                  ? Math.floor(stats.mtimeMs)
                  : Date.now();
        const nextSource: Source = {
          ...parsed.source,
          origin: "imported",
          importedAt,
          lastSyncedAt: importedAt,
          lastRawCount: parsed.source.lastRawCount ?? parsed.bookmarks.length,
        };
        const existing = byId.get(nextSource.id);
        if (
          !existing ||
          (nextSource.lastSyncedAt ?? 0) >= (existing.source.lastSyncedAt ?? 0)
        ) {
          byId.set(nextSource.id, {
            source: nextSource,
            bookmarks: parsed.bookmarks,
          });
        }
      } else {
        const sourceId =
          parsed && parsed.source && typeof parsed.source.id === "string"
            ? parsed.source.id
            : undefined;
        errors.push({
          sourceId,
          path: fullPath,
          code: "E_IMPORTED_PARSE",
          message: `Invalid imported source snapshot: ${file}`,
        });
      }
    } catch (err) {
      const norm = normalizeSourceError(err, Date.now(), "E_IMPORTED_PARSE");
      errors.push({
        path: fullPath,
        code: norm.code,
        message: norm.message,
      });
    }
  }

  const sources: Source[] = [];
  const rawBookmarks: RawBookmark[] = [];
  for (const entry of byId.values()) {
    sources.push(entry.source);
    rawBookmarks.push(...entry.bookmarks);
  }

  return { sources, rawBookmarks, errors };
}

/**
 * Deletes a persisted imported source file matching `sourceId` (supports both SHA-256 and legacy FNV-1a filenames).
 */
export async function removeImportedSource(
  sourceId: string,
  dataDirOverride?: string | null,
  fsOverride?: ImportedFsLike,
): Promise<boolean> {
  const { dir, fsImpl } = importStorage("imported", dataDirOverride, fsOverride);
  let removed = false;

  const candidatePaths = [
    join(dir, `${importedStorageKey(sourceId)}.json`),
    join(dir, `${fnv1aHex(sourceId)}.json`),
  ];

  for (const filePath of candidatePaths) {
    try {
      if (
        (await fsImpl.exists(filePath)) &&
        (await fileMatchesSourceId(filePath, sourceId, fsImpl))
      ) {
        await fsImpl.unlink(filePath);
        removed = true;
      }
    } catch {
      // Ignore unlink error
    }
  }

  if (removed) return true;

  // Fallback scan in case a persisted file used another filename convention.
  try {
    if (!(await fsImpl.exists(dir))) return false;
    const files = (await fsImpl.readdir(dir)).filter((f) => f.endsWith(".json"));
    for (const file of files) {
      const fullPath = join(dir, file);
      if (await fileMatchesSourceId(fullPath, sourceId, fsImpl)) {
        await fsImpl.unlink(fullPath);
        removed = true;
      }
    }
  } catch {
    // Ignore scan failure
  }

  return removed;
}

function sanitizeRecoveryId(id: string): string {
  const clean = id.replace(/[^a-z0-9_-]+/gi, "");
  return clean || sha256Hex(id).slice(0, 16);
}

/**
 * Persists a recovery snapshot before replacing an existing imported source,
 * and prunes older snapshots beyond `maxKeep`.
 */
export async function saveImportRecoveryPoint(
  point: ImportRecoveryPoint,
  dataDirOverride?: string | null,
  maxKeep: number = MAX_IMPORT_RECOVERY_POINTS,
  fsOverride?: ImportedFsLike,
): Promise<string | null> {
  const { dir, fsImpl } = importStorage("imported-recovery", dataDirOverride, fsOverride);
  await fsImpl.mkdir(dir, { recursive: true });
  const safeId = sanitizeRecoveryId(point.id);
  const filePath = join(dir, `${safeId}.json`);
  const payload: ImportRecoveryPoint = {
    ...point,
    id: safeId,
    schemaVersion: 1,
    replacedSource: { ...point.replacedSource, origin: "imported" },
  };
  await fsImpl.writeFile(filePath, JSON.stringify(payload));

  // Prune older snapshots beyond maxKeep using pruneSnapshots.
  try {
    const all = await loadImportRecoveryPoints(dataDirOverride, fsImpl);
    const keepIds = new Set(pruneSnapshots(all, maxKeep).map((p) => p.id));
    for (const existing of all) {
      if (!keepIds.has(existing.id)) {
        const stalePath = join(dir, `${sanitizeRecoveryId(existing.id)}.json`);
        if (await fsImpl.exists(stalePath)) {
          await fsImpl.unlink(stalePath);
        }
      }
    }
  } catch {
    // Pruning is best-effort; never fail the saved recovery point
  }

  return filePath;
}

/**
 * Loads all saved import recovery points sorted newest-first.
 */
export async function loadImportRecoveryPoints(
  dataDirOverride?: string | null,
  fsOverride?: ImportedFsLike,
): Promise<ImportRecoveryPoint[]> {
  const { dir, fsImpl } = importStorage("imported-recovery", dataDirOverride, fsOverride);

  let files: string[];
  try {
    if (!(await fsImpl.exists(dir))) return [];
    files = (await fsImpl.readdir(dir))
      .filter((f) => f.endsWith(".json"))
      .sort();
  } catch {
    return [];
  }

  const points: ImportRecoveryPoint[] = [];
  for (const file of files) {
    try {
      const text = await fsImpl.readFile(join(dir, file), "utf8");
      const parsed = JSON.parse(text) as Partial<ImportRecoveryPoint>;
      if (
        parsed &&
        typeof parsed.id === "string" &&
        typeof parsed.createdAt === "number" &&
        parsed.replacedSource &&
        typeof parsed.replacedSource.id === "string" &&
        Array.isArray(parsed.replacedBookmarks)
      ) {
        points.push({
          id: parsed.id,
          schemaVersion: 1,
          createdAt: parsed.createdAt,
          reason: "replace-imported-source",
          replacedSource: { ...parsed.replacedSource, origin: "imported" },
          replacedBookmarks: parsed.replacedBookmarks,
          replacementSourceId:
            typeof parsed.replacementSourceId === "string"
              ? parsed.replacementSourceId
              : "",
          replacementSourceName:
            typeof parsed.replacementSourceName === "string"
              ? parsed.replacementSourceName
              : parsed.replacedSource.name,
          addedCount: typeof parsed.addedCount === "number" ? parsed.addedCount : 0,
          removedCount:
            typeof parsed.removedCount === "number" ? parsed.removedCount : 0,
          updatedCount:
            typeof parsed.updatedCount === "number" ? parsed.updatedCount : 0,
          unchangedCount:
            typeof parsed.unchangedCount === "number" ? parsed.unchangedCount : 0,
        });
      }
    } catch {
      // Skip malformed recovery snapshots
    }
  }

  return points.sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Deletes a persisted import recovery point by id.
 */
export async function removeImportRecoveryPoint(
  id: string,
  dataDirOverride?: string | null,
  fsOverride?: ImportedFsLike,
): Promise<boolean> {
  const { dir, fsImpl } = importStorage("imported-recovery", dataDirOverride, fsOverride);
  const filePath = join(dir, `${sanitizeRecoveryId(id)}.json`);
  try {
    if (await fsImpl.exists(filePath)) {
      await fsImpl.unlink(filePath);
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

/**
 * Ingests an extension account payload with full persistent-profile isolation,
 * backup-before-upgrade protection, unique legacy auto-migration, and ambiguity review recording.
 */
export async function ingestInjectedAccount(
  payload: AccountInjectPayload,
  dataDirOrOpts?: string | null | BridgeStorageOptions,
): Promise<SaveInjectedResult | null> {
  const { dataDir, fsImpl } = resolveBridgeOpts(dataDirOrOpts);
  const dir = resolveInjectedDir(dataDir);
  if (!dir) return null;

  await fsImpl.mkdir(dir, { recursive: true });
  const identity = resolveSourceIdentity({
    browser: payload.browser,
    profileId: payload.profileId,
    accountId: payload.accountId,
    accountEmail: payload.accountEmail,
    profileName: payload.profileName,
  });

  if (payload.schemaVersion === 2 && !identity.profileId) {
    throw new Error("Missing profileId for v2 snapshot");
  }
  const targetPath = join(dir, `${identity.key}.json`);
  const normalizedPayload: AccountInjectPayload = {
    ...payload,
    schemaVersion: identity.profileId ? 2 : 1,
    browser: identity.browser,
    profileId: identity.profileId,
    accountId: identity.accountId,
    accountEmail: payload.accountEmail?.trim() || undefined,
    profileName:
      payload.profileName?.trim() ||
      (payload.accountEmail?.trim()
        ? (payload.accountEmail.trim().split("@")[0] ?? payload.accountEmail.trim())
        : "默认账号"),
    migratedFrom: payload.migratedFrom ? [...payload.migratedFrom] : undefined,
    syncedAt: Number.isFinite(payload.syncedAt) ? payload.syncedAt : Date.now(),
    bookmarks: Array.isArray(payload.bookmarks) ? payload.bookmarks : [],
  };

  // Legacy v1 payload (no profileId): write directly without v2 migration
  if (!identity.profileId) {
    await atomicWriteFile(targetPath, JSON.stringify(normalizedPayload), fsImpl);
    return {
      filePath: targetPath,
      sourceId: identity.sourceId,
      storageKey: identity.key,
      identityKind: identity.kind,
      migration: { status: "none" },
    };
  }

  // Check if target profile snapshot already exists so we preserve migratedFrom history
  const targetExistedBefore = await fsImpl.exists(targetPath);
  const priorMigratedFrom = new Set<string>(normalizedPayload.migratedFrom ?? []);
  let previous: AccountInjectPayload | undefined;
  if (targetExistedBefore) {
    try {
      const existingText = await fsImpl.readFile(targetPath, "utf8");
      previous = parseInjectedPayload(existingText);
      for (const oldId of previous.migratedFrom ?? []) {
        priorMigratedFrom.add(oldId);
      }
    } catch {
      // Ignore unreadable previous snapshot
    }
  }

  const state = await loadMigrationState(dir, fsImpl);
  const dismissedSet = new Set(state.dismissedPairs);
  const legacyAll = await scanLegacySnapshots(dir, identity.browser, identity.key, fsImpl);
  const legacyActive = legacyAll.filter(
    (item) => !dismissedSet.has(dismissPairKey(identity.key, item.storageKey)),
  );

  const match = classifyLegacyMatches(
    {
      profileName: normalizedPayload.profileName,
      accountEmail: normalizedPayload.accountEmail,
      accountId: normalizedPayload.accountId,
    },
    legacyActive,
    targetExistedBefore,
  );

  // The first sync after upgrade may already contain edits. A copy of the
  // previous profile tree is just as conclusive as a copy of the incoming one.
  const previousProfile = previous && previous.profileId === identity.profileId &&
    sameGoogleAccount(previous, normalizedPayload) ? previous : undefined;
  const allCopies = match.action === "needs_review" &&
    new Set(match.candidates.map(c => c.accountId).filter(Boolean)).size <= 1 &&
    match.candidates.every(c => coversSnapshot(normalizedPayload, c) ||
      (previousProfile && sameGoogleAccount(normalizedPayload, c) && coversSnapshot(previousProfile, c)));
  if (match.action === "auto_migrate" || allCopies) {
    const backupPaths: string[] = [];
    const migratedKeys = new Set<string>();
    for (const legacy of match.candidates) {
      backupPaths.push(await ensureLegacyBackupCopy(dir, legacy.storageKey, legacy.rawText, fsImpl));
      priorMigratedFrom.add(legacy.sourceId);
      migratedKeys.add(legacy.storageKey);
    }

    const finalPayload: AccountInjectPayload = {
      ...normalizedPayload,
      migratedFrom: Array.from(priorMigratedFrom),
    };
    await atomicWriteFile(targetPath, JSON.stringify(finalPayload), fsImpl);
    // Remove superseded files only after every backup and the target succeeded.
    for (const legacy of match.candidates) {
      try {
        if (await fsImpl.readFile(legacy.filePath, "utf8") === legacy.rawText) {
          await fsImpl.unlink(legacy.filePath);
        }
      } catch {
        // Keep running even if unlink fails; backup & target are intact
      }
    }

    // Clean reviews referencing any migrated file or this target.
    const nextPending: LegacyMigrationReview[] = [];
    let stateChanged = false;
    for (const review of state.pending) {
      if (review.targetStorageKey === identity.key) {
        stateChanged = true;
        continue;
      }
      const filtered = review.candidates.filter(
        (c) => !migratedKeys.has(c.storageKey),
      );
      if (filtered.length !== review.candidates.length) {
        stateChanged = true;
      }
      if (filtered.length > 0) {
        nextPending.push({ ...review, candidates: filtered });
      }
    }
    if (stateChanged) {
      await saveMigrationState(dir, { ...state, pending: nextPending }, fsImpl);
    }

    return {
      filePath: targetPath,
      sourceId: identity.sourceId,
      storageKey: identity.key,
      identityKind: identity.kind,
      migration: {
        status: "migrated",
        migratedFrom: Array.from(priorMigratedFrom),
        backupPaths,
      },
    };
  }

  if (match.action === "needs_review" && match.candidates.length > 0) {
    // 1. Preserve backup copies for EVERY ambiguous candidate before writing
    const candidates: LegacyMigrationCandidate[] = [];
    const backupPaths: string[] = [];
    for (const legacy of match.candidates) {
      const backupPath = await ensureLegacyBackupCopy(
        dir,
        legacy.storageKey,
        legacy.rawText,
        fsImpl,
      );
      backupPaths.push(backupPath);
      candidates.push({
        sourceId: legacy.sourceId,
        storageKey: legacy.storageKey,
        browser: legacy.browser,
        profileName: legacy.profileName,
        accountEmail: legacy.accountEmail,
        accountId: legacy.accountId,
        bookmarkCount: legacy.bookmarkCount,
        syncedAt: legacy.syncedAt,
        backupPath,
      });
    }

    // 2. Write the new profile snapshot WITHOUT merging or deleting any legacy snapshot
    const finalPayload: AccountInjectPayload = {
      ...normalizedPayload,
      migratedFrom:
        priorMigratedFrom.size > 0 ? Array.from(priorMigratedFrom) : undefined,
    };
    await atomicWriteFile(targetPath, JSON.stringify(finalPayload), fsImpl);

    // 3. Upsert pending review entry for user verification
    const now = Date.now();
    const reviewId = `mig:${identity.key}`;
    const existingReview = state.pending.find((r) => r.id === reviewId);
    const review: LegacyMigrationReview = {
      id: reviewId,
      browser: identity.browser,
      targetSourceId: identity.sourceId,
      targetStorageKey: identity.key,
      targetProfileId: identity.profileId,
      targetProfileName: finalPayload.profileName,
      targetAccountEmail: finalPayload.accountEmail,
      targetAccountId: finalPayload.accountId,
      targetBookmarkCount: countExtensionTreeUrls(finalPayload.bookmarks),
      reason: match.reason ?? "legacy_label_ambiguous",
      candidates,
      createdAt: existingReview?.createdAt ?? now,
      updatedAt: now,
    };

    const nextPending = [
      ...state.pending.filter((r) => r.id !== reviewId),
      review,
    ];
    await saveMigrationState(dir, { ...state, pending: nextPending }, fsImpl);

    return {
      filePath: targetPath,
      sourceId: identity.sourceId,
      storageKey: identity.key,
      identityKind: identity.kind,
      migration: {
        status: "needs_review",
        backupPaths,
        review,
      },
    };
  }

  // Normal sync without legacy migration
  const finalPayload: AccountInjectPayload = {
    ...normalizedPayload,
    migratedFrom:
      priorMigratedFrom.size > 0 ? Array.from(priorMigratedFrom) : undefined,
  };
  await atomicWriteFile(targetPath, JSON.stringify(finalPayload), fsImpl);

  // Keep any still-valid pending review updated with fresh display metadata
  const existingIdx = state.pending.findIndex(
    (r) => r.targetStorageKey === identity.key,
  );
  if (existingIdx >= 0) {
    const existing = state.pending[existingIdx]!;
    const existingLegacyKeys = new Set(legacyActive.map((l) => l.storageKey));
    const stillValid = existing.candidates.filter((c) =>
      existingLegacyKeys.has(c.storageKey),
    );
    const nextPending = [...state.pending];
    if (stillValid.length === 0) {
      nextPending.splice(existingIdx, 1);
    } else {
      nextPending[existingIdx] = {
        ...existing,
        targetProfileName: finalPayload.profileName,
        targetAccountEmail: finalPayload.accountEmail,
        targetAccountId: finalPayload.accountId,
        targetBookmarkCount: countExtensionTreeUrls(finalPayload.bookmarks),
        candidates: stillValid,
        updatedAt: Date.now(),
      };
    }
    await saveMigrationState(dir, { ...state, pending: nextPending }, fsImpl);
  }

  return {
    filePath: targetPath,
    sourceId: identity.sourceId,
    storageKey: identity.key,
    identityKind: identity.kind,
    migration: { status: "none" },
  };
}

/**
 * Persists an injected account payload to `${dataDir}/injected/<key>.json`.
 */
export async function saveInjectedAccount(
  payload: AccountInjectPayload,
  dataDirOrOpts?: string | null | BridgeStorageOptions,
): Promise<string | null> {
  const res = await ingestInjectedAccount(payload, dataDirOrOpts);
  return res?.filePath ?? null;
}

/**
 * Resolves a pending legacy migration review after explicit user confirmation:
 * - `"claim"`: ensures raw backup copy exists, links `legacySourceId` into target's `migratedFrom`,
 *   removes the superseded legacy snapshot, and clears it from all pending reviews.
 * - `"keep_separate"`: records the pair in `dismissedPairs` and keeps both snapshots independent.
 */
export async function resolveLegacyMigrationReview(
  options: {
    reviewId: string;
    legacySourceId: string;
    action: "claim" | "keep_separate";
  },
  dataDirOrOpts?: string | null | BridgeStorageOptions,
): Promise<{ ok: boolean; backupPath?: string; error?: string }> {
  const { dataDir, fsImpl } = resolveBridgeOpts(dataDirOrOpts);
  const dir = resolveInjectedDir(dataDir);
  if (!dir) return { ok: false, error: "no_data_dir" };

  const state = await loadMigrationState(dir, fsImpl);
  const review = state.pending.find((r) => r.id === options.reviewId);
  if (!review) return { ok: false, error: "review_not_found" };

  const candidate = review.candidates.find(
    (c) => c.sourceId === options.legacySourceId,
  );
  if (!candidate) return { ok: false, error: "candidate_not_found" };

  if (options.action === "keep_separate") {
    const pair = dismissPairKey(review.targetStorageKey, candidate.storageKey);
    const nextDismissed = Array.from(new Set([...state.dismissedPairs, pair]));
    const nextPending: LegacyMigrationReview[] = [];
    for (const item of state.pending) {
      if (item.id !== review.id) {
        nextPending.push(item);
        continue;
      }
      const remaining = item.candidates.filter(
        (c) => c.storageKey !== candidate.storageKey,
      );
      if (remaining.length > 0) {
        nextPending.push({
          ...item,
          candidates: remaining,
          updatedAt: Date.now(),
        });
      }
    }
    await saveMigrationState(
      dir,
      {
        schemaVersion: 1,
        pending: nextPending,
        dismissedPairs: nextDismissed,
      },
      fsImpl,
    );
    return { ok: true, backupPath: candidate.backupPath };
  }

  // action === "claim": link legacy snapshot into target profile & remove old duplicate copy
  const targetPath = join(dir, `${review.targetStorageKey}.json`);
  const legacyPath = join(dir, `${candidate.storageKey}.json`);
  if (!(await fsImpl.exists(targetPath))) {
    return { ok: false, error: "target_missing" };
  }

  let backupPath = candidate.backupPath;
  if (await fsImpl.exists(legacyPath)) {
    const legacyRaw = await fsImpl.readFile(legacyPath, "utf8");
    backupPath = await ensureLegacyBackupCopy(
      dir,
      candidate.storageKey,
      legacyRaw,
      fsImpl,
    );
  }

  const targetRaw = await fsImpl.readFile(targetPath, "utf8");
  const targetPayload = parseInjectedPayload(targetRaw);
  const migratedFrom = Array.from(
    new Set([...(targetPayload.migratedFrom ?? []), candidate.sourceId]),
  );
  await atomicWriteFile(
    targetPath,
    JSON.stringify({ ...targetPayload, migratedFrom }),
    fsImpl,
  );

  if (await fsImpl.exists(legacyPath)) {
    await fsImpl.unlink(legacyPath);
  }

  const nextPending: LegacyMigrationReview[] = [];
  for (const item of state.pending) {
    const remaining = item.candidates.filter(
      (c) => c.storageKey !== candidate.storageKey,
    );
    if (remaining.length > 0) {
      nextPending.push({
        ...item,
        candidates: remaining,
        updatedAt: Date.now(),
      });
    }
  }

  await saveMigrationState(
    dir,
    {
      schemaVersion: 1,
      pending: nextPending,
      dismissedPairs: state.dismissedPairs,
    },
    fsImpl,
  );

  return { ok: true, backupPath };
}

/**
 * Reads all persisted injected account payloads and active legacy migration reviews
 * from `${dataDir}/injected/`.
 */
export async function loadInjectedAccounts(
  dataDirOrOpts?: string | null | BridgeStorageOptions,
): Promise<{
  sources: Source[];
  rawBookmarks: RawBookmark[];
  signature: string;
  pendingMigrations: LegacyMigrationReview[];
  errors: SourceLoadError[];
}> {
  const { dataDir, fsImpl } = resolveBridgeOpts(dataDirOrOpts);
  const dir = resolveInjectedDir(dataDir);
  if (!dir) {
    return { sources: [], rawBookmarks: [], signature: "", pendingMigrations: [], errors: [] };
  }

  let files: string[];
  try {
    if (!(await fsImpl.exists(dir))) {
      return { sources: [], rawBookmarks: [], signature: "", pendingMigrations: [], errors: [] };
    }
    files = (await fsImpl.readdir(dir))
      .filter((f) => f.endsWith(".json") && !f.startsWith(".tmp_"))
      .sort();
  } catch (err) {
    const norm = normalizeSourceError(err, Date.now(), "E_INJECTED_DIR");
    return {
      sources: [],
      rawBookmarks: [],
      signature: "",
      pendingMigrations: [],
      errors: [{ path: dir, code: norm.code, message: norm.message }],
    };
  }

  const snapshots = new Map<string, SyncSnapshot>();
  const loaded = new Map<string, ReturnType<typeof buildInjectedSource>>();
  const sigParts: string[] = [];
  const errors: SourceLoadError[] = [];
  const disconnected = await loadDisconnectedSources(dataDir);

  for (const file of files) {
    const fullPath = join(dir, file);
    try {
      const stats = await fsImpl.stat(fullPath);
      if (typeof stats.isFile === "function" && !stats.isFile()) continue;
      sigParts.push(formatSignaturePart(file, stats));
      const isX = file.startsWith("x_");
      const hasDelta = isX && (await fsImpl.exists(fullPath + ".delta"));
      if (hasDelta) {
        const delta = await fsImpl.stat(fullPath + ".delta");
        sigParts.push(formatSignaturePart(`${file}.delta`, delta));
      }
      const text = await fsImpl.readFile(fullPath, "utf8");
      const fileKey = file.slice(0, -".json".length);
      if (!isX) {
        const payload = parseInjectedPayload(text);
        loaded.set(fileKey, buildInjectedSource(payload, { storageKey: fileKey }));
        snapshots.set(fileKey, payload);
        continue;
      }
      const built = buildXSource(text);
      if (hasDelta) {
        const lines = (await fsImpl.readFile(fullPath + ".delta", "utf8")).split("\n");
        lines.pop(); // A batch is committed only after its trailing newline.
        const entries = new Map(built.bookmarks.map(item => [item.guid, item]));
        for (const line of lines) {
          const next = buildXSource(line);
          if (next.source.id !== built.source.id) throw new Error("X account mismatch");
          built.source = next.source;
          for (const item of next.bookmarks) entries.set(item.guid, item);
        }
        built.bookmarks = [...entries.values()];
      }
      if (built.source.id === `ext:${fileKey}`) loaded.set(fileKey, built);
    } catch (err) {
      const fileKey = file.slice(0, -".json".length);
      const norm = normalizeSourceError(err, Date.now(), "E_INJECTED_PARSE");
      errors.push({
        sourceId: `ext:${fileKey}`,
        path: fullPath,
        code: norm.code,
        message: norm.message,
      });
    }
  }

  const statePath = resolveMigrationStatePath(dir);
  try {
    if (await fsImpl.exists(statePath)) {
      const stats = await fsImpl.stat(statePath);
      if (typeof stats.isFile !== "function" || stats.isFile()) {
        sigParts.push(formatSignaturePart("migrations", stats));
      }
    }
  } catch {
    // Ignore stat error
  }

  const migrationState = await loadMigrationState(dir, fsImpl);
  const aliases = legacyAliases(snapshots, migrationState.dismissedPairs);
  for (const [alias, key] of aliases) {
    const source = loaded.get(key)!.source;
    source.migratedFrom = [...new Set([...(source.migratedFrom ?? []), `ext:${alias}`])];
    loaded.delete(alias);
  }
  const sources: Source[] = [];
  const rawBookmarks: RawBookmark[] = [];
  const loadedKeys = new Set<string>();
  for (const [key, built] of loaded) {
    if (
      isPayloadDisconnected(
        built.source.id,
        built.source.browser,
        built.source.account,
        built.source.accountId,
        disconnected,
      )
    ) {
      continue;
    }
    loadedKeys.add(key);
    loadedKeys.add(built.source.id.slice("ext:".length));
    sources.push(built.source);
    for (const bookmark of built.bookmarks) rawBookmarks.push(bookmark);
  }
  const pendingMigrations = pruneMigrationReviews(migrationState, loadedKeys);

  return {
    sources,
    rawBookmarks,
    signature: sigParts.join("|"),
    pendingMigrations,
    errors,
  };
}

/**
 * Self-contained loopback-only (127.0.0.1) Python 3 HTTP sync bridge for the companion Chrome extension.
 * Atomically saves browser profiles and incremental X histories into `${dataDir}/injected/`.
 * Enforces the exact same persistent profile identity, UTF-8 FNV-1a hashing, backup-first legacy
 * upgrade protection, and ambiguity review protocol as TypeScript `account-bridge.ts`.
 */
export const BRIDGE_PYTHON_SCRIPT = `
import json, os, re, signal, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

INJECTED_DIR = sys.argv[1]
PORT = int(sys.argv[2])
_EXTRA_ARGS = [a for a in sys.argv[3:] if not a.startswith("--") and a.strip().lower().endswith(".json")]
DISCONNECTED_FILE = next(
    (a for a in _EXTRA_ARGS if "disconnected" in os.path.basename(a).lower()),
    os.path.join(os.path.dirname(INJECTED_DIR), "disconnected-sources.json"),
)
CONNECTION_FILE = next(
    (a for a in _EXTRA_ARGS if "disconnected" not in os.path.basename(a).lower()),
    os.path.join(os.path.dirname(INJECTED_DIR), "extension-connection.json"),
)
BRIDGE_CONFIG_FILE = os.path.join(os.path.dirname(INJECTED_DIR), "bridge-config.json")
EXT_RUNTIME_FILE = os.path.join(os.path.dirname(INJECTED_DIR), "extension-runtime.json")
MAX_BYTES = 32 * 1024 * 1024
BROWSERS = ("chrome", "edge", "brave", "arc", "vivaldi", "chromium")
X_WRITE_LOCK = threading.Lock()
LEGACY_BACKUP_DIR = os.path.join(INJECTED_DIR, "legacy-backup")
MIGRATIONS_DIR = os.path.join(INJECTED_DIR, "migrations")
MIGRATION_STATE_PATH = os.path.join(MIGRATIONS_DIR, "state.json")
VALID_BROWSERS = {"chrome", "edge", "brave", "arc", "vivaldi", "chromium"}
STORAGE_LOCK = threading.Lock()

os.makedirs(INJECTED_DIR, exist_ok=True)
if CONNECTION_FILE and os.path.dirname(CONNECTION_FILE):
    os.makedirs(os.path.dirname(CONNECTION_FILE), exist_ok=True)

def load_bridge_config():
    try:
        if os.path.exists(BRIDGE_CONFIG_FILE):
            with open(BRIDGE_CONFIG_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}

def record_ext_runtime(version, browser=None):
    ver = str(version or "").strip()
    if not ver:
        return
    browser_norm = str(browser).lower() if browser else None
    try:
        if os.path.exists(EXT_RUNTIME_FILE):
            with open(EXT_RUNTIME_FILE, "r", encoding="utf-8") as f:
                existing = json.load(f)
            if (
                isinstance(existing, dict)
                and existing.get("version") == ver
                and existing.get("browser") == browser_norm
            ):
                return
    except Exception:
        pass
    try:
        parent = os.path.dirname(EXT_RUNTIME_FILE)
        if parent:
            os.makedirs(parent, exist_ok=True)
        payload = {"version": ver, "reportedAt": int(time.time() * 1000)}
        if browser_norm:
            payload["browser"] = browser_norm
        fd, tmp = tempfile.mkstemp(dir=parent or ".", prefix=".tmp_ext_", suffix=".json")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(payload, f)
            os.replace(tmp, EXT_RUNTIME_FILE)
        finally:
            if os.path.exists(tmp):
                try:
                    os.unlink(tmp)
                except Exception:
                    pass
    except Exception:
        pass

def record_connection(browser=None, injected_count=None, source_id=None):
    if not CONNECTION_FILE:
        return
    now_ms = int(time.time() * 1000)
    existing = None
    data = {}
    try:
        if os.path.exists(CONNECTION_FILE):
            with open(CONNECTION_FILE, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict):
                    existing = dict(loaded)
                    data = loaded
    except Exception:
        existing = None
        data = {}
    if not isinstance(data.get("connectedAt"), (int, float)):
        data["connectedAt"] = now_ms
    if browser:
        data["browser"] = str(browser).lower()
    if injected_count is not None:
        data["lastInjectedAt"] = now_ms
        data["lastInjectedBookmarkCount"] = int(injected_count)
    if source_id:
        data["lastInjectedSourceId"] = str(source_id)
    if existing is not None and data == existing:
        return
    target_dir = os.path.dirname(CONNECTION_FILE)
    fd, tmp = tempfile.mkstemp(dir=target_dir, prefix=".conn_", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        os.replace(tmp, CONNECTION_FILE)
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except Exception:
                pass

def fnv1a_utf8(s):
    h = 0x811c9dc5
    for b in s.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xffffffff
    return f"{h:08x}"

def normalize_browser(raw):
    val = str(raw or "chrome").strip().lower()
    return val if val in VALID_BROWSERS else "chrome"

def normalize_profile_id(raw):
    if not isinstance(raw, str):
        return ""
    cleaned = re.sub(r"[^a-z0-9._-]+", "-", raw.strip().lower()).strip("-")[:128]
    return cleaned

def resolve_identity(browser, profile_id, account_id, account_email, profile_name):
    b = normalize_browser(browser)
    pid = normalize_profile_id(profile_id)
    aid = account_id.strip() if isinstance(account_id, str) else ""
    email = account_email.strip().lower() if isinstance(account_email, str) else ""
    label = profile_name.strip() if isinstance(profile_name, str) else ""
    if pid:
        kind = "profile"
        key = f"{b}_p_{pid}"
    elif aid:
        kind = "account_id"
        key = f"{b}_aid_{fnv1a_utf8('account_id:' + aid)}"
    elif email:
        kind = "account_email"
        key = f"{b}_{fnv1a_utf8(email)}"
    else:
        kind = "legacy_label"
        key = f"{b}_legacy_{fnv1a_utf8('label:' + (label or 'default'))}"
    return {
        "kind": kind,
        "key": key,
        "sourceId": f"ext:{key}",
        "browser": b,
        "profileId": pid,
        "accountId": aid,
        "accountEmail": email,
    }

def load_disconnected():
    try:
        if not os.path.exists(DISCONNECTED_FILE):
            return []
        with open(DISCONNECTED_FILE, "r", encoding="utf-8") as f:
            raw = json.load(f)
        if isinstance(raw, dict) and isinstance(raw.get("sources"), list):
            return [r for r in raw["sources"] if isinstance(r, dict) and isinstance(r.get("sourceId"), str)]
        if isinstance(raw, list):
            return [r for r in raw if isinstance(r, dict) and isinstance(r.get("sourceId"), str)]
    except Exception:
        pass
    return []

def save_disconnected(records):
    parent = os.path.dirname(DISCONNECTED_FILE)
    if parent:
        os.makedirs(parent, exist_ok=True)
    payload = {"schemaVersion": 1, "sources": records}
    fd, tmp = tempfile.mkstemp(dir=parent or ".", prefix=".tmp_disc_", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
        os.replace(tmp, DISCONNECTED_FILE)
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except Exception:
                pass

def matches_disconnected(entry, source_id, browser, email, acc_id):
    if entry.get("sourceId") == source_id:
        return True
    e_browser = str(entry.get("browser") or "").strip().lower()
    if not e_browser or e_browser != browser:
        return False
    e_email = str(entry.get("accountEmail") or "").strip().lower()
    if email and e_email and e_email == email.lower():
        return True
    e_acc_id = str(entry.get("accountId") or "").strip()
    if acc_id and e_acc_id and e_acc_id == acc_id:
        return True
    return False

def count_urls(nodes):
    total = 0
    stack = list(nodes or [])
    while stack:
        n = stack.pop()
        if not isinstance(n, dict):
            continue
        if isinstance(n.get("url"), str) and n["url"].strip():
            total += 1
        children = n.get("children")
        if isinstance(children, list):
            stack.extend(children)
    return total

def save_snapshot(target, payload):
    # Ignore unfinished files in desktop polling and /health.
    fd, tmp = tempfile.mkstemp(dir=INJECTED_DIR, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
            # NSH cannot load a single file larger than 64 MiB.
            if f.tell() > 64 * 1024 * 1024:
                raise OverflowError()
        os.replace(tmp, target)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)

def valid_handle(value):
    return isinstance(value, str) and re.fullmatch("[A-Za-z0-9_]{1,15}", value)

def valid_post(post):
    return (isinstance(post, dict)
        and isinstance(post.get("id"), str) and re.fullmatch("[1-9][0-9]{0,19}", post["id"])
        and valid_handle(post.get("author"))
        and isinstance(post.get("text"), str) and len(post["text"]) <= 30000
        and type(post.get("publishedAt")) is int and 0 <= post["publishedAt"] <= 8640000000000000)

class InvalidSnapshot(Exception):
    pass

def read_x_history(target, handle):
    posts = {}
    latest = {}
    if not os.path.exists(target):
        if os.path.exists(target + ".delta"):
            raise InvalidSnapshot()
        return posts, latest
    def apply(record):
        if (not isinstance(record, dict) or record.get("schemaVersion") != 1
            or not valid_handle(record.get("handle")) or record["handle"].lower() != handle.lower()
            or not isinstance(record.get("bookmarks"), list) or not all(map(valid_post, record["bookmarks"]))
            or type(record.get("syncedAt")) is not int):
            raise InvalidSnapshot()
        posts.update((item["id"], item) for item in record["bookmarks"])
        latest.update(record)
    try:
        with open(target, encoding="utf-8") as f:
            apply(json.load(f))
        if os.path.exists(target + ".delta"):
            with open(target + ".delta", "rb") as f:
                for line in f:
                    # A crash can leave a partial final record. Only newlines commit batches.
                    if line.endswith(bytes([10])):
                        apply(json.loads(line))
    except (ValueError, RecursionError) as e:
        raise InvalidSnapshot() from e
    return posts, latest

def append_x_delta(path, record):
    line = json.dumps(record, ensure_ascii=False, separators=(",", ":")).encode("utf-8") + bytes([10])
    with open(path, "a+b") as f:
        size = f.tell()
        if size:
            f.seek(-1, 2)
            if f.read(1) != bytes([10]):
                f.seek(0)
                size = f.read().rfind(bytes([10])) + 1
                f.truncate(size)
        if size + len(line) > 64 * 1024 * 1024:
            raise OverflowError()
        f.write(line)
        f.flush()
        os.fsync(f.fileno())

def merge_x_bookmarks(data, browser):
    handle, batch = data.get("handle"), data["bookmarks"]
    if (type(data.get("schemaVersion")) is not int or data["schemaVersion"] != 1
        or not valid_handle(handle) or not 1 <= len(batch) <= 100):
        raise ValueError()
    incremental = data.get("incremental") is True
    failed = []
    for item in batch:
        if not valid_post(item):
            if not incremental or not isinstance(item, dict) or not isinstance(item.get("id"), str):
                raise ValueError()
            failed.append(item["id"])
    target = os.path.join(INJECTED_DIR, "x_" + handle.lower() + ".json")
    with X_WRITE_LOCK:
        posts, previous = read_x_history(target, handle)
        changed = {}
        for item in batch:
            if item["id"] in failed:
                continue
            old = posts.get(item["id"], {})
            text = item["text"].strip()
            if not text or (text.endswith("…") and old.get("text", "").startswith(text[:-1])):
                text = old.get("text", text)
            post = {
                "id": item["id"], "author": item["author"], "text": text,
                "publishedAt": item["publishedAt"] or old.get("publishedAt", 0),
            }
            if old != post:
                changed[item["id"]] = posts[item["id"]] = post
        stamp = previous.get("syncedAt", 0)
        if changed:
            stamp = max(stamp + 1, int(time.time() * 1000))
            record = {"schemaVersion": 1, "handle": handle, "browser": browser, "syncedAt": stamp}
            if previous and (incremental or os.path.exists(target + ".delta")):
                append_x_delta(target + ".delta", dict(record, bookmarks=list(changed.values())))
            else:
                save_snapshot(target, dict(record, bookmarks=list(posts.values())))
        return {"ok": True, "bookmarkCount": len(posts), "syncedAt": stamp,
                "written": len(changed), "failedIds": failed}

def atomic_write_text(target_path, text):
    parent = os.path.dirname(target_path)
    os.makedirs(parent, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=parent, prefix=".tmp_", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, target_path)
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except Exception:
                pass

def ensure_legacy_backup(legacy_key, raw_text):
    os.makedirs(LEGACY_BACKUP_DIR, exist_ok=True)
    h = fnv1a_utf8(raw_text)
    backup_path = os.path.join(LEGACY_BACKUP_DIR, f"{legacy_key}_{h}.json")
    if not os.path.exists(backup_path):
        atomic_write_text(backup_path, raw_text)
    with open(backup_path, "r", encoding="utf-8") as f:
        if f.read() != raw_text:
            raise OSError("Legacy snapshot backup verification failed")
    return backup_path

def load_migration_state():
    try:
        if not os.path.exists(MIGRATION_STATE_PATH):
            return {"schemaVersion": 1, "pending": [], "dismissedPairs": []}
        with open(MIGRATION_STATE_PATH, "r", encoding="utf-8") as f:
            parsed = json.load(f)
        pending = parsed.get("pending") if isinstance(parsed, dict) else []
        dismissed = parsed.get("dismissedPairs") if isinstance(parsed, dict) else []
        if not isinstance(pending, list):
            pending = []
        if not isinstance(dismissed, list):
            dismissed = []
        return {
            "schemaVersion": 1,
            "pending": [r for r in pending if isinstance(r, dict) and isinstance(r.get("id"), str)],
            "dismissedPairs": list(dict.fromkeys(x for x in dismissed if isinstance(x, str) and "::" in x)),
        }
    except Exception:
        return {"schemaVersion": 1, "pending": [], "dismissedPairs": []}

def save_migration_state(state):
    atomic_write_text(MIGRATION_STATE_PATH, json.dumps(state, ensure_ascii=False, indent=2))

def dismiss_pair_key(target_key, legacy_key):
    return f"{target_key}::{legacy_key}"

def scan_legacy_snapshots(target_browser, exclude_key):
    items = []
    try:
        names = sorted(os.listdir(INJECTED_DIR))
    except Exception:
        return items
    for fn in names:
        if not fn.endswith(".json") or fn.startswith((".tmp_", "x_")):
            continue
        storage_key = fn[:-5]
        if not storage_key or storage_key == exclude_key:
            continue
        p = os.path.join(INJECTED_DIR, fn)
        if not os.path.isfile(p):
            continue
        try:
            with open(p, "r", encoding="utf-8") as f:
                raw_text = f.read()
            d = json.loads(raw_text)
            if not isinstance(d, dict) or not isinstance(d.get("bookmarks"), list):
                continue
            if d.get("schemaVersion") == 2 or normalize_profile_id(d.get("profileId")):
                continue
            b = normalize_browser(d.get("browser"))
            if b != target_browser:
                continue
            email = str(d.get("accountEmail") or "").strip()
            acc_id = str(d.get("accountId") or "").strip()
            pname = str(d.get("profileName") or "").strip() or (email.split("@")[0] if email else "浏览器账号")
            synced_at = int(d.get("syncedAt") or 0)
            items.append({
                "storageKey": storage_key,
                "sourceId": f"ext:{storage_key}",
                "filePath": p,
                "rawText": raw_text,
                "browser": b,
                "profileName": pname,
                "accountEmail": email or None,
                "accountId": acc_id or None,
                "bookmarks": d["bookmarks"],
                "bookmarkCount": count_urls(d.get("bookmarks", [])),
                "syncedAt": synced_at,
            })
        except Exception:
            pass
    items.sort(key=lambda x: (-x["syncedAt"], x["storageKey"]))
    return items

def classify_legacy_matches(profile_name, account_email, account_id, legacy_list, target_existed_before):
    if not legacy_list:
        return ("none", None, [])
    inc_aid = (account_id or "").strip()
    inc_email = (account_email or "").strip().lower()
    inc_label = (profile_name or "").strip().lower()

    if inc_aid:
        by_aid = [x for x in legacy_list if x["accountId"] and x["accountId"].strip() == inc_aid]
        if by_aid:
            aid_keys = {x["storageKey"] for x in by_aid}
            same_email_extras = (
                [x for x in legacy_list if x["accountEmail"] and x["accountEmail"].strip().lower() == inc_email and x["storageKey"] not in aid_keys]
                if inc_email else []
            )
            combined = by_aid + same_email_extras
            if len(combined) > 1:
                reason = "multiple_account_id" if len(by_aid) > 1 else "multiple_account_email"
                return ("needs_review", reason, combined)
            if target_existed_before:
                return ("needs_review", "existing_profile_account_match", combined)
            return ("auto_migrate", None, combined)

    if inc_email:
        by_email = [x for x in legacy_list if x["accountEmail"] and x["accountEmail"].strip().lower() == inc_email]
        if by_email:
            has_conflict = any(inc_aid and x["accountId"] and x["accountId"].strip() != inc_aid for x in by_email)
            if has_conflict:
                return ("needs_review", "account_id_conflict", by_email)
            if len(by_email) > 1:
                return ("needs_review", "multiple_account_email", by_email)
            if target_existed_before:
                return ("needs_review", "existing_profile_account_match", by_email)
            return ("auto_migrate", None, by_email)

    label_only = [x for x in legacy_list if not x["accountId"] and not x["accountEmail"]]
    if label_only:
        if not inc_aid and not inc_email:
            sorted_cands = sorted(
                label_only,
                key=lambda x: (0 if x["profileName"].strip().lower() == inc_label else 1, -x["syncedAt"], x["storageKey"]),
            )
            return ("needs_review", "legacy_label_ambiguous", sorted_cands)
        same_name = [x for x in label_only if x["profileName"].strip().lower() == inc_label]
        if same_name:
            return ("needs_review", "legacy_label_ambiguous", same_name)

    return ("none", None, [])

def same_google_account(a, b):
    if a.get("browser") != b.get("browser"):
        return False
    email_a = str(a.get("accountEmail") or "").strip().lower()
    email_b = str(b.get("accountEmail") or "").strip().lower()
    if email_a and email_b and email_a != email_b:
        return False
    if a.get("accountId") and b.get("accountId"):
        return a["accountId"] == b["accountId"]
    return bool(email_a) and email_a == email_b

def covers_tree(current, legacy):
    if not isinstance(current, list) or not isinstance(legacy, list) or len(legacy) > len(current):
        return False
    matched = 0
    for node in current:
        if matched == len(legacy):
            break
        old = legacy[matched]
        if not isinstance(node, dict) or not isinstance(old, dict):
            return False
        if (all(node.get(k) == old.get(k) for k in ("id", "title", "url", "dateAdded"))
            and covers_tree(node.get("children") or [], old.get("children") or [])):
            matched += 1
    return matched == len(legacy)

def covers_snapshot(current, legacy):
    return same_google_account(current, legacy) and covers_tree(current.get("bookmarks"), legacy["bookmarks"])

def legacy_aliases(snapshots, dismissed):
    separate = {pair.split("::")[1] for pair in dismissed}
    ordered = sorted(((k, v) for k, v in snapshots.items() if k not in separate),
                     key=lambda pair: (not pair[1]["profileId"], -pair[1]["syncedAt"]))
    keepers = {}
    aliases = {}
    for key, snapshot in ordered:
        if not snapshot["accountId"]:
            if not snapshot["accountEmail"]:
                continue
            ids = {s["accountId"] for _, s in ordered if s["accountId"] and same_google_account(snapshot, s)}
            if len(ids) > 1:
                continue
        if not snapshot["profileId"]:
            for other, item in keepers.items():
                if covers_snapshot(item, snapshot):
                    aliases[key] = other
                    break
        if key not in aliases:
            keepers[key] = snapshot
    return aliases

def list_accounts_and_migrations(include_x=False):
    x_accounts = []
    items = []
    snapshots = {}
    existing_keys = set()
    try:
        for fn in sorted(os.listdir(INJECTED_DIR)):
            if not fn.endswith(".json") or fn.startswith(".tmp_"):
                continue
            p = os.path.join(INJECTED_DIR, fn)
            if not os.path.isfile(p):
                continue
            file_key = fn[:-5]
            try:
                if fn.startswith("x_"):
                    with X_WRITE_LOCK:
                        posts, d = read_x_history(p, fn[2:-5])
                    x_accounts.append({
                        "handle": d["handle"], "syncedAt": d["syncedAt"], "bookmarkCount": len(posts),
                    })
                    continue
                with open(p, "r", encoding="utf-8") as f:
                    d = json.load(f)
                if not isinstance(d, dict) or not isinstance(d.get("bookmarks"), list):
                    continue
                ident = resolve_identity(
                    d.get("browser"),
                    d.get("profileId"),
                    d.get("accountId"),
                    d.get("accountEmail"),
                    d.get("profileName"),
                )
                storage_key = ident["key"] if ident["profileId"] else file_key
                existing_keys.add(storage_key)
                existing_keys.add(file_key)
                items.append({
                    "sourceId": f"ext:{storage_key}",
                    "storageKey": storage_key,
                    "browser": ident["browser"],
                    "profileId": ident["profileId"] or "",
                    "accountId": ident["accountId"] or "",
                    "identityKind": ident["kind"],
                    "isLegacy": not bool(ident["profileId"]),
                    "profileName": d.get("profileName", ""),
                    "accountEmail": d.get("accountEmail") or "",
                    "migratedFrom": d.get("migratedFrom") if isinstance(d.get("migratedFrom"), list) else [],
                    "syncedAt": int(d.get("syncedAt") or 0),
                    "receivedAt": int(d.get("receivedAt") or d.get("syncedAt") or 0),
                    "extensionVersion": str(d.get("extensionVersion") or "").strip(),
                    "bookmarkCount": count_urls(d.get("bookmarks", [])),
                })
                snapshots[storage_key] = dict(items[-1], bookmarks=d["bookmarks"])
            except Exception:
                pass
    except Exception:
        pass

    state = load_migration_state()
    dismissed = set(state.get("dismissedPairs", []))
    aliases = legacy_aliases(snapshots, dismissed)
    for alias, key in aliases.items():
        migrated = snapshots[key]["migratedFrom"]
        if "ext:" + alias not in migrated:
            migrated.append("ext:" + alias)
    existing_keys.difference_update(aliases)
    items = [item for item in items if item["storageKey"] not in aliases]
    pending = []
    for rev in state.get("pending", []):
        tkey = rev.get("targetStorageKey")
        if tkey not in existing_keys:
            continue
        cands = [
            c for c in (rev.get("candidates") or [])
            if isinstance(c, dict)
            and c.get("storageKey") in existing_keys
            and dismiss_pair_key(tkey, c.get("storageKey")) not in dismissed
        ]
        if cands:
            copy_rev = dict(rev)
            copy_rev["candidates"] = cands
            pending.append(copy_rev)
    return (items, pending, x_accounts) if include_x else (items, pending)

def semantic_snapshot_equal(existing, candidate):
    if not isinstance(existing, dict) or not isinstance(candidate, dict):
        return False
    for key in (
        "schemaVersion",
        "browser",
        "profileId",
        "profileName",
        "accountEmail",
        "accountId",
        "autoSync",
        "extensionVersion",
        "bookmarks",
    ):
        if existing.get(key) != candidate.get(key):
            return False
    return list(existing.get("migratedFrom") or []) == list(candidate.get("migratedFrom") or [])

def review_equal_ignoring_time(a, b):
    if not isinstance(a, dict) or not isinstance(b, dict):
        return False
    return {k: v for k, v in a.items() if k != "updatedAt"} == {
        k: v for k, v in b.items() if k != "updatedAt"
    }

def ingest_payload(data):
    browser = normalize_browser(data.get("browser"))
    profile_id = normalize_profile_id(data.get("profileId"))
    email = str(data.get("accountEmail") or "").strip()
    acc_id = str(data.get("accountId") or "").strip()
    profile = str(data.get("profileName") or "").strip() or (email.split("@")[0] if email else "默认账号")
    now_ms = int(time.time() * 1000)
    synced_at = int(data.get("syncedAt") or now_ms)
    received_at = now_ms
    trigger = str(data.get("trigger") or "").strip().lower()
    is_background_trigger = trigger in ("auto", "startup", "alarm")
    bookmarks = data["bookmarks"]
    ident = resolve_identity(browser, profile_id, acc_id, email, profile)
    target_key = ident["key"]
    target_path = os.path.join(INJECTED_DIR, f"{target_key}.json")

    incoming_migrated = data.get("migratedFrom")
    prior_migrated = []
    if isinstance(incoming_migrated, list):
        for x in incoming_migrated:
            if isinstance(x, str) and x.strip() and x.strip() not in prior_migrated:
                prior_migrated.append(x.strip())

    def make_payload(migrated_list):
        obj = {
            "schemaVersion": 2 if profile_id else 1,
            "browser": browser,
            "profileName": profile,
            "accountEmail": email or None,
            "accountId": acc_id or None,
            "syncedAt": synced_at,
            "receivedAt": received_at,
            "bookmarks": bookmarks,
        }
        if profile_id:
            obj["profileId"] = profile_id
        if isinstance(data.get("extensionVersion"), str) and data.get("extensionVersion").strip():
            obj["extensionVersion"] = data["extensionVersion"].strip()
        if isinstance(data.get("autoSync"), bool):
            obj["autoSync"] = data["autoSync"]
        if migrated_list:
            obj["migratedFrom"] = migrated_list
        return obj

    if not profile_id:
        existing_v1 = None
        if os.path.exists(target_path):
            try:
                with open(target_path, "r", encoding="utf-8") as f:
                    existing_v1 = json.load(f)
            except Exception:
                existing_v1 = None
        payload = make_payload(prior_migrated)
        if is_background_trigger and semantic_snapshot_equal(existing_v1, payload):
            return ident, existing_v1, {"status": "none", "unchanged": True}
        atomic_write_text(target_path, json.dumps(payload, ensure_ascii=False))
        return ident, payload, {"status": "none"}

    target_existed_before = os.path.exists(target_path)
    existing_data = None
    if target_existed_before:
        try:
            with open(target_path, "r", encoding="utf-8") as f:
                existing_data = json.load(f)
            if isinstance(existing_data, dict) and isinstance(existing_data.get("migratedFrom"), list):
                for x in existing_data["migratedFrom"]:
                    if isinstance(x, str) and x.strip() and x.strip() not in prior_migrated:
                        prior_migrated.append(x.strip())
        except Exception:
            pass

    state = load_migration_state()
    dismissed = set(state.get("dismissedPairs", []))
    legacy_all = scan_legacy_snapshots(browser, target_key)
    legacy_active = [x for x in legacy_all if dismiss_pair_key(target_key, x["storageKey"]) not in dismissed]

    action, reason, matched = classify_legacy_matches(
        profile, email, acc_id, legacy_active, target_existed_before
    )

    incoming = make_payload(prior_migrated)
    same_profile = (isinstance(existing_data, dict) and existing_data.get("profileId") == profile_id
                    and same_google_account(existing_data, incoming))
    all_copies = (action == "needs_review"
                  and len({c["accountId"] for c in matched if c["accountId"]}) <= 1
                  and all(covers_snapshot(incoming, c) or
                          (same_profile and same_google_account(incoming, c) and covers_snapshot(existing_data, c))
                          for c in matched))
    if action == "auto_migrate" or all_copies:
        backup_paths = []
        migrated_keys = set()
        for legacy in matched:
            backup_paths.append(ensure_legacy_backup(legacy["storageKey"], legacy["rawText"]))
            if legacy["sourceId"] not in prior_migrated:
                prior_migrated.append(legacy["sourceId"])
            migrated_keys.add(legacy["storageKey"])
        payload = make_payload(prior_migrated)
        atomic_write_text(target_path, json.dumps(payload, ensure_ascii=False))
        for legacy in matched:
            try:
                with open(legacy["filePath"], "r", encoding="utf-8") as f:
                    unchanged = f.read() == legacy["rawText"]
                if unchanged:
                    os.unlink(legacy["filePath"])
            except OSError:
                pass

        next_pending = []
        changed = False
        for rev in state["pending"]:
            if rev.get("targetStorageKey") == target_key:
                changed = True
                continue
            rem = [c for c in (rev.get("candidates") or []) if c.get("storageKey") not in migrated_keys]
            if len(rem) != len(rev.get("candidates") or []):
                changed = True
            if rem:
                r2 = dict(rev)
                r2["candidates"] = rem
                next_pending.append(r2)
        if changed:
            save_migration_state({"schemaVersion": 1, "pending": next_pending, "dismissedPairs": state["dismissedPairs"]})

        return ident, payload, {
            "status": "migrated",
            "migratedFrom": prior_migrated,
            "backupPaths": backup_paths,
        }

    if action == "needs_review" and matched:
        cands_out = []
        backup_paths = []
        for legacy in matched:
            bp = ensure_legacy_backup(legacy["storageKey"], legacy["rawText"])
            backup_paths.append(bp)
            cand_entry = {
                "sourceId": legacy["sourceId"],
                "storageKey": legacy["storageKey"],
                "browser": legacy["browser"],
                "profileName": legacy["profileName"],
                "bookmarkCount": legacy["bookmarkCount"],
                "syncedAt": legacy["syncedAt"],
                "backupPath": bp,
            }
            if legacy["accountEmail"]:
                cand_entry["accountEmail"] = legacy["accountEmail"]
            if legacy["accountId"]:
                cand_entry["accountId"] = legacy["accountId"]
            cands_out.append(cand_entry)

        payload = make_payload(prior_migrated)
        unchanged = is_background_trigger and semantic_snapshot_equal(existing_data, payload)
        if unchanged:
            payload = existing_data
        else:
            atomic_write_text(target_path, json.dumps(payload, ensure_ascii=False))

        now_ms = int(time.time() * 1000)
        review_id = f"mig:{target_key}"
        existing_rev = next((r for r in state["pending"] if r.get("id") == review_id), None)
        review = {
            "id": review_id,
            "browser": browser,
            "targetSourceId": ident["sourceId"],
            "targetStorageKey": target_key,
            "targetProfileId": profile_id,
            "targetProfileName": profile,
            "targetBookmarkCount": count_urls(bookmarks),
            "reason": reason or "legacy_label_ambiguous",
            "candidates": cands_out,
            "createdAt": existing_rev.get("createdAt", now_ms) if isinstance(existing_rev, dict) else now_ms,
            "updatedAt": now_ms,
        }
        if email:
            review["targetAccountEmail"] = email
        if acc_id:
            review["targetAccountId"] = acc_id

        if not review_equal_ignoring_time(existing_rev, review):
            next_pending = [r for r in state["pending"] if r.get("id") != review_id]
            next_pending.append(review)
            save_migration_state({"schemaVersion": 1, "pending": next_pending, "dismissedPairs": state["dismissedPairs"]})

        outcome = {
            "status": "needs_review",
            "reviewId": review_id,
            "reason": review["reason"],
            "candidateSourceIds": [c["sourceId"] for c in cands_out],
            "backupPaths": backup_paths,
        }
        if unchanged:
            outcome["unchanged"] = True
        return ident, payload, outcome

    payload = make_payload(prior_migrated)
    unchanged = is_background_trigger and semantic_snapshot_equal(existing_data, payload)
    if unchanged:
        payload = existing_data
    else:
        atomic_write_text(target_path, json.dumps(payload, ensure_ascii=False))

    existing_idx = next((i for i, r in enumerate(state["pending"]) if r.get("targetStorageKey") == target_key), -1)
    if existing_idx >= 0:
        existing_rev = state["pending"][existing_idx]
        active_keys = {x["storageKey"] for x in legacy_active}
        still_valid = [c for c in (existing_rev.get("candidates") or []) if c.get("storageKey") in active_keys]
        next_pending = list(state["pending"])
        if not still_valid:
            next_pending.pop(existing_idx)
            save_migration_state({"schemaVersion": 1, "pending": next_pending, "dismissedPairs": state["dismissedPairs"]})
        else:
            updated_rev = dict(existing_rev)
            updated_rev["targetProfileName"] = profile
            if email:
                updated_rev["targetAccountEmail"] = email
            else:
                updated_rev.pop("targetAccountEmail", None)
            if acc_id:
                updated_rev["targetAccountId"] = acc_id
            else:
                updated_rev.pop("targetAccountId", None)
            updated_rev["targetBookmarkCount"] = count_urls(bookmarks)
            updated_rev["candidates"] = still_valid
            updated_rev["updatedAt"] = int(time.time() * 1000)
            if not review_equal_ignoring_time(existing_rev, updated_rev):
                next_pending[existing_idx] = updated_rev
                save_migration_state({"schemaVersion": 1, "pending": next_pending, "dismissedPairs": state["dismissedPairs"]})

    return ident, payload, ({"status": "none", "unchanged": True} if unchanged else {"status": "none"})

class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def parse_request(self):
        if not super().parse_request():
            return False
        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        self.extension_origin = None
        if (host not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}")
            or (origin is not None and not re.fullmatch("chrome-extension://[a-p]{32}", origin))):
            self._send_json(403, {"ok": False, "error": "forbidden"})
            return False
        self.extension_origin = origin
        return True

    def _cors(self):
        if self.extension_origin:
            self.send_header("Access-Control-Allow-Origin", self.extension_origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")

    def _send_json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)
        if path == "/health" or path == "/api/health":
            client = (qs.get("client") or [""])[0]
            if client == "extension":
                browser = (qs.get("browser") or [""])[0] or None
                record_connection(browser=browser)
            ext_ver = (qs.get("extVersion") or [""])[0].strip()
            if ext_ver:
                record_ext_runtime(ext_ver, (qs.get("browser") or [""])[0] or None)
            bridge_cfg = load_bridge_config()
            with STORAGE_LOCK:
                accs, pending, x_accounts = list_accounts_and_migrations(include_x=True)
            disc = load_disconnected()
            accs = [a for a in accs if not any(matches_disconnected(r, a.get("sourceId", ""), str(a.get("browser", "")).lower(), a.get("accountEmail", ""), a.get("accountId", "")) for r in disc)]
            self._send_json(200, {
                "ok": True,
                "app": "zbin-chrom",
                "port": PORT,
                "locale": bridge_cfg.get("locale") or "zh-CN",
                "desktopVersion": bridge_cfg.get("desktopVersion") or "0.1.0",
                "diskExtensionVersion": bridge_cfg.get("diskExtensionVersion") or "",
                "minExtensionVersion": bridge_cfg.get("minExtensionVersion") or "0.2.0",
                "accountsCount": len(accs),
                "accounts": accs,
                "disconnectedSources": disc,
                "xBookmarks": True, "xIncremental": True,
                "xAccounts": x_accounts,
                "pendingMigrationsCount": len(pending),
                "pendingMigrations": pending,
            })
            return
        if path.startswith("/api/x-index/"):
            handle = path.split("/")[-1].lower()
            if not valid_handle(handle):
                self._send_json(400, {"ok": False, "error": "invalid_handle"})
                return
            try:
                with X_WRITE_LOCK:
                    posts, latest = read_x_history(os.path.join(INJECTED_DIR, "x_" + handle + ".json"), handle)
                signatures = {key: fnv1a_utf8(json.dumps([v["author"], v["publishedAt"], v["text"]],
                              ensure_ascii=False, separators=(",", ":"))) for key, v in posts.items()}
                self._send_json(200, {"ok": True, "signatures": signatures, "syncedAt": latest.get("syncedAt", 0)})
            except (InvalidSnapshot, OSError):
                self._send_json(409, {"ok": False, "error": "invalid_snapshot"})
            return
        if path == "/api/accounts":
            with STORAGE_LOCK:
                accs, pending = list_accounts_and_migrations()
            disc = load_disconnected()
            accs = [a for a in accs if not any(matches_disconnected(r, a.get("sourceId", ""), str(a.get("browser", "")).lower(), a.get("accountEmail", ""), a.get("accountId", "")) for r in disc)]
            self._send_json(200, {
                "ok": True,
                "accounts": accs,
                "disconnectedSources": disc,
                "pendingMigrationsCount": len(pending),
                "pendingMigrations": pending,
            })
            return
        self._send_json(404, {"ok": False, "error": "not_found"})

    def do_POST(self):
        parsed = urlparse(self.path)
        req_path = parsed.path
        if req_path == "/api/connect":
            browser = None
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if 0 < length <= 4096:
                    raw = self.rfile.read(length)
                    body = json.loads(raw.decode("utf-8"))
                    if isinstance(body, dict) and isinstance(body.get("browser"), str):
                        browser = body["browser"]
            except Exception:
                pass
            record_connection(browser=browser)
            self._send_json(200, {"ok": True, "connected": True})
            return
        if req_path not in ("/api/inject", "/api/v2/inject", "/api/x-bookmarks"):
            self._send_json(404, {"ok": False, "error": "not_found"})
            return
        if self.headers.get_content_type() != "application/json":
            self._send_json(415, {"ok": False, "error": "json_required"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BYTES:
            self._send_json(400, {"ok": False, "error": "invalid_length"})
            return
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception as e:
            self._send_json(400, {"ok": False, "error": f"bad_json: {e}"})
            return
        if not isinstance(data, dict) or not isinstance(data.get("bookmarks"), list):
            self._send_json(400, {"ok": False, "error": "missing_bookmarks"})
            return

        browser = str(data.get("browser", "chrome" if req_path == "/api/inject" else "")).lower()
        if browser not in BROWSERS:
            self._send_json(400, {"ok": False, "error": "invalid_browser"})
            return
        if req_path == "/api/x-bookmarks":
            try:
                result = merge_x_bookmarks(data, browser)
            except ValueError:
                self._send_json(400, {"ok": False, "error": "invalid_x_bookmarks"})
            except InvalidSnapshot:
                self._send_json(409, {"ok": False, "error": "invalid_snapshot"})
            except OverflowError:
                self._send_json(413, {"ok": False, "error": "snapshot_too_large"})
            except OSError:
                self._send_json(500, {"ok": False, "error": "snapshot_write_failed"})
            else:
                self._send_json(200, result)
            return

        if (req_path == "/api/v2/inject" or data.get("schemaVersion") == 2) and not normalize_profile_id(data.get("profileId")):
            self._send_json(400, {"ok": False, "error": "missing_profile_id"})
            return

        try:
            with STORAGE_LOCK:
                _p_browser = normalize_browser(data.get("browser"))
                _p_profile_id = normalize_profile_id(data.get("profileId"))
                _p_email = str(data.get("accountEmail") or "").strip()
                _p_acc_id = str(data.get("accountId") or "").strip()
                _p_profile = str(data.get("profileName") or "").strip() or (_p_email.split("@")[0] if _p_email else "默认账号")
                _p_ident = resolve_identity(_p_browser, _p_profile_id, _p_acc_id, _p_email, _p_profile)
                _manual_reconnect = data.get("manualReconnect") is True
                _disc_records = load_disconnected()
                _was_disconnected = any(matches_disconnected(r, _p_ident["sourceId"], _p_browser, _p_email, _p_acc_id) for r in _disc_records)
                if _was_disconnected and not _manual_reconnect:
                    self._send_json(409, {
                        "ok": False,
                        "disconnected": True,
                        "error": "source_disconnected",
                        "sourceId": _p_ident["sourceId"],
                    })
                    return
                if _was_disconnected and _manual_reconnect:
                    save_disconnected([r for r in _disc_records if not matches_disconnected(r, _p_ident["sourceId"], _p_browser, _p_email, _p_acc_id)])
                ident, payload, migration = ingest_payload(data)
                accs, pending = list_accounts_and_migrations()
        except OSError:
            self._send_json(500, {"ok": False, "error": "snapshot_write_failed"})
            return

        is_unchanged = bool(migration.pop("unchanged", False))
        cnt = count_urls(payload["bookmarks"])
        if is_unchanged:
            record_connection(browser=browser)
        else:
            record_connection(browser=browser, injected_count=cnt, source_id=ident["sourceId"])
        if payload.get("extensionVersion"):
            record_ext_runtime(payload["extensionVersion"], browser)
        self._send_json(200, {
            "ok": True,
            "sourceId": ident["sourceId"],
            "storageKey": ident["key"],
            "profileId": ident["profileId"] or None,
            "identityKind": ident["kind"],
            "accountLabel": payload.get("accountEmail") or payload.get("profileName"),
            "bookmarkCount": cnt,
            "accountsCount": len(accs),
            "pendingMigrationsCount": len(pending),
            "migration": migration,
            "reconnected": bool(_was_disconnected and _manual_reconnect),
            "unchanged": is_unchanged,
            "syncedAt": payload.get("syncedAt"),
            "receivedAt": payload.get("receivedAt") or payload.get("syncedAt"),
        })

class ReusableServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

if "--no-serve" not in sys.argv[3:] and os.environ.get("ZBIN_BRIDGE_LIBRARY_ONLY") != "1":
    try:
        srv = ReusableServer(("127.0.0.1", PORT), Handler)
        PORT = srv.server_port
    except OSError as e:
        print(json.dumps({"status": "port_in_use", "error": str(e)}), flush=True)
        sys.exit(0)

    def handle_stop(signum, frame):
        sys.exit(0)

    signal.signal(signal.SIGTERM, handle_stop)
    signal.signal(signal.SIGINT, handle_stop)
    print(json.dumps({"status": "listening", "port": PORT}), flush=True)
    srv.serve_forever()
`.trim();

export function isValidBridgeHealthPayload(
  data: unknown,
  expectedPort = BRIDGE_PORT,
): data is { ok: true; app: string; port?: number; accountsCount?: number } {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  if (obj.ok !== true) return false;
  if (obj.app !== BRIDGE_APP_ID) return false;
  if (obj.port !== undefined && obj.port !== expectedPort) return false;
  return true;
}

const BRIDGE_HEALTH_PROBE_SCRIPT = `
import json, sys, urllib.error, urllib.request
url = sys.argv[1]
timeout = float(sys.argv[2])
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
try:
    with opener.open(url, timeout=timeout) as resp:
        body = resp.read().decode("utf-8", errors="replace")
        print(json.dumps({"ok": True, "status": resp.status, "body": body}), flush=True)
except urllib.error.HTTPError as e:
    print(json.dumps({"ok": False, "reason": f"http_{e.code}"}), flush=True)
except Exception as e:
    print(json.dumps({"ok": False, "reason": str(e)}), flush=True)
`.trim();

export async function probeBridgeHealth(
  port = BRIDGE_PORT,
  timeoutMs = 1500,
): Promise<BridgeHealthProbeResult> {
  const checkedAt = Date.now();
  const healthUrl = `http://${BRIDGE_HOST}:${port}/health`;
  const timeoutSec = Math.max(0.2, timeoutMs / 1000).toFixed(2);

  return await new Promise<BridgeHealthProbeResult>((resolve) => {
    let settled = false;
    let out = "";
    let child: ChildProcess | null = null;
    const finish = (result: BridgeHealthProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child?.kill();
      } catch {
        // Ignore
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, checkedAt: Date.now(), reason: "health_timeout" });
    }, timeoutMs + 500);

    try {
      child = process.spawn(
        "python3",
        ["-c", BRIDGE_HEALTH_PROBE_SCRIPT, healthUrl, timeoutSec],
        { lines: true },
      );
      child.on("stdout", (line) => {
        out += line;
      });
      child.on("exit", () => {
        const ts = Date.now();
        const trimmed = out.trim();
        if (!trimmed) {
          finish({ ok: false, checkedAt: ts, reason: "no_response" });
          return;
        }
        try {
          const envelope = JSON.parse(trimmed) as {
            ok?: boolean;
            status?: number;
            body?: string;
            reason?: string;
          };
          if (!envelope.ok || envelope.status !== 200 || typeof envelope.body !== "string") {
            finish({
              ok: false,
              checkedAt: ts,
              reason: envelope.reason ?? `http_${envelope.status ?? "error"}`,
            });
            return;
          }
          const payload: unknown = JSON.parse(envelope.body);
          if (!isValidBridgeHealthPayload(payload, port)) {
            finish({ ok: false, checkedAt: ts, reason: "unexpected_service" });
            return;
          }
          finish({
            ok: true,
            checkedAt: ts,
            accountsCount:
              typeof payload.accountsCount === "number" ? payload.accountsCount : undefined,
          });
        } catch {
          finish({ ok: false, checkedAt: ts, reason: "invalid_health_payload" });
        }
      });
    } catch (err) {
      finish({
        ok: false,
        checkedAt,
        reason: err instanceof Error ? err.message : "probe_spawn_failed",
      });
    }
  });
}

export interface BridgeSpawnLike {
  on(event: "stdout" | "stderr", listener: (line: string) => void): unknown;
  on(event: "exit", listener: (result: { code: number | null; signal?: string | null }) => void): unknown;
  kill(): void;
}

export interface StartLocalBridgeDeps {
  port?: number;
  startupTimeoutMs?: number;
  mkdir?: (path: string) => Promise<unknown>;
  spawn?: (
    command: string,
    args: string[],
    options: { cwd: string; lines: true },
  ) => BridgeSpawnLike;
  probeHealth?: (port: number) => Promise<BridgeHealthProbeResult>;
}

let _bridgeChild: BridgeSpawnLike | null = null;
let _bridgeRunId = 0;
let _bridgeStartupTimer: ReturnType<typeof setTimeout> | undefined;
let _bridgeStopping = false;
let _bridgeDiagnostics: BridgeDiagnostics = {
  status: "stopped",
  port: BRIDGE_PORT,
  endpoint: BRIDGE_URL,
  checkedAt: null,
};

export function getBridgeDiagnostics(): BridgeDiagnostics {
  return { ..._bridgeDiagnostics };
}

function clearBridgeStartupTimer(): void {
  if (_bridgeStartupTimer !== undefined) {
    clearTimeout(_bridgeStartupTimer);
    _bridgeStartupTimer = undefined;
  }
}

/**
 * Starts the loopback-only local HTTP sync bridge and reports `"ready"` ONLY
 * after a real `/health` check verifies this app's receiver is responding.
 */
export async function startLocalBridge(
  onStatusChange?: (status: BridgeStatus, diagnostics: BridgeDiagnostics) => void,
  dataDirOverride?: string | null,
  deps: StartLocalBridgeDeps = {},
): Promise<boolean> {
  const port = deps.port ?? BRIDGE_PORT;
  const endpoint = `http://${BRIDGE_HOST}:${port}`;
  const startupTimeoutMs = deps.startupTimeoutMs ?? 5000;
  const probe = deps.probeHealth ?? ((p: number) => probeBridgeHealth(p));
  const mkdir = deps.mkdir ?? ((p: string) => fs.mkdir(p, { recursive: true }));
  const spawnFn: (
    command: string,
    args: string[],
    options: { cwd: string; lines: true },
  ) => BridgeSpawnLike =
    deps.spawn ??
    ((cmd: string, args: string[], options: { cwd: string; lines: true }) =>
      process.spawn(cmd, args, options) as unknown as BridgeSpawnLike);

  const emit = (status: BridgeStatus, checkedAt: number | null, reason?: string) => {
    const diag: BridgeDiagnostics = {
      status,
      port,
      endpoint,
      checkedAt,
      ...(reason ? { reason } : {}),
    };
    _bridgeDiagnostics = diag;
    onStatusChange?.(status, diag);
  };

  if (_bridgeChild) {
    const activeRun = _bridgeRunId;
    const res = await probe(port);
    if (activeRun !== _bridgeRunId) return false;
    if (res.ok) {
      emit("ready", res.checkedAt);
      return true;
    }
    emit("unavailable", res.checkedAt, res.reason ?? "health_check_failed");
    return false;
  }

  const injectedDir = resolveInjectedDir(dataDirOverride);
  if (!injectedDir) {
    emit("unavailable", Date.now(), "no_data_dir");
    return false;
  }
  const connectionFile = resolveExtensionConnectionPath(dataDirOverride);
  const disconnectedFile = resolveDisconnectedFile(dataDirOverride);

  const runId = ++_bridgeRunId;
  _bridgeStopping = false;
  clearBridgeStartupTimer();
  emit("starting", null);

  let portInUse = false;
  let verifiedReady = false;
  let verifying = false;

  const verifyHealth = async (fallbackReason: string) => {
    if (verifying || runId !== _bridgeRunId) return false;
    verifying = true;
    clearBridgeStartupTimer();
    const res = await probe(port);
    verifying = false;
    if (runId !== _bridgeRunId) return false;
    if (res.ok) {
      verifiedReady = true;
      emit("ready", res.checkedAt);
      return true;
    }
    verifiedReady = false;
    emit(
      "unavailable",
      res.checkedAt,
      fallbackReason === "port_occupied"
        ? res.reason === "unexpected_service"
          ? "port_occupied"
          : (res.reason ?? "port_occupied")
        : (res.reason ?? fallbackReason),
    );
    return false;
  };

  try {
    await mkdir(injectedDir);
    if (connectionFile) {
      await mkdir(dirname(connectionFile));
    }
    if (runId !== _bridgeRunId) return false;

    const args = ["-c", BRIDGE_PYTHON_SCRIPT, injectedDir, String(port)];
    if (disconnectedFile) args.push(disconnectedFile);
    if (connectionFile) args.push(connectionFile);
    const child = spawnFn("python3", args, { cwd: injectedDir, lines: true });
    _bridgeChild = child;

    _bridgeStartupTimer = setTimeout(() => {
      if (runId !== _bridgeRunId || verifiedReady || verifying) return;
      emit("unavailable", Date.now(), "startup_timeout");
    }, startupTimeoutMs);

    child.on("stdout", (line) => {
      if (runId !== _bridgeRunId) return;
      if (line.includes('"port_in_use"')) {
        portInUse = true;
        void verifyHealth("port_occupied");
      } else if (line.includes('"listening"')) {
        void verifyHealth("health_check_failed");
      }
    });
    child.on("exit", () => {
      clearBridgeStartupTimer();
      if (_bridgeChild === child) {
        _bridgeChild = null;
      }
      if (runId !== _bridgeRunId) return;
      if (_bridgeStopping) {
        emit("stopped", Date.now());
        return;
      }
      if (portInUse) {
        if (!verifiedReady && !verifying) {
          void verifyHealth("port_occupied");
        }
        return;
      }
      emit("stopped", Date.now(), verifiedReady ? undefined : "exited_before_ready");
    });

    return true;
  } catch (err) {
    clearBridgeStartupTimer();
    emit("unavailable", Date.now(), err instanceof Error ? err.message : "spawn_failed");
    return false;
  }
}

export function stopLocalBridge(): void {
  _bridgeRunId += 1;
  _bridgeStopping = true;
  clearBridgeStartupTimer();
  if (_bridgeChild) {
    try {
      _bridgeChild.kill();
    } catch {
      // Ignore already exited process
    }
    _bridgeChild = null;
  }
  _bridgeDiagnostics = {
    status: "stopped",
    port: BRIDGE_PORT,
    endpoint: BRIDGE_URL,
    checkedAt: Date.now(),
  };
}

import type { AutoTagRule, Collection } from "./rules";
import type {
  BrowserKind,
  Source,
  SourceIdentityKind,
  SourceOrigin,
  UserData,
  UserItemMeta,
} from "./types";

export const BACKUP_SCHEMA_VERSION = 1 as const;

export type BackupKind =
  | "manual"
  | "rule-organize"
  | "ai-organize"
  | "pre-restore"
  | "legacy";

const VALID_BACKUP_KINDS: ReadonlySet<string> = new Set<BackupKind>([
  "manual",
  "rule-organize",
  "ai-organize",
  "pre-restore",
  "legacy",
]);

const VALID_BROWSERS: ReadonlySet<string> = new Set<BrowserKind>([
  "chrome",
  "edge",
  "brave",
  "arc",
  "vivaldi",
  "chromium",
]);

const VALID_ORIGINS: ReadonlySet<string> = new Set<SourceOrigin>([
  "local",
  "extension",
  "imported",
]);

const VALID_IDENTITY_KINDS: ReadonlySet<string> = new Set<SourceIdentityKind>([
  "profile",
  "account_id",
  "account_email",
  "legacy_label",
]);

export interface BackupPayload {
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  exportedAt: number;
  kind?: BackupKind;
  label?: string;
  sources: Source[];
  userData: UserData;
  collections: Collection[];
  rules: AutoTagRule[];
}

export interface BackupExportInput {
  sources?: readonly Source[];
  userData?: UserData;
  collections?: readonly Collection[];
  rules?: readonly AutoTagRule[];
  exportedAt?: number;
  kind?: BackupKind;
  label?: string;
}

export interface BackupSourceDisclosure {
  id: string;
  browser: BrowserKind;
  name: string;
  account?: string;
  profileDir: string;
  bookmarksPath: string;
}

export interface BackupExportPreview {
  metadataRecordCount: number;
  starredCount: number;
  notedCount: number;
  taggedCount: number;
  customTitleCount: number;
  hiddenCount: number;
  sourceCount: number;
  accounts: string[];
  paths: string[];
  sources: BackupSourceDisclosure[];
  containsSensitiveSourceInfo: boolean;
}

export interface MetadataMatchReport {
  totalCount: number;
  matchedCount: number;
  pendingCount: number;
  matchedIds: string[];
  pendingIds: string[];
  starredCount: number;
  notedCount: number;
  taggedCount: number;
  customTitleCount: number;
  hiddenCount: number;
}

/**
 * Returns true when a `UserItemMeta` entry holds at least one active piece of
 * user organization metadata (star, hidden flag, note, custom title, or tag).
 */
export function hasMeaningfulUserMeta(meta: UserItemMeta | undefined): boolean {
  if (!meta) return false;
  if (meta.starred === true) return true;
  if (meta.hidden === true) return true;
  if (typeof meta.note === "string" && meta.note.trim().length > 0) return true;
  if (typeof meta.title === "string" && meta.title.trim().length > 0) return true;
  if (Array.isArray(meta.tags) && meta.tags.some((tag) => tag.trim().length > 0)) {
    return true;
  }
  return false;
}

/**
 * Inspects what a JSON metadata backup will contain prior to export,
 * including exact metadata counts and any source account / local path descriptors.
 */
export function inspectBackupExport(
  input: BackupExportInput,
): BackupExportPreview {
  let metadataRecordCount = 0;
  let starredCount = 0;
  let notedCount = 0;
  let taggedCount = 0;
  let customTitleCount = 0;
  let hiddenCount = 0;

  for (const meta of Object.values(input.userData ?? {})) {
    if (!hasMeaningfulUserMeta(meta)) continue;
    metadataRecordCount += 1;
    if (meta.starred === true) starredCount += 1;
    if (typeof meta.note === "string" && meta.note.trim().length > 0) {
      notedCount += 1;
    }
    if (Array.isArray(meta.tags) && meta.tags.some((t) => t.trim().length > 0)) {
      taggedCount += 1;
    }
    if (typeof meta.title === "string" && meta.title.trim().length > 0) {
      customTitleCount += 1;
    }
    if (meta.hidden === true) hiddenCount += 1;
  }

  const accounts: string[] = [];
  const seenAccounts = new Set<string>();
  const paths: string[] = [];
  const seenPaths = new Set<string>();
  const sources: BackupSourceDisclosure[] = [];

  for (const src of input.sources ?? []) {
    const account = src.account?.trim() || undefined;
    const bookmarksPath = src.bookmarksPath.trim();
    if (account && !seenAccounts.has(account)) {
      seenAccounts.add(account);
      accounts.push(account);
    }
    if (bookmarksPath && !seenPaths.has(bookmarksPath)) {
      seenPaths.add(bookmarksPath);
      paths.push(bookmarksPath);
    }
    sources.push({
      id: src.id,
      browser: src.browser,
      name: src.name,
      ...(account ? { account } : {}),
      profileDir: src.profileDir,
      bookmarksPath: src.bookmarksPath,
    });
  }

  return {
    metadataRecordCount,
    starredCount,
    notedCount,
    taggedCount,
    customTitleCount,
    hiddenCount,
    sourceCount: sources.length,
    accounts,
    paths,
    sources,
    containsSensitiveSourceInfo: accounts.length > 0 || paths.length > 0,
  };
}

/**
 * Compares imported or stored `UserData` against the canonical bookmark IDs
 * currently loaded in the library, reporting exact matched vs pending counts.
 */
export function analyzeMetadataMatch(
  userData: UserData,
  libraryItemIds: ReadonlySet<string>,
): MetadataMatchReport {
  const matchedIds: string[] = [];
  const pendingIds: string[] = [];
  let starredCount = 0;
  let notedCount = 0;
  let taggedCount = 0;
  let customTitleCount = 0;
  let hiddenCount = 0;

  for (const [id, meta] of Object.entries(userData)) {
    if (!hasMeaningfulUserMeta(meta)) continue;
    if (meta.starred === true) starredCount += 1;
    if (typeof meta.note === "string" && meta.note.trim().length > 0) {
      notedCount += 1;
    }
    if (Array.isArray(meta.tags) && meta.tags.some((t) => t.trim().length > 0)) {
      taggedCount += 1;
    }
    if (typeof meta.title === "string" && meta.title.trim().length > 0) {
      customTitleCount += 1;
    }
    if (meta.hidden === true) hiddenCount += 1;

    if (libraryItemIds.has(id)) {
      matchedIds.push(id);
    } else {
      pendingIds.push(id);
    }
  }

  return {
    totalCount: matchedIds.length + pendingIds.length,
    matchedCount: matchedIds.length,
    pendingCount: pendingIds.length,
    matchedIds,
    pendingIds,
    starredCount,
    notedCount,
    taggedCount,
    customTitleCount,
    hiddenCount,
  };
}

export class BackupParseError extends Error {
  readonly code = "E_BACKUP_PARSE" as const;

  constructor(message: string) {
    super(message);
    this.name = "BackupParseError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function dedupeTags(tags: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function cloneUserMeta(meta: UserItemMeta): UserItemMeta {
  const out: UserItemMeta = {};
  if (meta.xTranslations) out.xTranslations = { ...meta.xTranslations };
  if (meta.xTitles) out.xTitles = { ...meta.xTitles };
  if (meta.xSummaries) out.xSummaries = { ...meta.xSummaries };
  if (meta.xTaggedHashes) out.xTaggedHashes = [...meta.xTaggedHashes];
  if (meta.xManualTitleHashes) out.xManualTitleHashes = [...meta.xManualTitleHashes];
  if (meta.xManualSummaryHashes) out.xManualSummaryHashes = [...meta.xManualSummaryHashes];
  if (meta.tags !== undefined) {
    out.tags = dedupeTags(meta.tags);
  }
  if (meta.summary !== undefined) {
    out.summary = meta.summary;
  }
  if (meta.note !== undefined) {
    out.note = meta.note;
  }
  if (meta.summaryManual !== undefined) {
    out.summaryManual = meta.summaryManual;
  }
  if (meta.starred !== undefined) {
    out.starred = meta.starred;
  }
  if (meta.title !== undefined) {
    out.title = meta.title;
  }
  if (meta.titleManual !== undefined) {
    out.titleManual = meta.titleManual;
  }
  if (meta.hidden !== undefined) {
    out.hidden = meta.hidden;
  }
  return out;
}

export function cloneUserData(userData: UserData): UserData {
  const out: UserData = {};
  for (const [id, meta] of Object.entries(userData)) {
    out[id] = cloneUserMeta(meta);
  }
  return out;
}

function validateSource(raw: unknown, index: number): Source {
  if (!isPlainObject(raw)) {
    throw new BackupParseError(`Invalid source at index ${index}: expected object`);
  }
  if (typeof raw.id !== "string" || !raw.id.trim()) {
    throw new BackupParseError(`Invalid source at index ${index}: missing id`);
  }
  if (typeof raw.browser !== "string" || !VALID_BROWSERS.has(raw.browser)) {
    throw new BackupParseError(
      `Invalid source at index ${index}: unsupported browser "${String(raw.browser)}"`,
    );
  }
  if (typeof raw.profileDir !== "string") {
    throw new BackupParseError(
      `Invalid source at index ${index}: missing profileDir`,
    );
  }
  if (typeof raw.name !== "string") {
    throw new BackupParseError(`Invalid source at index ${index}: missing name`);
  }
  if (typeof raw.bookmarksPath !== "string") {
    throw new BackupParseError(
      `Invalid source at index ${index}: missing bookmarksPath`,
    );
  }
  if (typeof raw.enabled !== "boolean") {
    throw new BackupParseError(
      `Invalid source at index ${index}: enabled must be boolean`,
    );
  }
  if (raw.account !== undefined && typeof raw.account !== "string") {
    throw new BackupParseError(
      `Invalid source at index ${index}: account must be string`,
    );
  }
  if (raw.profileId !== undefined && typeof raw.profileId !== "string") {
    throw new BackupParseError(
      `Invalid source at index ${index}: profileId must be string`,
    );
  }
  if (raw.accountId !== undefined && typeof raw.accountId !== "string") {
    throw new BackupParseError(
      `Invalid source at index ${index}: accountId must be string`,
    );
  }
  if (
    raw.identityKind !== undefined &&
    (typeof raw.identityKind !== "string" || !VALID_IDENTITY_KINDS.has(raw.identityKind))
  ) {
    throw new BackupParseError(
      `Invalid source at index ${index}: unsupported identityKind "${String(raw.identityKind)}"`,
    );
  }
  if (
    raw.origin !== undefined &&
    (typeof raw.origin !== "string" || !VALID_ORIGINS.has(raw.origin))
  ) {
    throw new BackupParseError(
      `Invalid source at index ${index}: unsupported origin "${String(raw.origin)}"`,
    );
  }
  if (
    raw.migratedFrom !== undefined &&
    (!Array.isArray(raw.migratedFrom) ||
      !raw.migratedFrom.every((entry) => typeof entry === "string"))
  ) {
    throw new BackupParseError(
      `Invalid source at index ${index}: migratedFrom must be string[]`,
    );
  }
  for (const field of ["syncedAt", "receivedAt", "importedAt", "lastReadAt", "lastSyncedAt", "mtimeMs"] as const) {
    if (
      raw[field] !== undefined &&
      (typeof raw[field] !== "number" || !Number.isFinite(raw[field]))
    ) {
      throw new BackupParseError(
        `Invalid source at index ${index}: ${field} must be a finite number`,
      );
    }
  }

  const source: Source = {
    id: raw.id,
    browser: raw.browser as BrowserKind,
    profileDir: raw.profileDir,
    name: raw.name,
    bookmarksPath: raw.bookmarksPath,
    enabled: raw.enabled,
  };
  if (raw.origin === "x" || raw.origin === "extension" || raw.origin === "imported" || raw.origin === "local") {
    source.origin = raw.origin;
  }
  if (raw.account !== undefined) source.account = raw.account;
  if (raw.profileId !== undefined) source.profileId = raw.profileId;
  if (raw.accountId !== undefined) source.accountId = raw.accountId;
  if (raw.identityKind !== undefined) {
    source.identityKind = raw.identityKind as SourceIdentityKind;
  }
  if (raw.origin !== undefined) source.origin = raw.origin as SourceOrigin;
  if (raw.migratedFrom !== undefined) source.migratedFrom = [...raw.migratedFrom];
  if (typeof raw.syncedAt === "number") source.syncedAt = raw.syncedAt;
  if (typeof raw.receivedAt === "number") source.receivedAt = raw.receivedAt;
  if (typeof raw.importedAt === "number") source.importedAt = raw.importedAt;
  if (typeof raw.lastReadAt === "number") source.lastReadAt = raw.lastReadAt;
  if (typeof raw.lastSyncedAt === "number") source.lastSyncedAt = raw.lastSyncedAt;
  if (typeof raw.mtimeMs === "number") source.mtimeMs = raw.mtimeMs;
  return source;
}

function validateUserData(raw: unknown): UserData {
  if (!isPlainObject(raw)) {
    throw new BackupParseError("Invalid backup: userData must be an object");
  }
  const out: UserData = {};
  for (const [id, entry] of Object.entries(raw)) {
    if (!isPlainObject(entry)) {
      throw new BackupParseError(
        `Invalid userData entry for "${id}": expected object`,
      );
    }
    const meta: UserItemMeta = {};
    if (Array.isArray(entry.xTaggedHashes)) {
      meta.xTaggedHashes = entry.xTaggedHashes.filter(h => typeof h === "string" && /^[0-9a-f]{8}$/.test(h));
    }
    if (Array.isArray(entry.xManualTitleHashes)) {
      meta.xManualTitleHashes = entry.xManualTitleHashes.filter(h => typeof h === "string" && /^[0-9a-f]{8}$/.test(h));
    }
    if (Array.isArray(entry.xManualSummaryHashes)) {
      meta.xManualSummaryHashes = entry.xManualSummaryHashes.filter(h => typeof h === "string" && /^[0-9a-f]{8}$/.test(h));
    }
    for (const field of ["xTranslations", "xTitles", "xSummaries"] as const) {
      const values = entry[field];
      if (!isPlainObject(values)) continue;
      const valid: Record<string, string> = {};
      for (const [key, value] of Object.entries(values)) {
        if (/^[0-9a-f]{8}$/.test(key) && typeof value === "string") valid[key] = value;
      }
      meta[field] = valid;
    }
    if (entry.tags !== undefined) {
      if (
        !Array.isArray(entry.tags) ||
        !entry.tags.every((t) => typeof t === "string")
      ) {
        throw new BackupParseError(
          `Invalid userData entry for "${id}": tags must be string[]`,
        );
      }
      meta.tags = dedupeTags(entry.tags);
    }
    if (entry.summary !== undefined) {
      if (typeof entry.summary !== "string") {
        throw new BackupParseError(
          `Invalid userData entry for "${id}": summary must be string`,
        );
      }
      meta.summary = entry.summary;
    }
    if (entry.note !== undefined) {
      if (typeof entry.note !== "string") {
        throw new BackupParseError(
          `Invalid userData entry for "${id}": note must be string`,
        );
      }
      meta.note = entry.note;
    }
    if (entry.summaryManual !== undefined) {
      if (typeof entry.summaryManual !== "boolean") {
        throw new BackupParseError(
          `Invalid userData entry for "${id}": summaryManual must be boolean`,
        );
      }
      meta.summaryManual = entry.summaryManual;
    }
    if (entry.starred !== undefined) {
      if (typeof entry.starred !== "boolean") {
        throw new BackupParseError(
          `Invalid userData entry for "${id}": starred must be boolean`,
        );
      }
      meta.starred = entry.starred;
    }
    if (entry.title !== undefined) {
      if (typeof entry.title !== "string") {
        throw new BackupParseError(
          `Invalid userData entry for "${id}": title must be string`,
        );
      }
      meta.title = entry.title;
    }
    if (entry.titleManual !== undefined) {
      if (typeof entry.titleManual !== "boolean") {
        throw new BackupParseError(
          `Invalid userData entry for "${id}": titleManual must be boolean`,
        );
      }
      meta.titleManual = entry.titleManual;
    }
    if (entry.hidden !== undefined) {
      if (typeof entry.hidden !== "boolean") {
        throw new BackupParseError(
          `Invalid userData entry for "${id}": hidden must be boolean`,
        );
      }
      meta.hidden = entry.hidden;
    }
    out[id] = meta;
  }
  return out;
}

function validateCollection(raw: unknown, index: number): Collection {
  if (!isPlainObject(raw)) {
    throw new BackupParseError(
      `Invalid collection at index ${index}: expected object`,
    );
  }
  if (typeof raw.id !== "string" || !raw.id.trim()) {
    throw new BackupParseError(
      `Invalid collection at index ${index}: missing id`,
    );
  }
  if (typeof raw.name !== "string" || !raw.name.trim()) {
    throw new BackupParseError(
      `Invalid collection at index ${index}: missing name`,
    );
  }
  if (
    !Array.isArray(raw.itemIds) ||
    !raw.itemIds.every((id) => typeof id === "string")
  ) {
    throw new BackupParseError(
      `Invalid collection at index ${index}: itemIds must be string[]`,
    );
  }
  if (typeof raw.createdAt !== "number" || !Number.isFinite(raw.createdAt)) {
    throw new BackupParseError(
      `Invalid collection at index ${index}: createdAt must be a finite number`,
    );
  }
  if (raw.parentId !== undefined && typeof raw.parentId !== "string") {
    throw new BackupParseError(
      `Invalid collection at index ${index}: parentId must be string`,
    );
  }

  const col: Collection = {
    id: raw.id,
    name: raw.name,
    itemIds: [...raw.itemIds],
    createdAt: raw.createdAt,
  };
  if (raw.parentId !== undefined) col.parentId = raw.parentId;
  return col;
}

function validateRule(raw: unknown, index: number): AutoTagRule {
  if (!isPlainObject(raw)) {
    throw new BackupParseError(`Invalid rule at index ${index}: expected object`);
  }
  if (typeof raw.id !== "string" || !raw.id.trim()) {
    throw new BackupParseError(`Invalid rule at index ${index}: missing id`);
  }
  if (typeof raw.name !== "string") {
    throw new BackupParseError(`Invalid rule at index ${index}: missing name`);
  }
  if (typeof raw.enabled !== "boolean") {
    throw new BackupParseError(
      `Invalid rule at index ${index}: enabled must be boolean`,
    );
  }
  if (!isPlainObject(raw.match)) {
    throw new BackupParseError(
      `Invalid rule at index ${index}: match must be an object`,
    );
  }
  if (
    !Array.isArray(raw.addTags) ||
    !raw.addTags.every((t) => typeof t === "string")
  ) {
    throw new BackupParseError(
      `Invalid rule at index ${index}: addTags must be string[]`,
    );
  }

  const match: AutoTagRule["match"] = {};
  if (raw.match.host !== undefined) {
    if (typeof raw.match.host !== "string") {
      throw new BackupParseError(
        `Invalid rule at index ${index}: match.host must be string`,
      );
    }
    match.host = raw.match.host;
  }
  if (raw.match.pathIncludes !== undefined) {
    if (typeof raw.match.pathIncludes !== "string") {
      throw new BackupParseError(
        `Invalid rule at index ${index}: match.pathIncludes must be string`,
      );
    }
    match.pathIncludes = raw.match.pathIncludes;
  }
  if (raw.match.titleIncludes !== undefined) {
    if (typeof raw.match.titleIncludes !== "string") {
      throw new BackupParseError(
        `Invalid rule at index ${index}: match.titleIncludes must be string`,
      );
    }
    match.titleIncludes = raw.match.titleIncludes;
  }
  if (raw.match.sourceBrowser !== undefined) {
    if (
      typeof raw.match.sourceBrowser !== "string" ||
      !VALID_BROWSERS.has(raw.match.sourceBrowser)
    ) {
      throw new BackupParseError(
        `Invalid rule at index ${index}: unsupported match.sourceBrowser "${String(raw.match.sourceBrowser)}"`,
      );
    }
    match.sourceBrowser = raw.match.sourceBrowser as BrowserKind;
  }

  return {
    id: raw.id,
    name: raw.name,
    enabled: raw.enabled,
    match,
    addTags: dedupeTags(raw.addTags),
  };
}

/**
 * Serializes local organization metadata (`userData`), source descriptors (`sources`),
 * collections, and auto-tag rules into a versioned JSON metadata backup string (`schemaVersion: 1`).
 * Note: bookmark URLs and browser folder trees are NOT stored in this file.
 */
export function exportBackupJson(input: BackupExportInput): string {
  const payload: BackupPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: input.exportedAt ?? Date.now(),
    ...(input.kind ? { kind: input.kind } : {}),
    ...(input.label?.trim() ? { label: input.label.trim() } : {}),
    sources: (input.sources ?? []).map((s) => ({
      ...s,
      ...(s.migratedFrom ? { migratedFrom: [...s.migratedFrom] } : {}),
    })),
    userData: cloneUserData(input.userData ?? {}),
    collections: (input.collections ?? []).map((c) => ({
      ...c,
      itemIds: [...c.itemIds],
    })),
    rules: (input.rules ?? []).map((r) => ({
      ...r,
      match: { ...r.match },
      addTags: [...r.addTags],
    })),
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Parses and validates a JSON backup payload.
 * Throws `BackupParseError` (`code: "E_BACKUP_PARSE"`) on malformed JSON,
 * unsupported schemaVersion, or structurally invalid fields.
 */
export function parseBackupJson(json: string): BackupPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new BackupParseError(
      `Invalid backup JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isPlainObject(parsed)) {
    throw new BackupParseError("Invalid backup: root value must be an object");
  }

  if (parsed.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new BackupParseError(
      `Unsupported backup schemaVersion: ${String(parsed.schemaVersion)} (expected ${BACKUP_SCHEMA_VERSION})`,
    );
  }

  if (
    typeof parsed.exportedAt !== "number" ||
    !Number.isFinite(parsed.exportedAt) ||
    parsed.exportedAt < 0
  ) {
    throw new BackupParseError(
      "Invalid backup: exportedAt must be a non-negative finite number",
    );
  }

  if (
    parsed.kind !== undefined &&
    (typeof parsed.kind !== "string" || !VALID_BACKUP_KINDS.has(parsed.kind))
  ) {
    throw new BackupParseError(
      `Invalid backup: unsupported kind "${String(parsed.kind)}"`,
    );
  }

  if (parsed.label !== undefined && typeof parsed.label !== "string") {
    throw new BackupParseError("Invalid backup: label must be a string");
  }

  if (!Array.isArray(parsed.sources)) {
    throw new BackupParseError("Invalid backup: sources must be an array");
  }
  const sources = parsed.sources.map((s, i) => validateSource(s, i));

  const userData = validateUserData(parsed.userData);

  if (!Array.isArray(parsed.collections)) {
    throw new BackupParseError("Invalid backup: collections must be an array");
  }
  const collections = parsed.collections.map((c, i) => validateCollection(c, i));

  if (!Array.isArray(parsed.rules)) {
    throw new BackupParseError("Invalid backup: rules must be an array");
  }
  const rules = parsed.rules.map((r, i) => validateRule(r, i));

  const result: BackupPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: parsed.exportedAt,
    sources,
    userData,
    collections,
    rules,
  };
  if (parsed.kind !== undefined) {
    result.kind = parsed.kind as BackupKind;
  }
  if (parsed.label !== undefined) {
    result.label = parsed.label;
  }
  return result;
}

/**
 * Merges incoming `UserData` into a local `base` without mutating either input:
 * - Unions tags without duplicates (preserving order)
 * - Preserves local non-empty `note` and `title` when incoming is empty/missing
 * - OR's `starred` (and `hidden`) flags cleanly
 */
export function mergeUserData(base: UserData, incoming: UserData): UserData {
  const result: UserData = {};
  const allIds = new Set<string>([
    ...Object.keys(base),
    ...Object.keys(incoming),
  ]);

  for (const id of allIds) {
    const a = base[id];
    const b = incoming[id];

    if (a && !b) {
      result[id] = cloneUserMeta(a);
      continue;
    }
    if (!a && b) {
      result[id] = cloneUserMeta(b);
      continue;
    }
    if (!a || !b) continue;

    const merged: UserItemMeta = {};
    if (a.xTranslations || b.xTranslations) merged.xTranslations = { ...b.xTranslations, ...a.xTranslations };
    if (a.xTitles || b.xTitles) merged.xTitles = { ...b.xTitles, ...a.xTitles };
    if (a.xSummaries || b.xSummaries) merged.xSummaries = { ...b.xSummaries, ...a.xSummaries };
    if (a.xTaggedHashes || b.xTaggedHashes) {
      merged.xTaggedHashes = [...new Set([...(a.xTaggedHashes ?? []), ...(b.xTaggedHashes ?? [])])];
    }
    if (a.xManualTitleHashes || b.xManualTitleHashes) {
      merged.xManualTitleHashes = [
        ...new Set([...(a.xManualTitleHashes ?? []), ...(b.xManualTitleHashes ?? [])]),
      ];
    }
    if (a.xManualSummaryHashes || b.xManualSummaryHashes) {
      merged.xManualSummaryHashes = [
        ...new Set([...(a.xManualSummaryHashes ?? []), ...(b.xManualSummaryHashes ?? [])]),
      ];
    }

    const mergedTags = dedupeTags([...(a.tags ?? []), ...(b.tags ?? [])]);
    if (mergedTags.length > 0 || a.tags !== undefined || b.tags !== undefined) {
      merged.tags = mergedTags;
    }

    const incomingSummary = b.summary?.trim();
    const baseSummary = a.summary?.trim();
    if (a.summaryManual && !b.summaryManual) {
      if (baseSummary) merged.summary = baseSummary;
      merged.summaryManual = true;
    } else if (incomingSummary) {
      merged.summary = incomingSummary;
    } else if (baseSummary) {
      merged.summary = baseSummary;
    }
    if (a.summaryManual || b.summaryManual) {
      merged.summaryManual = true;
    } else if (a.summaryManual !== undefined || b.summaryManual !== undefined) {
      merged.summaryManual = false;
    }

    const incomingNote = b.note?.trim();
    const baseNote = a.note?.trim();
    if (incomingNote) {
      merged.note = incomingNote;
    } else if (baseNote) {
      merged.note = baseNote;
    }

    const incomingTitle = b.title?.trim();
    const baseTitle = a.title?.trim();
    if (a.titleManual && !b.titleManual) {
      if (baseTitle) merged.title = baseTitle;
      merged.titleManual = true;
    } else if (incomingTitle) {
      merged.title = incomingTitle;
    } else if (baseTitle) {
      merged.title = baseTitle;
    }
    if (a.titleManual || b.titleManual) {
      merged.titleManual = true;
    } else if (a.titleManual !== undefined || b.titleManual !== undefined) {
      merged.titleManual = false;
    }

    if (a.starred || b.starred) {
      merged.starred = true;
    } else if (a.starred !== undefined || b.starred !== undefined) {
      merged.starred = false;
    }

    if (a.hidden || b.hidden) {
      merged.hidden = true;
    } else if (a.hidden !== undefined || b.hidden !== undefined) {
      merged.hidden = false;
    }

    result[id] = merged;
  }

  return result;
}

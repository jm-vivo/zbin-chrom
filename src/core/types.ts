export type BrowserKind =
  | "chrome"
  | "edge"
  | "brave"
  | "arc"
  | "vivaldi"
  | "chromium";

export type HealthState = "ok" | "dead" | "redirect";

export type SourceOrigin = "local" | "extension" | "imported" | "x";

export type SourceSyncState = "ok" | "error" | "unknown";

export interface SourceError {
  code: string;
  message: string;
  at: number;
}

export interface SourceSyncRecord {
  state: SourceSyncState;
  lastSuccessAt?: number;
  lastError?: SourceError;
  /** Only set when the sender explicitly reports whether auto-sync is enabled. */
  autoSyncEnabled?: boolean;
}

export interface XPost {
  id: string;
  author: string;
  text: string;
  publishedAt: number;
}

export type SourceIdentityKind =
  | "profile"
  | "account_id"
  | "account_email"
  | "legacy_label";

export interface Source {
  id: string;
  browser: BrowserKind;
  profileDir: string;
  profileId?: string;
  accountId?: string;
  identityKind?: SourceIdentityKind;
  migratedFrom?: string[];
  name: string;
  alias?: string;
  account?: string;
  gaiaName?: string;
  channel?: string;
  origin?: SourceOrigin;
  bookmarksPath: string;
  enabled: boolean;
  /** Extension source: timestamp (ms) when the browser extension sent this snapshot. Never advanced by desktop refresh. */
  syncedAt?: number;
  /** Extension source: timestamp (ms) when the desktop bridge received this batch (defaults to syncedAt). */
  receivedAt?: number;
  /** File-imported source: timestamp (ms) when the user explicitly imported this file. Never advanced by refresh. */
  importedAt?: number;
  /** Local direct-read source: timestamp (ms) when the desktop last read the local Bookmarks file from disk. */
  lastReadAt?: number;
  /** Compatibility alias for the source's own effective timestamp (receivedAt/syncedAt, importedAt, or lastReadAt). */
  lastSyncedAt?: number;
  mtimeMs?: number;
  /** Explicitly reported auto-sync setting from the extension; undefined means no evidence. */
  autoSync?: boolean;
  /** Per-source runtime status tracking last success snapshot and last failure. */
  syncStatus?: SourceSyncRecord;
  /** Full-content SHA-256 hex digest for manually imported bookmark files. */
  contentHash?: string;
  /** Original base filename of a manually imported bookmark file (e.g. "bookmarks.html"). */
  importFileName?: string;
  /** Original file path or folder-relative path when known at import time. */
  importFilePath?: string;
  /** Last received raw bookmark count for this source (preserved when disabled). */
  lastRawCount?: number;
  /** Version of the companion extension that produced this snapshot (if reported). */
  extensionVersion?: string;
}

export interface SourceCountBreakdown {
  sourceId: string;
  enabled: boolean;
  batchSyncedAt?: number;
  rawCount: number;
  uniqueCount: number;
  dedupReducedCount: number;
  hiddenCount: number;
  enabledVisibleCount: number;
  visibleCount: number;
}

export interface LibraryCountSummary {
  bySource: Record<string, SourceCountBreakdown>;
  totalRawCount: number;
  enabledRawCount: number;
  sourceVisibleSum: number;
  libraryVisibleCount: number;
  crossSourceDedupReducedCount: number;
  sharedVisibleItemCount: number;
  disabledSourceCount: number;
}

export interface RawBookmark {
  xPost?: XPost;
  sourceId: string;
  guid: string;
  title: string;
  url: string;
  folderPath: string[];
  dateAdded: number;
  dateLastUsed?: number;
}

export interface Occurrence {
  xPost?: XPost;
  sourceId: string;
  guid: string;
  folderPath: string[];
  title: string;
  url: string;
  dateAdded: number;
  dateLastUsed?: number;
}

export interface LibraryItem {
  xPost?: XPost;
  translation?: string;
  id: string;
  url: string;
  canonicalUrl: string;
  title: string;
  host: string;
  occurrences: Occurrence[];
  tags: string[];
  /** Clean objective Chinese AI summary (separate from private user `note`). */
  aiSummary?: string;
  /** Pure private user note (AI never writes or overwrites this field). */
  note?: string;
  starred: boolean;
  hidden?: boolean;
  dateAdded: number;
  dateLastUsed?: number;
  health?: HealthState;
}

export interface UserItemMeta {
  /** A status may have both a truncated and a full version in different accounts. */
  xTaggedHashes?: string[];
  /** Post hashes whose title was manually edited/approved by the user (blocks AI overwrite). */
  xManualTitleHashes?: string[];
  /** Post hashes whose AI summary was manually edited/cleared by the user (blocks AI overwrite). */
  xManualSummaryHashes?: string[];
  xTitles?: Record<string, string>;
  /** Account/post-text-hash-scoped objective Chinese AI summaries for X posts. */
  xSummaries?: Record<string, string>;
  xTranslations?: Record<string, string>;
  tags?: string[];
  /** Clean objective Chinese AI summary for non-X bookmarks (separate from private `note`). */
  summary?: string;
  note?: string;
  /** True when the user manually edited or cleared the AI summary; blocks AI overwrite. */
  summaryManual?: boolean;
  starred?: boolean;
  title?: string;
  /** True when the user manually edited the bookmark title; blocks AI overwrite. */
  titleManual?: boolean;
  hidden?: boolean;
}

export type UserData = Record<string, UserItemMeta>;

export interface NormalizeOptions {
  stripWww: boolean;
  stripDefaultPort: boolean;
  stripTrailingSlash: boolean;
  stripFragment: boolean;
  stripTrackingParams: boolean;
  sortQueryParams: boolean;
  trackingParams: readonly string[];
}

export interface DiscoveryError {
  browser: BrowserKind;
  path: string;
  code: string;
  message?: string;
}

export type IsFlag = "starred" | "dup" | "dead";

export interface ParsedQuery {
  raw: string;
  terms: string[];
  excludes: string[];
  sites: string[];
  excludeSites: string[];
  tags: string[];
  excludeTags: string[];
  sources: string[];
  folders: string[];
  flags: IsFlag[];
}

export type HighlightRange = readonly [number, number];

export interface SearchHit {
  item: LibraryItem;
  score: number;
  titleRanges: HighlightRange[];
  urlRanges: HighlightRange[];
}

export type SortField = "dateAdded" | "dateLastUsed" | "title" | "occurrences";

export type SmartView =
  | "all"
  | "x"
  | "starred"
  | "recent"
  | "inbox"
  | "dup"
  | "dead"
  | "hidden";

export type ActiveView =
  | SmartView
  | `tag:${string}`
  | `tag-group:${string}`
  | `tag-tone:${string}`;
